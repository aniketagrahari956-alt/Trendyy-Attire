'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { Quote } from '@/lib/quote';
import type { Address } from '@/app/(shop)/checkout/page';
import { addAddress, confirmPayment, getQuote, releaseOrder, startPayment } from '@/app/(shop)/checkout/actions';
import { Summary } from '@/components/Summary';
import { STATES } from '@/lib/growth-schemas';

type CashfreeResult = { error?: { message?: string }; paymentDetails?: { paymentMessage?: string }; redirect?: boolean };
type CashfreeInstance = { checkout: (o: { paymentSessionId: string; redirectTarget: '_modal' | '_self' }) => Promise<CashfreeResult> };
declare global { interface Window { Cashfree?: (o: { mode: 'sandbox' | 'production' }) => CashfreeInstance } }

// Cashfree requires its SDK to be loaded from its own CDN (PCI rule), never bundled.
function loadCashfree(): Promise<boolean> {
  if (window.Cashfree) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    s.onload = () => resolve(true);
    s.onerror = () => resolve(false);
    document.body.appendChild(s);
  });
}

export function CheckoutClient({ addresses, initialQuote, email: initialEmail }: { addresses: Address[]; initialQuote: Quote; email: string | null }) {
  const router = useRouter();
  const [picked, setPicked] = useState(addresses[0]?.id ?? '');
  const addressId = addresses.some((a) => a.id === picked) ? picked : addresses[0]?.id ?? '';
  const setAddressId = setPicked;
  const [showForm, setShowForm] = useState(addresses.length === 0);
  const [method, setMethod] = useState<'upi' | 'card'>('upi');
  const [couponInput, setCouponInput] = useState('');
  const [coupon, setCoupon] = useState<string | null>(null);
  const [email, setEmail] = useState(initialEmail ?? '');
  const [q, setQ] = useState(initialQuote);
  const [error, setError] = useState('');
  const [paying, setPaying] = useState(false);
  const [pending, start] = useTransition();
  const [addrState, setAddrState] = useState<{ ok: boolean; error?: string }>({ ok: false });
  const [addrPending, startAddr] = useTransition();
  const addrAction = (form: FormData) => startAddr(async () => {
    const r = await addAddress(null, form);
    setAddrState(r);
    if (r.ok) { setShowForm(false); router.refresh(); }
  });

  const refresh = (m: 'upi' | 'card', c: string | null) => start(async () => setQ(await getQuote(m, c)));

  // One held order per checkout: retrying re-opens the same payment; changing the details releases it first.
  const [active, setActive] = useState<{ orderNumber: number; sessionId: string; mode: 'sandbox' | 'production'; sig: string } | null>(null);

  const openCheckout = async (a: NonNullable<typeof active>) => {
    if (!(await loadCashfree()) || !window.Cashfree) { setError('Could not load the payment window. Check your connection.'); setPaying(false); return; }
    const result = await window.Cashfree({ mode: a.mode }).checkout({ paymentSessionId: a.sessionId, redirectTarget: '_modal' });
    const c = await confirmPayment(a.orderNumber);
    if (c.ok) { router.replace(`/order/${a.orderNumber}?paid=1`); return; }
    setPaying(false);
    setError(result.error?.message ? `${result.error.message} Your order is held for 30 minutes; you can try again.` : c.error ?? 'Payment was not completed. You can try again.');
  };

  const pay = async () => {
    setError('');
    if (!addressId) { setError('Please add a delivery address.'); return; }
    if (email && !/^[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}$/.test(email)) { setError('Please check your email address.'); return; }
    setPaying(true);
    const couponCode = q.coupon?.ok ? q.coupon.code : null;
    const sig = JSON.stringify([addressId, method, couponCode, email, q.total_paise]);
    if (active && active.sig === sig) { await openCheckout(active); return; }
    if (active) { await releaseOrder(active.orderNumber); setActive(null); }
    const r = await startPayment({ addressId, method, coupon: couponCode, email: email || null });
    if (!r.ok) { setError(r.error); setPaying(false); refresh(method, coupon); return; }
    const a = { orderNumber: r.orderNumber, sessionId: r.paymentSessionId, mode: r.mode, sig };
    setActive(a);
    await openCheckout(a);
  };

  return (
    <div className="bag">
      <div style={{ display: 'grid', gap: 28 }}>
        <section>
          <h2 style={{ fontSize: 24 }}>1. Delivery address</h2>
          <div style={{ display: 'grid', gap: 10 }}>
            {addresses.map((a) => (
              <label key={a.id} className="addr">
                <input type="radio" name="addr" checked={addressId === a.id} onChange={() => setAddressId(a.id)} />
                <span><b>{a.name}</b> · {a.phone}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ''}, {a.city}, {a.state} {a.pincode}</span>
              </label>
            ))}
            {!showForm && <button className="link" style={{ justifySelf: 'start' }} onClick={() => setShowForm(true)}>+ Add a new address</button>}
          </div>
          {showForm && (
            <form action={addrAction} className="grid2" style={{ marginTop: 14 }}>
              <label className="field">Full name<input name="name" required maxLength={80} autoComplete="name" /></label>
              <label className="field">Mobile<input name="phone" required inputMode="numeric" maxLength={10} pattern="[6-9][0-9]{9}" autoComplete="tel-national" /></label>
              <label className="field full">House, street<input name="line1" required maxLength={120} autoComplete="address-line1" /></label>
              <label className="field full">Area, landmark (optional)<input name="line2" maxLength={120} autoComplete="address-line2" /></label>
              <label className="field">City<input name="city" required maxLength={60} autoComplete="address-level2" /></label>
              <label className="field">State<select name="state" required defaultValue="" autoComplete="address-level1">
                <option value="" disabled>Choose…</option>{STATES.map(([n]) => <option key={n}>{n}</option>)}</select></label>
              <label className="field">Pincode<input name="pincode" required inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" autoComplete="postal-code" /></label>
              <div className="full" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <button className="btn solid small" disabled={addrPending}>{addrPending ? 'Saving…' : 'Save address'}</button>
                {addresses.length > 0 && <button type="button" className="link" onClick={() => setShowForm(false)}>Cancel</button>}
                {addrState.error && <span className="err">{addrState.error}</span>}
              </div>
            </form>
          )}
        </section>

        <section>
          <h2 style={{ fontSize: 24 }}>2. Payment</h2>
          <div className="paybox">
            <label className="payopt"><span><input type="radio" name="pay" checked={method === 'upi'} onChange={() => { setMethod('upi'); refresh('upi', coupon); }} /> UPI (GPay, PhonePe, Paytm)</span><em>Extra {q.upi_discount_pct}% off</em></label>
            <label className="payopt"><span><input type="radio" name="pay" checked={method === 'card'} onChange={() => { setMethod('card'); refresh('card', coupon); }} /> Card / Net banking</span></label>
          </div>
          <p className="muted small">Payments are processed securely by Cashfree Payments. We never see or store your card details or UPI PIN.</p>
        </section>

        <section>
          <h2 style={{ fontSize: 24 }}>3. Email for receipts (optional)</h2>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} autoComplete="email" placeholder="you@example.com" style={{ maxWidth: 420 }} />
        </section>
      </div>

      <aside className="summary">
        <form onSubmit={(e) => { e.preventDefault(); const c = couponInput.trim().toUpperCase() || null; setCoupon(c); refresh(method, c); }} style={{ display: 'flex', gap: 8 }}>
          <input className="input" value={couponInput} onChange={(e) => setCouponInput(e.target.value)} placeholder="Coupon code" aria-label="Coupon code" maxLength={20} />
          <button className="btn small" disabled={pending}>Apply</button>
        </form>
        {q.coupon && (q.coupon.ok ? <p className="ok" style={{ margin: 0 }}>{q.coupon.code} applied{q.coupon.description ? ` · ${q.coupon.description}` : ''}</p> : <p className="err" style={{ margin: 0 }}>{q.coupon.error}</p>)}
        <div aria-busy={pending}><Summary q={q} method={method} /></div>
        {q.errors.map((e) => <p key={e} className="err">{e}</p>)}
        {error && <p className="err" role="alert">{error}</p>}
        <button className="btn solid wide" onClick={pay} disabled={paying || pending || q.errors.length > 0 || !q.lines.length}>
          {paying ? 'Opening payment…' : `Pay ${new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(q.total_paise / 100)}`}
        </button>
      </aside>
    </div>
  );
}
