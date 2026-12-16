import type { Quote } from '@/lib/quote';
import { inr } from '@/lib/money';

export function Summary({ q, method }: { q: Quote; method: 'upi' | 'card' }) {
  const mrpSave = q.items_mrp_paise - q.items_subtotal_paise;
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div className="row"><span>Items ({q.item_count})</span><span>{inr(q.items_mrp_paise)}</span></div>
      {mrpSave > 0 && <div className="row"><span>Discount on MRP</span><span className="save">−{inr(mrpSave)}</span></div>}
      {q.coupon_discount_paise > 0 && <div className="row"><span>Coupon {q.coupon?.code}</span><span className="save">−{inr(q.coupon_discount_paise)}</span></div>}
      {q.upi_discount_paise > 0 && <div className="row"><span>UPI offer ({q.upi_discount_pct}%)</span><span className="save">−{inr(q.upi_discount_paise)}</span></div>}
      <div className="row"><span>Shipping</span><span>{q.shipping_fee_paise ? inr(q.shipping_fee_paise) : 'Free'}</span></div>
      <div className="row total"><span>Total</span><span>{inr(q.total_paise)}</span></div>
      {method === 'card' && q.items_subtotal_paise > 0 && <p className="muted small" style={{ margin: 0 }}>Pay by UPI to save an extra {q.upi_discount_pct}%.</p>}
      {q.shipping_fee_paise > 0 && <p className="muted small" style={{ margin: 0 }}>Add {inr(q.free_shipping_min_paise - (q.items_subtotal_paise - q.coupon_discount_paise))} more for free shipping.</p>}
    </div>
  );
}
