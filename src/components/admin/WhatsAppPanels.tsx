'use client';
import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { audienceCount, cancelBroadcast, createBroadcast, queueNewArrival, saveWaSettings } from '@/app/admin/growth-actions';
import { AUDIENCE_LABEL, type Audience, type WaSettings } from '@/lib/growth-schemas';
import { APPROX_INR, WA_TEMPLATES, paramCount, templateByName } from '@/lib/wa-templates';
import { fromIstInput } from '@/lib/ist';

type Opt = { id: string; name: string };
type Msg = { ok: boolean; text: string } | null;

export function BroadcastComposer({ products, categories }: { products: Opt[]; categories: Opt[] }) {
  const router = useRouter();
  const marketing = WA_TEMPLATES.filter((t) => t.category === 'MARKETING' && !['back_in_stock', 'new_arrival', 'cart_reminder', 'browse_followup', 'personal_offer'].includes(t.name));
  const [name, setName] = useState('');
  const [template, setTemplate] = useState(marketing[0]?.name ?? 'festive_offer');
  const [params, setParams] = useState<string[]>(['{first_name}', '', '']);
  const [button, setButton] = useState('');
  const [image, setImage] = useState('');
  const [type, setType] = useState<Audience['type']>('all');
  const [cats, setCats] = useState<string[]>([]);
  const [prods, setProds] = useState<string[]>([]);
  const [days, setDays] = useState(60);
  const [when, setWhen] = useState('');
  const [count, setCount] = useState<number | null>(null);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const t = templateByName(template);
  const nParams = t ? paramCount(t.body) : params.length;
  const audience = (): Audience => {
    switch (type) {
      case 'bought_category': return { type, category_ids: cats };
      case 'interested_category': return { type, category_ids: cats, days };
      case 'interested_product': return { type, product_ids: prods, days };
      case 'inactive': return { type, days: Math.max(days, 7) };
      case 'viewed_not_bought': return { type, days: Math.min(days, 90) };
      default: return { type: 'all' };
    }
  };
  const check = () => start(async () => { const r = await audienceCount(audience()); setCount(r.ok ? r.data ?? 0 : null); setMsg(r.ok ? null : { ok: false, text: r.error ?? 'Failed' }); });
  const send = () => start(async () => {
    const c = await audienceCount(audience());
    if (!c.ok) { setMsg({ ok: false, text: c.error ?? 'Failed' }); return; }
    const cost = Math.round((c.data ?? 0) * APPROX_INR.MARKETING);
    if (!confirm(`Send "${template}" to ${c.data} customers${when ? ` on ${when.replace('T', ' ')}` : ' now'}? Roughly ₹${cost} in Meta charges.`)) return;
    const r = await createBroadcast({
      name: name || `${template} ${new Date().toLocaleDateString('en-IN')}`, template, lang: 'en', params: params.slice(0, nParams),
      button_param: button, header_image: image, audience: audience(), scheduled_at: when ? fromIstInput(when) : null,
    });
    setMsg(r.ok ? { ok: true, text: `Queued for ${r.data?.queued ?? 0} customers. Sending starts ${when ? 'at the scheduled time' : 'within a minute'} (promotions pause overnight).` } : { ok: false, text: r.error ?? 'Failed' });
    if (r.ok) router.refresh();
  });
  const chip = (list: string[], set: (v: string[]) => void, id: string) => set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <section className="panel">
      <h2 style={{ fontSize: 20, margin: 0 }}>New broadcast</h2>
      <p className="small muted" style={{ margin: 0 }}>Goes only to customers who opted in to offers and have not replied STOP, and never more than your weekly limit per person. Write <code>{'{first_name}'}</code> to use each person’s first name.</p>
      <div className="grid2">
        <label className="field">Internal name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Diwali launch" /></label>
        <label className="field">Template<select value={template} onChange={(e) => setTemplate(e.target.value)}>
          {marketing.map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}</select><small>{t?.body}</small></label>
        {Array.from({ length: nParams }, (_, i) => (
          <label key={i} className="field">{`{{${i + 1}}}`}<input value={params[i] ?? ''} maxLength={200} onChange={(e) => setParams(Array.from({ length: Math.max(nParams, params.length) }, (_, j) => (j === i ? e.target.value : params[j] ?? '')))}
            placeholder={t?.sample[i]} /></label>))}
        {t?.button && <label className="field">Button link ending<input value={button} onChange={(e) => setButton(e.target.value)} placeholder={t.buttonSample} /><small>{t.button.url.replace('{{1}}', button || '…')}</small></label>}
        <label className="field">Header image link (optional)<input value={image} onChange={(e) => setImage(e.target.value)} placeholder="https://…" /><small>Only if the template has an image header.</small></label>
      </div>
      <div className="grid2">
        <label className="field">Who gets it<select value={type} onChange={(e) => { setType(e.target.value as Audience['type']); setCount(null); }}>
          {(Object.keys(AUDIENCE_LABEL) as Audience['type'][]).map((k) => <option key={k} value={k}>{AUDIENCE_LABEL[k]}</option>)}</select></label>
        {['interested_category', 'interested_product', 'inactive', 'viewed_not_bought'].includes(type) &&
          <label className="field">{type === 'inactive' ? 'No order for (days)' : 'Within the last (days)'}<input inputMode="numeric" value={days} onChange={(e) => setDays(Number(e.target.value.replace(/\D/g, '')) || 1)} /></label>}
        {(type === 'bought_category' || type === 'interested_category') && <div className="chips full">{categories.map((c) => (
          <button type="button" key={c.id} className={`chip${cats.includes(c.id) ? ' on' : ''}`} onClick={() => chip(cats, setCats, c.id)}>{c.name}</button>))}</div>}
        {type === 'interested_product' && <div className="full" style={{ display: 'grid', gap: 6 }}>
          <input className="input" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ maxHeight: 180, overflowY: 'auto', display: 'grid', gap: 4 }}>{products.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 60).map((p) => (
            <label key={p.id} className="check small"><input type="checkbox" checked={prods.includes(p.id)} onChange={() => chip(prods, setProds, p.id)} />{p.name}</label>))}</div></div>}
        <label className="field">Send at (India time, optional)<input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /><small>Leave empty to send now.</small></label>
      </div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <button className="btn" disabled={pending} onClick={check}>Count recipients</button>
        <button className="btn solid" disabled={pending} onClick={send}>{when ? 'Schedule broadcast' : 'Send broadcast'}</button>
        {count !== null && <span className="small"><b>{count}</b> customers · about ₹{Math.round(count * APPROX_INR.MARKETING)} in Meta charges</span>}
      </div>
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </section>
  );
}

export function BroadcastCancel({ id }: { id: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <button className="link small" style={{ color: 'var(--bad)' }} disabled={pending}
    onClick={() => { if (confirm('Stop the messages that have not gone out yet?')) start(async () => { await cancelBroadcast(id); router.refresh(); }); }}>Stop</button>;
}

export function NewArrivalPicker({ products }: { products: Opt[] }) {
  const router = useRouter();
  const [id, setId] = useState('');
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <section className="panel">
      <h2 style={{ fontSize: 20, margin: 0 }}>Announce a new arrival</h2>
      <p className="small muted" style={{ margin: 0 }}>Messages customers who bought or browsed that category in the last 90 days (template <code>new_arrival</code>). Sent one hour later, so you can stop it.</p>
      <select className="input" value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose a product…</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <button className="btn solid small" style={{ justifySelf: 'start' }} disabled={!id || pending} onClick={() => start(async () => {
        const r = await queueNewArrival(id);
        setMsg(r.ok ? { ok: true, text: `Queued for ${r.data ?? 0} customers.` } : { ok: false, text: r.error ?? 'Failed' });
        if (r.ok) router.refresh();
      })}>Queue messages</button>
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
    </section>
  );
}

export function WaSettingsForm({ settings, isOwner, agentConnected }: { settings: WaSettings; isOwner: boolean; agentConnected: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(settings);
  const [tpl, setTpl] = useState(settings.agent_templates.join(', '));
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const num = (k: keyof WaSettings, label: string, help = '', disabled = false) => (
    <label className="field">{label}<input inputMode="numeric" disabled={disabled} value={String(f[k])} onChange={(e) => setF({ ...f, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} />{help && <small>{help}</small>}</label>);
  return (
    <section className="panel">
      <h2 style={{ fontSize: 20, margin: 0 }}>Rules</h2>
      <div className="grid2">
        {num('marketing_per_week', 'Promotional messages per person per week', 'Back-in-stock alerts they asked for do not count.')}
        <div className="grid2">{num('quiet_start_hour', 'Quiet from (hour)', '24-hour, India time')}{num('quiet_end_hour', 'Quiet until (hour)')}</div>
        <label className="check full"><input type="checkbox" checked={f.auto_new_arrivals} onChange={(e) => setF({ ...f, auto_new_arrivals: e.target.checked })} />Announce automatically when a product is first published</label>
      </div>
      <h3 style={{ fontFamily: 'var(--b)', fontSize: 15, margin: '6px 0 0' }}>WhatsApp agent {agentConnected ? '' : <span className="muted small">(not connected: set AGENT_API_KEY)</span>}</h3>
      {!isOwner && <p className="small muted" style={{ margin: 0 }}>Only the owner can change the agent settings.</p>}
      <div className="grid2">
        <label className="check"><input type="checkbox" disabled={!isOwner} checked={f.agent_enabled} onChange={(e) => setF({ ...f, agent_enabled: e.target.checked })} />Allow the agent to message shoppers</label>
        <label className="field">Templates the agent may use<input disabled={!isOwner} value={tpl} onChange={(e) => setTpl(e.target.value)} /><small>Comma-separated template names.</small></label>
        {num('agent_cooldown_days', 'Wait between agent messages to one person (days)')}
        {num('agent_max_coupon_pct', 'Largest personal discount the agent may offer (%)', '0 = no coupons', !isOwner)}
        <label className="field">Largest personal discount (₹)<input inputMode="numeric" disabled={!isOwner} value={String(f.agent_max_coupon_paise / 100)} onChange={(e) => setF({ ...f, agent_max_coupon_paise: (Number(e.target.value.replace(/\D/g, '')) || 0) * 100 })} /></label>
        {num('agent_coupon_hours', 'Personal coupons expire after (hours)', '', !isOwner)}
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
        <button className="btn solid" disabled={pending} onClick={() => start(async () => {
          const r = await saveWaSettings({ ...f, agent_templates: tpl.split(',').map((x) => x.trim()).filter(Boolean) });
          setMsg(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: r.error ?? 'Failed' });
          if (r.ok) router.refresh();
        })}>Save rules</button>
        {msg && <span className={msg.ok ? 'ok' : 'err'}>{msg.text}</span>}
      </div>
    </section>
  );
}
