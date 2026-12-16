import 'server-only';
import { createHmac } from 'node:crypto';
import { env } from '@/lib/env';
import { safeEqual } from '@/lib/security';

// Cashfree Payment Gateway (PG) REST API.
// Docs: https://www.cashfree.com/docs/api-reference/payments/latest/orders/create-order
const base = () => (env().NEXT_PUBLIC_CASHFREE_MODE === 'production' ? 'https://api.cashfree.com/pg' : 'https://sandbox.cashfree.com/pg');

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const e = env();
  const res = await fetch(base() + path, {
    ...init,
    headers: {
      'x-client-id': e.CASHFREE_CLIENT_ID,
      'x-client-secret': e.CASHFREE_CLIENT_SECRET,
      'x-api-version': e.CASHFREE_API_VERSION,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    throw new Error(`Cashfree ${path} failed (${res.status}${j.code ? ` ${j.code}` : ''})`);
  }
  return res.json() as Promise<T>;
}

export type CfOrder = { cf_order_id: string; order_id: string; order_amount: number; order_status: string; payment_session_id: string };
export type CfPayment = {
  cf_payment_id: string | number; order_id: string; payment_status: string; payment_amount: number; payment_currency?: string;
  payment_group?: string; payment_time?: string; bank_reference?: string | null;
};

// Our order number becomes Cashfree's order_id (TA-10001): unique, 3–45 chars, letters/digits/dash.
export const gatewayOrderId = (number: number) => `TA-${number}`;

export function createCashfreeOrder(p: {
  number: number; amountPaise: number; method: 'upi' | 'card'; customerId: string; phone: string; name: string; email: string | null; siteUrl: string;
}) {
  return call<CfOrder>('/orders', {
    method: 'POST',
    body: JSON.stringify({
      order_id: gatewayOrderId(p.number),
      order_amount: Number((p.amountPaise / 100).toFixed(2)), // amount ALWAYS from our database total
      order_currency: 'INR',
      customer_details: {
        customer_id: p.customerId.replace(/[^A-Za-z0-9]/g, '').slice(0, 50),
        customer_phone: p.phone,
        customer_name: p.name.slice(0, 100) || undefined,
        customer_email: p.email ?? undefined,
      },
      order_meta: {
        return_url: `${p.siteUrl}/order/${p.number}?paid=1`,
        notify_url: `${p.siteUrl}/api/webhooks/cashfree`,
        // Only offer what the customer chose, so the UPI discount is used with UPI.
        payment_methods: p.method === 'upi' ? 'upi' : 'cc,dc,nb',
      },
      order_expiry_time: new Date(Date.now() + 30 * 60_000).toISOString(),
      order_note: `Trendyy Attire order ${p.number}`,
    }),
  });
}

// The authoritative answer: ask Cashfree which payments exist for this order.
export async function getSuccessfulPayment(orderId: string): Promise<CfPayment | null> {
  if (!/^[A-Za-z0-9_-]{3,45}$/.test(orderId)) throw new Error('Bad order id');
  const list = await call<CfPayment[]>(`/orders/${encodeURIComponent(orderId)}/payments`);
  return (Array.isArray(list) ? list : []).find((p) => p.payment_status === 'SUCCESS') ?? null;
}

// Webhook: x-webhook-signature = base64(HMAC_SHA256(x-webhook-timestamp + raw body, client secret)).
// Also refuse old timestamps so a captured webhook cannot be replayed later.
export function verifyCashfreeWebhook(rawBody: string, signature: string | null, timestamp: string | null, nowMs = Date.now()) {
  if (!signature || !timestamp || !/^\d{10,13}$/.test(timestamp)) return false;
  const tsMs = timestamp.length === 13 ? Number(timestamp) : Number(timestamp) * 1000;
  if (Math.abs(nowMs - tsMs) > 15 * 60_000) return false;
  const expected = createHmac('sha256', env().CASHFREE_CLIENT_SECRET).update(timestamp + rawBody).digest('base64');
  return safeEqual(expected, signature);
}
