'use client';
import { useState, useTransition } from 'react';
import { saveBusiness } from '@/app/admin/growth-actions';
import { STATES, type Business } from '@/lib/growth-schemas';

// The seller details printed on every GST bill. Only the owner can change them.
export function BusinessForm({ b, isOwner }: { b: Business; isOwner: boolean }) {
  const [f, setF] = useState(b);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof Business, v: string) => setF((o) => ({ ...o, [k]: v }));
  return (
    <section className="panel grid2" style={{ maxWidth: 820 }}>
      <h2 className="full" style={{ fontSize: 20, margin: 0 }}>Details on your bills</h2>
      <small className="full muted">Printed on every GST bill. Leave GSTIN empty if you are not registered for GST yet (bills then show no tax). Ask your CA to check these once.</small>
      <label className="field">Legal / trade name<input disabled={!isOwner} value={f.legal_name} onChange={(e) => set('legal_name', e.target.value)} maxLength={120} /></label>
      <label className="field">GSTIN<input disabled={!isOwner} value={f.gstin} onChange={(e) => set('gstin', e.target.value.toUpperCase())} maxLength={15} placeholder="29ABCDE1234F1Z5" /></label>
      <label className="field full">Registered address<input disabled={!isOwner} value={f.address} onChange={(e) => set('address', e.target.value)} maxLength={300} /></label>
      <label className="field">State<select disabled={!isOwner} value={f.state} onChange={(e) => set('state', e.target.value)}>
        <option value="">Choose…</option>{STATES.map(([n, c]) => <option key={n} value={n}>{n} ({c})</option>)}</select></label>
      <label className="field">Email on bills<input disabled={!isOwner} value={f.email} onChange={(e) => set('email', e.target.value)} maxLength={254} /></label>
      <label className="field">Phone on bills<input disabled={!isOwner} value={f.phone} onChange={(e) => set('phone', e.target.value)} maxLength={20} /></label>
      <label className="field">Note at the bottom (optional)<input disabled={!isOwner} value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={300} placeholder="Goods once sold can be exchanged within 7 days." /></label>
      {isOwner && <div className="full" style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button className="btn solid" disabled={pending} onClick={() => start(async () => {
          const r = await saveBusiness(f); setMsg(r.ok ? { ok: true, text: 'Saved. New and old bills now show these details.' } : { ok: false, text: r.error ?? 'Could not save' });
        })}>{pending ? 'Saving…' : 'Save bill details'}</button>{msg && <span className={msg.ok ? 'ok' : 'err'}>{msg.text}</span>}</div>}
    </section>
  );
}
