'use client';
import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { addToBag, requestBackInStock } from '@/app/(shop)/actions';
import type { Variant } from '@/lib/catalog';
import { inr, percentOff } from '@/lib/money';

export function BuyBox({ variants, soon, upiPct, signedIn = false, next = '/' }: { variants: Variant[]; soon: boolean; upiPct: number; signedIn?: boolean; next?: string }) {
  const colors = useMemo(() => [...new Map(variants.map((v) => [v.color_name, v.color_hex])).entries()], [variants]);
  const [color, setColor] = useState(colors[0]?.[0] ?? '');
  const forColor = variants.filter((v) => v.color_name === color);
  const [size, setSize] = useState<string | null>(forColor.find((v) => v.stock > 0)?.size ?? null);
  const chosen = forColor.find((v) => v.size === size) ?? forColor[0];
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  if (!chosen) return null;
  const add = () => start(async () => {
    if (!size) { setMsg({ ok: false, text: 'Please pick a size.' }); return; }
    const r = await addToBag(chosen.id, 1);
    setMsg({ ok: r.ok, text: r.message });
  });
  const soldOut = Boolean(size) && chosen.stock === 0;
  const notify = () => start(async () => {
    const r = await requestBackInStock(chosen.id);
    setMsg({ ok: r.ok, text: r.message });
  });
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div>
        <div className="price">
          <b>{inr(chosen.price_paise)}</b>
          {chosen.mrp_paise > chosen.price_paise && <><s>{inr(chosen.mrp_paise)}</s><span className="off">{percentOff(chosen.price_paise, chosen.mrp_paise)}% off</span></>}
        </div>
        <p className="muted small" style={{ margin: '4px 0 0' }}>Inclusive of all taxes · {inr(Math.round(chosen.price_paise * (100 - upiPct) / 100))} with UPI ({upiPct}% off)</p>
      </div>
      {colors.length > 1 && (
        <div><p className="small" style={{ margin: '0 0 8px' }}>Colour: <b>{color}</b></p>
          <div className="swatches">{colors.map(([n, h]) => (
            <button key={n} className={`sw${n === color ? ' on' : ''}`} style={{ background: h }} aria-label={n} aria-pressed={n === color}
              onClick={() => { setColor(n); setSize(variants.find((v) => v.color_name === n && v.stock > 0)?.size ?? null); setMsg(null); }} />
          ))}</div></div>
      )}
      <div>
        <p className="small" style={{ margin: '0 0 8px' }}>Size {chosen.stock > 0 && chosen.stock <= 3 && size && <span style={{ color: 'var(--warn)' }}>· only {chosen.stock} left</span>}
          <Link href="/size-guide" className="link" style={{ float: 'right', fontSize: 14 }}>Size guide</Link></p>
        <div className="sizes" role="radiogroup" aria-label="Size">{forColor.map((v) => (
          <button key={v.id} className={`sz${v.size === size ? ' on' : ''}${v.stock === 0 ? ' out' : ''}`} role="radio" aria-checked={v.size === size}
            aria-label={v.stock === 0 ? `${v.size}, sold out` : v.size} disabled={soon && v.stock === 0}
            onClick={() => { setSize(v.size); setMsg(null); }}>{v.size}</button>
        ))}</div>
      </div>
      {soldOut && !soon ? (
        signedIn
          ? <button className="btn wide" onClick={notify} disabled={pending}>{pending ? 'Saving…' : `WhatsApp me when size ${size} is back`}</button>
          : <Link className="btn wide" href={`/login?next=${encodeURIComponent(next)}`}>Sign in to get a restock alert for size {size}</Link>
      ) : (
        <button className="btn solid wide" onClick={add} disabled={pending || soon || !forColor.some((v) => v.stock > 0)}>
          {soon ? 'Coming soon' : !forColor.some((v) => v.stock > 0) ? 'Sold out: pick a size for an alert' : pending ? 'Adding…' : 'Add to bag'}
        </button>
      )}
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status">{msg.text} {msg.ok && !soldOut && <Link className="link" href="/cart">View bag</Link>}</p>}
    </div>
  );
}
