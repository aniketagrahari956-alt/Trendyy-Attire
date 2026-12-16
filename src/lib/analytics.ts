import 'server-only';
import { env } from '@/lib/env';

// Server-side GA4 "purchase" event, so revenue is counted even when ad-blockers hide the browser tag.
// No names, phones or emails are sent to Google.
export async function trackPurchase(p: { clientId?: string; orderNumber: number; valuePaise: number; coupon?: string | null;
  items: { sku: string; name: string; price_paise: number; qty: number }[] }) {
  const e = env();
  if (!e.NEXT_PUBLIC_GA_MEASUREMENT_ID || !e.GA_API_SECRET) return;
  const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(e.NEXT_PUBLIC_GA_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(e.GA_API_SECRET)}`;
  await fetch(url, {
    method: 'POST',
    body: JSON.stringify({
      client_id: p.clientId && /^\d+\.\d+$/.test(p.clientId) ? p.clientId : `${Date.now()}.${p.orderNumber}`,
      events: [{
        name: 'purchase',
        params: {
          transaction_id: `TA-${p.orderNumber}`, currency: 'INR', value: p.valuePaise / 100, coupon: p.coupon ?? undefined,
          items: p.items.map((i) => ({ item_id: i.sku, item_name: i.name, price: i.price_paise / 100, quantity: i.qty })),
        },
      }],
    }),
    signal: AbortSignal.timeout(5_000),
  }).catch(() => undefined);
}
