import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import type { CfPayment } from '@/lib/cashfree';
import { notifyOrder } from '@/lib/notify';
import { trackPurchase } from '@/lib/analytics';

type PaidResult = { order_id: string; status: string; number?: number; duplicate?: boolean; flagged?: string };

// Cashfree does not return its fee on the payment, so profit uses your plan's rates from
// Store settings (editable). Settlement reports from Cashfree remain the final word.
async function estimateFeePaise(amountPaise: number, group: string | undefined) {
  const { data } = await supabaseAdmin().from('settings').select('value').eq('key', 'store').maybeSingle();
  const v = (data?.value ?? {}) as { gateway_fee_pct_upi?: number; gateway_fee_pct_other?: number };
  const pct = group === 'upi' ? v.gateway_fee_pct_upi ?? 0 : v.gateway_fee_pct_other ?? 2;
  return Math.round((amountPaise * Number(pct)) / 100);
}

// Shared by the checkout callback and the Cashfree webhook. Safe to call twice for the same payment.
export async function recordSuccessfulPayment(p: CfPayment, gaClientId?: string): Promise<PaidResult> {
  if (p.payment_status !== 'SUCCESS' || (p.payment_currency && p.payment_currency !== 'INR')) throw new Error(`Payment ${p.cf_payment_id} is ${p.payment_status}`);
  const amountPaise = Math.round(Number(p.payment_amount) * 100);
  const method = p.payment_group === 'upi' ? 'upi' : p.payment_group ?? 'unknown';
  const db = supabaseAdmin();
  const { data, error } = await db.rpc('mark_order_paid', {
    p_gateway_order: p.order_id, p_payment_id: String(p.cf_payment_id), p_amount: amountPaise, p_method: method,
    p_fee: await estimateFeePaise(amountPaise, p.payment_group), p_tax: null,
    p_raw: { cf_payment_id: String(p.cf_payment_id), group: p.payment_group ?? null, amount: p.payment_amount, bank_reference: p.bank_reference ?? null, time: p.payment_time ?? null },
  });
  if (error) throw new Error(error.message);
  const r = data as unknown as PaidResult;
  if (r.status === 'paid' && !r.duplicate && !r.flagged) {
    await notifyOrder(r.order_id, 'paid');
    const { data: items } = await db.from('order_items').select('sku, product_name, unit_price_paise, qty').eq('order_id', r.order_id);
    await trackPurchase({
      clientId: gaClientId, orderNumber: r.number ?? 0, valuePaise: amountPaise,
      items: ((items ?? []) as { sku: string; product_name: string; unit_price_paise: number; qty: number }[])
        .map((i) => ({ sku: i.sku, name: i.product_name, price_paise: i.unit_price_paise, qty: i.qty })),
    });
  }
  return r;
}
