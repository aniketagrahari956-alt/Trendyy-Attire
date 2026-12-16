import 'server-only';
import { env } from '@/lib/env';

const API = 'https://apiv2.shiprocket.in/v1/external';
let token: { value: string; until: number } | null = null;

export function shiprocketEnabled() {
  const e = env();
  return Boolean(e.SHIPROCKET_EMAIL && e.SHIPROCKET_PASSWORD);
}

// Shiprocket tokens last 10 days; refresh after 9 to be safe.
async function getToken(force = false) {
  if (!force && token && token.until > Date.now()) return token.value;
  const e = env();
  const res = await fetch(`${API}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: e.SHIPROCKET_EMAIL, password: e.SHIPROCKET_PASSWORD }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Shiprocket login failed (${res.status})`);
  const j = (await res.json()) as { token?: string };
  if (!j.token) throw new Error('Shiprocket login returned no token');
  token = { value: j.token, until: Date.now() + 9 * 24 * 3600 * 1000 };
  return token.value;
}

async function call<T>(path: string, body: unknown, retry = true): Promise<T> {
  const res = await fetch(API + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await getToken()}` },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (res.status === 401 && retry) {
    await getToken(true);
    return call<T>(path, body, false);
  }
  const j = (await res.json().catch(() => ({}))) as T & { message?: string };
  if (!res.ok) throw new Error(`Shiprocket ${path}: ${j.message ?? res.status}`);
  return j;
}

export type ShipOrder = {
  number: number; created_at: string; total_paise: number; weight_g: number;
  ship_to: { name: string; phone: string; line1: string; line2?: string | null; city: string; state: string; pincode: string };
  email?: string | null;
  items: { product_name: string; sku: string; qty: number; unit_price_paise: number; size: string; color_name: string }[];
};

// 1) create the order in Shiprocket, 2) assign a courier + AWB, 3) request pickup.
export async function createShipment(o: ShipOrder) {
  const [first, ...rest] = o.ship_to.name.trim().split(/\s+/);
  const created = await call<{ order_id: number; shipment_id: number }>('/orders/create/adhoc', {
    order_id: `TA-${o.number}`,
    order_date: new Date(o.created_at).toISOString().slice(0, 16).replace('T', ' '),
    pickup_location: env().SHIPROCKET_PICKUP_LOCATION,
    billing_customer_name: first,
    billing_last_name: rest.join(' ') || '.',
    billing_address: o.ship_to.line1,
    billing_address_2: o.ship_to.line2 ?? '',
    billing_city: o.ship_to.city,
    billing_pincode: o.ship_to.pincode,
    billing_state: o.ship_to.state,
    billing_country: 'India',
    billing_email: o.email ?? '',
    billing_phone: o.ship_to.phone,
    shipping_is_billing: true,
    order_items: o.items.map((i) => ({
      name: `${i.product_name} (${i.size}, ${i.color_name})`.slice(0, 100),
      sku: i.sku,
      units: i.qty,
      selling_price: i.unit_price_paise / 100,
    })),
    payment_method: 'Prepaid',
    sub_total: o.total_paise / 100,
    length: 30, breadth: 25, height: 5,
    weight: Math.max(0.1, Math.round(o.weight_g / 100) / 10),
  });
  const awb = await call<{ response?: { data?: { awb_code?: string; courier_name?: string; freight_charges?: number } } }>(
    '/courier/assign/awb', { shipment_id: created.shipment_id });
  const d = awb.response?.data ?? {};
  if (!d.awb_code) throw new Error('Shiprocket did not assign an AWB. Check courier serviceability for this pincode.');
  await call('/courier/generate/pickup', { shipment_id: [created.shipment_id] }).catch(() => null); // pickup can be retried from Shiprocket
  return {
    srOrderId: String(created.order_id),
    shipmentId: String(created.shipment_id),
    awb: d.awb_code,
    courier: d.courier_name ?? 'Courier',
    trackingUrl: `https://shiprocket.co/tracking/${encodeURIComponent(d.awb_code)}`,
    costPaise: typeof d.freight_charges === 'number' ? Math.round(d.freight_charges * 100) : null,
  };
}

// Map Shiprocket's tracking labels onto our order statuses.
export function mapCourierStatus(label: string): 'dispatched' | 'out_for_delivery' | 'delivered' | 'returned' | null {
  const s = label.toUpperCase();
  if (s.includes('RTO') && s.includes('DELIVERED')) return 'returned';
  if (s.includes('OUT FOR DELIVERY')) return 'out_for_delivery';
  if (s === 'DELIVERED') return 'delivered';
  if (['PICKED UP', 'IN TRANSIT', 'SHIPPED', 'REACHED AT DESTINATION HUB'].some((k) => s.includes(k))) return 'dispatched';
  return null;
}
