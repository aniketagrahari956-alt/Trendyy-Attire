'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { saveCoupon } from '@/app/admin/actions';
import { rupeesToPaise } from '@/lib/money';

export type EditorCoupon = {
  id: string; code: string; description: string; kind: 'percent' | 'fixed' | 'free_shipping'; value: number; max_discount_paise: number | null;
  min_order_paise: number; min_items: number; starts_at: string; ends_at: string | null; usage_limit: number | null; per_customer_limit: number;
  first_order_only: boolean; payment_method: 'upi' | 'card' | null; category_ids: string[]; product_ids: string[]; allowed_phones: string[];
  combine_with_upi: boolean; active: boolean; used_count: number;
};

// <input type="datetime-local"> works in local time; we store full ISO timestamps with the India offset.
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? `${v}:00+05:30` : null);

export function CouponEditor({ coupon, categories, products }: { coupon: EditorCoupon | null; categories: { id: string; name: string }[]; products: { id: string; name: string }[] }) {
  const router = useRouter();
  const c = coupon;
  const [f, setF] = useState({
    code: c?.code ?? '', description: c?.description ?? '', kind: c?.kind ?? 'percent',
    value: c ? (c.kind === 'fixed' ? String(c.value / 100) : String(c.value)) : '10',
    max: c?.max_discount_paise ? String(c.max_discount_paise / 100) : '', minOrder: c?.min_order_paise ? String(c.min_order_paise / 100) : '',
    minItems: String(c?.min_items ?? 1), starts: toLocal(c?.starts_at ?? new Date().toISOString()), ends: toLocal(c?.ends_at ?? null),
    usage: c?.usage_limit ? String(c.usage_limit) : '', perCustomer: String(c?.per_customer_limit ?? 1), firstOnly: c?.first_order_only ?? false,
    pay: c?.payment_method ?? '', cats: c?.category_ids ?? [], prods: c?.product_ids ?? [], phones: (c?.allowed_phones ?? []).join(', '),
    upi: c?.combine_with_upi ?? true, active: c?.active ?? true,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const toggle = (k: 'cats' | 'prods', id: string) => set(k, f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id]);

  const save = () => start(async () => {
    const value = f.kind === 'fixed' ? rupeesToPaise(f.value) : f.kind === 'free_shipping' ? 0 : Number.parseInt(f.value, 10);
    const phones = f.phones.split(/[\s,]+/).map((p) => p.replace(/\D/g, '').slice(-10)).filter(Boolean);
    const r = await saveCoupon(coupon?.id ?? null, {
      code: f.code, description: f.description, kind: f.kind, value: value ?? -1,
      max_discount_paise: f.kind === 'percent' && f.max ? rupeesToPaise(f.max) : null, min_order_paise: rupeesToPaise(f.minOrder || '0') ?? 0,
      min_items: Number(f.minItems) || 1, starts_at: fromLocal(f.starts) ?? new Date().toISOString(), ends_at: fromLocal(f.ends),
      usage_limit: f.usage ? Number(f.usage) : null, per_customer_limit: Number(f.perCustomer) || 1, first_order_only: f.firstOnly,
      payment_method: f.pay === 'upi' || f.pay === 'card' ? f.pay : null, category_ids: f.cats, product_ids: f.prods, allowed_phones: phones,
      combine_with_upi: f.upi, active: f.active,
    });
    setMsg(r.ok ? { ok: true, text: 'Saved' } : { ok: false, text: r.error ?? 'Could not save' });
    if (r.ok) router.push('/admin/coupons');
  });

  return (
    <div style={{ display: 'grid', gap: 18, maxWidth: 900 }}>
      <h1>{coupon ? `Coupon ${coupon.code}` : <>New <em>coupon</em></>}</h1>
      {coupon && <p className="muted">Used {coupon.used_count} time{coupon.used_count === 1 ? '' : 's'} so far.</p>}
      <section className="panel grid2">
        <h2 className="full" style={{ fontSize: 20, margin: 0 }}>The offer</h2>
        <label className="field">Code<input value={f.code} onChange={(e) => set('code', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} maxLength={20} placeholder="WELCOME10" /><small>Customers type this at checkout.</small></label>
        <label className="field">Shown to customer<input value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={200} placeholder="10% off your first order" /></label>
        <label className="field">Type<select value={f.kind} onChange={(e) => set('kind', e.target.value as typeof f.kind)}><option value="percent">Percent off</option><option value="fixed">Fixed amount off (₹)</option><option value="free_shipping">Free shipping</option></select></label>
        {f.kind !== 'free_shipping' && <label className="field">{f.kind === 'percent' ? 'Percent (1–90)' : 'Amount (₹)'}<input inputMode="decimal" value={f.value} onChange={(e) => set('value', e.target.value)} /></label>}
        {f.kind === 'percent' && <label className="field">Maximum discount (₹, optional)<input inputMode="decimal" value={f.max} onChange={(e) => set('max', e.target.value)} placeholder="e.g. 300" /></label>}
        <label className="check full"><input type="checkbox" checked={f.upi} onChange={(e) => set('upi', e.target.checked)} />The UPI discount can be added on top of this coupon</label>
      </section>
      <section className="panel grid2">
        <h2 className="full" style={{ fontSize: 20, margin: 0 }}>Eligibility</h2>
        <label className="field">Minimum order (₹)<input inputMode="decimal" value={f.minOrder} onChange={(e) => set('minOrder', e.target.value)} placeholder="0" /></label>
        <label className="field">Minimum items in bag<input inputMode="numeric" value={f.minItems} onChange={(e) => set('minItems', e.target.value)} /></label>
        <label className="field">Starts<input type="datetime-local" value={f.starts} onChange={(e) => set('starts', e.target.value)} /></label>
        <label className="field">Ends (optional)<input type="datetime-local" value={f.ends} onChange={(e) => set('ends', e.target.value)} /></label>
        <label className="field">Total uses allowed (optional)<input inputMode="numeric" value={f.usage} onChange={(e) => set('usage', e.target.value)} placeholder="Unlimited" /></label>
        <label className="field">Uses per customer<input inputMode="numeric" value={f.perCustomer} onChange={(e) => set('perCustomer', e.target.value)} /></label>
        <label className="field">Payment method<select value={f.pay} onChange={(e) => set('pay', e.target.value as typeof f.pay)}><option value="">Any</option><option value="upi">UPI only</option><option value="card">Card / net banking only</option></select></label>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.firstOnly} onChange={(e) => set('firstOnly', e.target.checked)} />First order only</label>
        <fieldset className="full" style={{ border: 0, padding: 0 }}><legend className="field">Only these categories (none ticked = all)</legend>
          <div className="chips">{categories.map((x) => <button type="button" key={x.id} className={`chip${f.cats.includes(x.id) ? ' on' : ''}`} onClick={() => toggle('cats', x.id)} aria-pressed={f.cats.includes(x.id)}>{x.name}</button>)}</div></fieldset>
        <details className="full"><summary>Only these products ({f.prods.length || 'all'})</summary>
          <div className="chips" style={{ marginTop: 10 }}>{products.map((x) => <button type="button" key={x.id} className={`chip${f.prods.includes(x.id) ? ' on' : ''}`} onClick={() => toggle('prods', x.id)} aria-pressed={f.prods.includes(x.id)}>{x.name}</button>)}</div></details>
        <label className="field full">Only these customers (mobile numbers, optional)<textarea rows={2} value={f.phones} onChange={(e) => set('phones', e.target.value)} placeholder="9876543210, 9812345678" /><small>Leave empty for everyone. Matched against the number they verified by OTP.</small></label>
        <label className="check full"><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Coupon is switched on</label>
      </section>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button className="btn solid" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save coupon'}</button>
        {msg && <span className={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</span>}
      </div>
    </div>
  );
}
