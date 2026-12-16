'use client';
import { useState, useTransition } from 'react';
import type { StoreSettings } from '@/lib/catalog';
import { saveSettings } from '@/app/admin/actions';
import { rupeesToPaise } from '@/lib/money';

export function SettingsForm({ s }: { s: StoreSettings }) {
  const [f, setF] = useState({
    upi: String(s.upi_discount_pct), feeUpi: String(s.gateway_fee_pct_upi), feeOther: String(s.gateway_fee_pct_other), ship: String(s.shipping_fee_paise / 100), free: String(s.free_shipping_min_paise / 100),
    a1: s.announce[0] ?? '', a2: s.announce[1] ?? '', a3: s.announce[2] ?? '', ...s.hero,
  });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof f, v: string) => setF((o) => ({ ...o, [k]: v }));
  const save = () => start(async () => {
    const r = await saveSettings({
      upi_discount_pct: Number.parseInt(f.upi, 10), gateway_fee_pct_upi: Number(f.feeUpi), gateway_fee_pct_other: Number(f.feeOther), shipping_fee_paise: rupeesToPaise(f.ship) ?? -1, free_shipping_min_paise: rupeesToPaise(f.free) ?? -1,
      announce: [f.a1, f.a2, f.a3].map((x) => x.trim()).filter(Boolean),
      hero: { kicker: f.kicker, title: f.title, text: f.text, image: f.image, cta: f.cta, href: f.href },
    });
    setMsg(r.ok ? { ok: true, text: 'Saved. Shoppers see this now.' } : { ok: false, text: r.error ?? 'Could not save' });
  });
  return (
    <div style={{ display: 'grid', gap: 18, maxWidth: 820 }}>
      <h1>Store <em>settings</em></h1>
      <section className="panel grid2">
        <h2 className="full" style={{ fontSize: 20, margin: 0 }}>Prices &amp; shipping</h2>
        <label className="field">UPI discount (%)<input inputMode="numeric" value={f.upi} onChange={(e) => set('upi', e.target.value)} /><small>Applied by the database to every UPI order.</small></label>
        <label className="field">Shipping fee (₹)<input inputMode="decimal" value={f.ship} onChange={(e) => set('ship', e.target.value)} /></label>
        <label className="field">Free shipping above (₹)<input inputMode="decimal" value={f.free} onChange={(e) => set('free', e.target.value)} /></label>
        <label className="field">Cashfree fee on UPI (%)<input inputMode="decimal" value={f.feeUpi} onChange={(e) => set('feeUpi', e.target.value)} /><small>From your Cashfree plan, including GST. Used to estimate profit.</small></label>
        <label className="field">Cashfree fee on cards / net banking (%)<input inputMode="decimal" value={f.feeOther} onChange={(e) => set('feeOther', e.target.value)} /><small>Check exact fees in Cashfree settlement reports.</small></label>
      </section>
      <section className="panel">
        <h2 style={{ fontSize: 20, margin: 0 }}>Announcement bar</h2>
        <small className="muted">Put *stars* around words to make them bold. The first line is shown.</small>
        {(['a1', 'a2', 'a3'] as const).map((k, i) => <input key={k} className="input" value={f[k]} onChange={(e) => set(k, e.target.value)} maxLength={120} aria-label={`Announcement ${i + 1}`} />)}
      </section>
      <section className="panel grid2">
        <h2 className="full" style={{ fontSize: 20, margin: 0 }}>Homepage banner</h2>
        <label className="field">Small heading<input value={f.kicker} onChange={(e) => set('kicker', e.target.value)} maxLength={60} /></label>
        <label className="field">Headline (*word* = italic)<input value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={90} /></label>
        <label className="field full">Text<input value={f.text} onChange={(e) => set('text', e.target.value)} maxLength={220} /></label>
        <label className="field">Image (path in product-images, or /img/…)<input value={f.image} onChange={(e) => set('image', e.target.value)} maxLength={300} /></label>
        <label className="field">Button text<input value={f.cta} onChange={(e) => set('cta', e.target.value)} maxLength={30} /></label>
        <label className="field">Button link (starts with /)<input value={f.href} onChange={(e) => set('href', e.target.value)} maxLength={100} /></label>
      </section>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}><button className="btn solid" onClick={save} disabled={pending}>{pending ? 'Saving…' : 'Save settings'}</button>{msg && <span className={msg.ok ? 'ok' : 'err'}>{msg.text}</span>}</div>
    </div>
  );
}
