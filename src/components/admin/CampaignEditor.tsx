'use client';
import { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { previewCampaign, saveCampaign, type CampaignInput } from '@/app/admin/growth-actions';
import { BASE_THEME, KINDS, MOTIFS, MOTIF_LABEL, PRESETS, TOKENS, checkTheme, deriveTheme, presetById, type CampaignKind, type Motif, type ThemeTokens } from '@/lib/themes';
import { fromIstInput, toIstInput } from '@/lib/ist';

export type EditorCampaign = {
  id: string | null; slug: string; name: string; kind: CampaignKind; preset: string | null; starts_at: string | null; ends_at: string | null;
  priority: number; theme: Partial<ThemeTokens>; motif: Motif; hero: Record<string, string>; announce: string[];
  collection_title: string | null; collection_intro: string | null; product_ids: string[]; category_ids: string[]; show_in_nav: boolean;
};
type Opt = { id: string; name: string; active?: boolean };

const TOKEN_LABEL: Record<(typeof TOKENS)[number], string> = {
  bg: 'Background', ink: 'Text', mute: 'Muted text', line: 'Lines', surf: 'Soft panels', tint: 'Tint', acc: 'Accent', on_acc: 'Text on accent', card: 'Cards & fields',
};
const slugify = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export function CampaignEditor({ c, products, categories }: { c: EditorCampaign; products: Opt[]; categories: Opt[] }) {
  const router = useRouter();
  const [f, setF] = useState(() => ({
    ...c,
    starts: toIstInput(c.starts_at), ends: toIstInput(c.ends_at),
    theme: { ...BASE_THEME, ...c.theme } as ThemeTokens,
    hero: { kicker: '', title: '', text: '', image: '', cta: '', href: '', ...c.hero },
    announce: [...c.announce, '', '', ''].slice(0, 3),
    collection_title: c.collection_title ?? '', collection_intro: c.collection_intro ?? '',
  }));
  const [advanced, setAdvanced] = useState(false);
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const check = useMemo(() => checkTheme(f.theme), [f.theme]);

  const applyPreset = (id: string) => {
    const p = presetById(id);
    if (!p) return;
    setF((o) => ({
      ...o, preset: p.id, kind: p.kind, motif: p.motif, theme: { ...p.theme },
      name: o.name || p.name, slug: o.slug || slugify(`${p.id}-${new Date().getFullYear()}`),
      hero: { ...o.hero, kicker: p.hero.kicker, title: p.hero.title, text: p.hero.text, cta: p.hero.cta },
      announce: [p.announce, o.announce[1] ?? '', o.announce[2] ?? ''],
      collection_title: o.collection_title || p.hero.kicker,
    }));
  };
  const setBase = (k: 'bg' | 'ink' | 'acc', v: string) => setF((o) => ({ ...o, theme: deriveTheme({ bg: o.theme.bg, ink: o.theme.ink, acc: o.theme.acc, [k]: v }) }));
  const toggle = (list: 'product_ids' | 'category_ids', id: string) =>
    setF((o) => ({ ...o, [list]: o[list].includes(id) ? o[list].filter((x) => x !== id) : [...o[list], id] }));

  const save = (thenPreview: boolean) => start(async () => {
    const starts_at = fromIstInput(f.starts); const ends_at = fromIstInput(f.ends);
    if (!starts_at || !ends_at) { setMsg({ ok: false, text: 'Pick a start and end date and time.' }); return; }
    const input: CampaignInput = {
      slug: f.slug, name: f.name, kind: f.kind, preset: f.preset, starts_at, ends_at, priority: Number(f.priority) || 0,
      theme: f.theme, motif: f.motif, hero: f.hero as CampaignInput['hero'], announce: f.announce.map((a) => a.trim()).filter(Boolean),
      collection_title: f.collection_title || null, collection_intro: f.collection_intro || null,
      product_ids: f.product_ids, category_ids: f.category_ids, show_in_nav: f.show_in_nav,
    };
    const r = await saveCampaign(c.id, input);
    if (!r.ok || !r.data) { setMsg({ ok: false, text: r.error ?? 'Could not save.' }); return; }
    if (thenPreview) { await previewCampaign(r.data.id); window.open('/', '_blank'); }
    setMsg({ ok: true, text: check.ok ? 'Saved.' : 'Saved as a draft. Fix the colour warnings before scheduling it.' });
    if (!c.id) router.replace(`/admin/campaigns/${r.data.id}`); else router.refresh();
  });

  const vars = Object.fromEntries(TOKENS.map((k) => [`--${k === 'on_acc' ? 'on-acc' : k}`, f.theme[k]])) as React.CSSProperties;
  const shown = products.filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase())).slice(0, 80);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <h1>{c.id ? 'Edit theme' : 'New theme'}</h1>
      <div className="cols2">
        <div style={{ display: 'grid', gap: 18 }}>
          <section className="panel">
            <h2 style={{ fontSize: 20, margin: 0 }}>1. Start from a ready-made look</h2>
            <label className="field">Look<select value={f.preset ?? ''} onChange={(e) => applyPreset(e.target.value)}>
              <option value="">Choose…</option>{PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.when})</option>)}</select>
              <small>Fills the colours, decoration, banner words and announcement. Change anything afterwards.</small></label>
          </section>

          <section className="panel grid2">
            <h2 className="full" style={{ fontSize: 20, margin: 0 }}>2. Name and dates</h2>
            <label className="field">Name<input value={f.name} maxLength={60} onChange={(e) => { const v = e.target.value; setF((o) => ({ ...o, name: v, slug: c.id ? o.slug : slugify(v) })); }} /></label>
            <label className="field">Web address<input value={f.slug} maxLength={40} onChange={(e) => set('slug', slugify(e.target.value))} /><small>/collections/{f.slug || '…'}</small></label>
            <label className="field">Type<select value={f.kind} onChange={(e) => set('kind', e.target.value as CampaignKind)}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
            <label className="field">Priority (0–100)<input inputMode="numeric" value={f.priority} onChange={(e) => set('priority', Number(e.target.value.replace(/\D/g, '')) || 0)} /><small>When two themes overlap, the higher number shows.</small></label>
            <label className="field">Starts (India time)<input type="datetime-local" value={f.starts} onChange={(e) => set('starts', e.target.value)} /></label>
            <label className="field">Ends (India time)<input type="datetime-local" value={f.ends} onChange={(e) => set('ends', e.target.value)} /></label>
          </section>

          <section className="panel">
            <h2 style={{ fontSize: 20, margin: 0 }}>3. Colours and decoration</h2>
            <div className="grid2">
              {(['bg', 'ink', 'acc'] as const).map((k) => (
                <label key={k} className="field">{TOKEN_LABEL[k]}<input type="color" value={f.theme[k]} onChange={(e) => setBase(k, e.target.value)} style={{ padding: 4 }} /></label>))}
              <label className="field">Decoration<select value={f.motif} onChange={(e) => set('motif', e.target.value as Motif)}>{MOTIFS.map((m) => <option key={m} value={m}>{MOTIF_LABEL[m]}</option>)}</select></label>
            </div>
            <button type="button" className="link small" style={{ justifySelf: 'start' }} onClick={() => setAdvanced(!advanced)}>{advanced ? 'Hide' : 'Show'} all nine colours</button>
            {advanced && <div className="grid2">{TOKENS.map((k) => (
              <label key={k} className="field">{TOKEN_LABEL[k]}<input type="color" value={f.theme[k]} onChange={(e) => set('theme', { ...f.theme, [k]: e.target.value })} style={{ padding: 4 }} /></label>))}</div>}
            {check.ok ? <p className="ok" style={{ margin: 0 }}>✓ Readable: passes the contrast checks.</p>
              : <div className="note" style={{ background: '#fbebeb' }}><b>Fix before scheduling:</b><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{check.problems.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          </section>

          <section className="panel grid2">
            <h2 className="full" style={{ fontSize: 20, margin: 0 }}>4. Homepage banner and announcement</h2>
            <small className="full muted">Empty fields keep what is in Store settings. Put *stars* around words for italics in the headline.</small>
            <label className="field">Small heading<input value={f.hero.kicker} maxLength={60} onChange={(e) => set('hero', { ...f.hero, kicker: e.target.value })} /></label>
            <label className="field">Headline<input value={f.hero.title} maxLength={90} onChange={(e) => set('hero', { ...f.hero, title: e.target.value })} /></label>
            <label className="field full">Text<input value={f.hero.text} maxLength={220} onChange={(e) => set('hero', { ...f.hero, text: e.target.value })} /></label>
            <label className="field">Image (path in product-images, or /img/…)<input value={f.hero.image} maxLength={300} onChange={(e) => set('hero', { ...f.hero, image: e.target.value })} /></label>
            <label className="field">Button text<input value={f.hero.cta} maxLength={30} onChange={(e) => set('hero', { ...f.hero, cta: e.target.value })} /></label>
            <label className="field full">Button link (blank = this theme’s collection)<input value={f.hero.href} maxLength={100} placeholder={`/collections/${f.slug}`} onChange={(e) => set('hero', { ...f.hero, href: e.target.value })} /></label>
            {f.announce.map((a, i) => (
              <label key={i} className="field full">Announcement {i + 1}{i === 0 ? ' (shown)' : ' (spare)'}<input value={a} maxLength={120} onChange={(e) => set('announce', f.announce.map((x, j) => (j === i ? e.target.value : x)))} /></label>))}
          </section>

          <section className="panel">
            <h2 style={{ fontSize: 20, margin: 0 }}>5. The collection</h2>
            <div className="grid2">
              <label className="field">Collection title<input value={f.collection_title} maxLength={60} onChange={(e) => set('collection_title', e.target.value)} /></label>
              <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.show_in_nav} onChange={(e) => set('show_in_nav', e.target.checked)} />Show in the top menu</label>
              <label className="field full">Short intro<input value={f.collection_intro} maxLength={300} onChange={(e) => set('collection_intro', e.target.value)} /></label>
            </div>
            <p className="small" style={{ margin: 0 }}><b>Whole categories</b></p>
            <div className="chips">{categories.map((cat) => (
              <button type="button" key={cat.id} className={`chip${f.category_ids.includes(cat.id) ? ' on' : ''}`} onClick={() => toggle('category_ids', cat.id)}>{cat.name}</button>))}</div>
            <p className="small" style={{ margin: 0 }}><b>Hand-picked products</b> ({f.product_ids.length}) — shown first, in the order you pick them</p>
            <input className="input" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
            <div style={{ maxHeight: 260, overflowY: 'auto', display: 'grid', gap: 4 }}>{shown.map((p) => (
              <label key={p.id} className="check small"><input type="checkbox" checked={f.product_ids.includes(p.id)} onChange={() => toggle('product_ids', p.id)} />
                {f.product_ids.includes(p.id) && <b>{f.product_ids.indexOf(p.id) + 1}.</b>} {p.name}{p.active === false && <span className="muted"> (hidden)</span>}</label>))}</div>
          </section>
        </div>

        <div style={{ position: 'sticky', top: 20, display: 'grid', gap: 12 }}>
          <section className="panel" style={{ padding: 0, overflow: 'hidden' }} aria-label="Preview">
            <div style={{ ...vars, background: 'var(--bg)', color: 'var(--ink)' }}>
              <div className="announce" style={{ fontSize: 12 }}>{(f.announce[0] || 'Announcement bar').replace(/\*/g, '')}</div>
              {f.motif !== 'none' && <div className={`motif m-${f.motif}`} />}
              <div style={{ padding: 18, display: 'grid', gap: 10 }}>
                <span className="kick" style={{ margin: 0 }}>{f.hero.kicker || 'Small heading'}</span>
                <p style={{ fontFamily: 'var(--d)', fontSize: 28, lineHeight: 1.1, margin: 0 }}>{(f.hero.title || 'Your headline').replace(/\*/g, '')}</p>
                <p className="muted small" style={{ margin: 0 }}>{f.hero.text || 'Muted text looks like this.'}</p>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span className="btn small" style={{ background: 'var(--acc)', color: 'var(--on-acc)', borderColor: 'var(--acc)' }}>{f.hero.cta || 'Shop now'}</span>
                  <span className="link small" style={{ color: 'var(--acc)' }}>A link</span>
                </div>
                <div style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 12, padding: 12, display: 'flex', gap: 10, alignItems: 'center' }}>
                  <span style={{ width: 54, height: 66, borderRadius: 8, background: 'var(--surf)', position: 'relative' }}><span className="bdg hot" style={{ top: 4, left: 4, fontSize: 9, padding: '2px 6px' }}>Trending</span></span>
                  <span className="small"><b>Product card</b><br /><span className="muted">₹1,299</span></span>
                </div>
              </div>
            </div>
          </section>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button className="btn solid" disabled={pending} onClick={() => save(false)}>{pending ? 'Saving…' : 'Save'}</button>
            <button className="btn" disabled={pending} onClick={() => save(true)}>Save &amp; preview shop</button>
          </div>
          {msg && <p className={msg.ok ? 'ok' : 'err'} role="status" style={{ margin: 0 }}>{msg.text}</p>}
          <p className="small muted" style={{ margin: 0 }}>Saving does not publish. Use <b>Schedule</b> on the Themes list to switch it on for its dates. Preview shows the shop with this theme in your browser only.</p>
        </div>
      </div>
    </div>
  );
}
