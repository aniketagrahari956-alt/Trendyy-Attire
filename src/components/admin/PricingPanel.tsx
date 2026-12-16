'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { decidePricing, runPricingNow, savePricingSettings } from '@/app/admin/growth-actions';
import type { PricingSettings } from '@/lib/growth-schemas';

type Num = Exclude<keyof PricingSettings, 'enabled' | 'mode'>;
const FIELDS: [Num, string, string][] = [
  ['window_days', 'Look at sales from the last (days)', '7–90'],
  ['hot_count', 'How many top sellers', '0–20'],
  ['slow_count', 'How many slow sellers', '0–30'],
  ['hot_markup_pct', 'Top-seller price rise (%)', '0–10. Leave 0 to only badge and feature them.'],
  ['slow_discount_pct', 'Slow-seller starting discount (%)', ''],
  ['slow_step_pct', 'Extra discount each week still slow (%)', ''],
  ['slow_max_discount_pct', 'Maximum discount (%)', ''],
  ['min_markup_over_cost_pct', 'Never sell below cost plus (%)', 'Leave room for the UPI 5% and coupons.'],
  ['min_age_days', 'Ignore products newer than (days)', 'New arrivals need time to sell.'],
  ['min_stock', 'Discount only with at least this many pieces', ''],
];

export function PricingPanel({ settings }: { settings: PricingSettings }) {
  const router = useRouter();
  const [f, setF] = useState(settings);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const done = (r: { ok: boolean; error?: string }, ok: string) => { setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.error ?? 'Failed' }); if (r.ok) router.refresh(); };
  return (
    <section className="panel">
      <h2 style={{ fontSize: 20, margin: 0 }}>Settings</h2>
      <div className="grid2">
        <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} />Run every Monday at 3 am</label>
        <label className="field">When it runs<select value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value as PricingSettings['mode'] })}>
          <option value="suggest">Suggest changes, I approve them</option><option value="auto">Change prices automatically</option></select></label>
        {FIELDS.map(([k, label, help]) => (
          <label key={k} className="field">{label}<input inputMode="numeric" value={String(f[k])} onChange={(e) => setF({ ...f, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} />{help && <small>{help}</small>}</label>))}
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="btn solid" disabled={pending} onClick={() => start(async () => done(await savePricingSettings(f), f.enabled ? 'Saved.' : 'Saved. Dynamic pricing is off and every price is back to normal.'))}>Save settings</button>
        <button className="btn" disabled={pending} onClick={() => start(async () => { const r = await runPricingNow(false); done(r, `Done: ${String(r.data?.hot ?? 0)} top and ${String(r.data?.slow ?? 0)} slow sellers. Review below.`); })}>Work out suggestions now</button>
        <button className="btn danger" disabled={pending} onClick={() => { if (confirm('Put every price back to normal now?')) start(async () => done(await decidePricing(null, 'revert'), 'All prices are back to normal.')); }}>Reset all prices</button>
      </div>
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </section>
  );
}

export function PricingRowActions({ productId, pending, locked = false }: { productId: string; pending: boolean; locked?: boolean }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const go = (d: 'apply' | 'revert' | 'lock' | 'unlock') => start(async () => { const r = await decidePricing(productId, d); setErr(r.ok ? null : r.error ?? 'Failed'); if (r.ok) router.refresh(); });
  if (locked) return <button className="link small" disabled={busy} onClick={() => go('unlock')}>Allow auto-pricing</button>;
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
      {pending && <button className="link small" disabled={busy} onClick={() => go('apply')}>Approve</button>}
      <button className="link small" disabled={busy} onClick={() => go('revert')}>Normal price</button>
      <button className="link small" disabled={busy} onClick={() => go('lock')}>Never auto-price</button>
      {err && <span className="err small">{err}</span>}
    </div>
  );
}
