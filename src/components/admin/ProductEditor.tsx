'use client';
import { useState, useTransition } from 'react';
import { shrinkImage } from '@/lib/image-shrink';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { saveProduct } from '@/app/admin/actions';
import { productImageUrl } from '@/lib/storage';
import { rupeesToPaise } from '@/lib/money';

type VCost = { cost_paise: number } | { cost_paise: number }[] | null;
export type EditorProduct = {
  id: string; name: string; slug: string; description: string; category_id: string; tag: string | null; gst_rate: number; hsn_code: string | null; active: boolean;
  variants: { id: string; sku: string; size: string; color_name: string; color_hex: string; price_paise: number; mrp_paise: number; stock: number; weight_g: number; active: boolean; variant_costs: VCost }[];
  product_images: { path: string; alt: string; sort: number }[];
};
type Row = { id?: string; sku: string; size: string; color_name: string; color_hex: string; price: string; mrp: string; cost: string; stock: string; weight_g: string; active: boolean };

const costOf = (c: VCost) => (Array.isArray(c) ? c[0]?.cost_paise : c?.cost_paise) ?? 0;
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);


export function ProductEditor({ product, categories }: { product: EditorProduct | null; categories: { id: string; name: string }[] }) {
  const router = useRouter();
  const [f, setF] = useState({
    name: product?.name ?? '', slug: product?.slug ?? '', description: product?.description ?? '', category_id: product?.category_id ?? categories[0]?.id ?? '',
    tag: product?.tag ?? '', gst_rate: String(product?.gst_rate ?? 5), hsn_code: product?.hsn_code ?? '', active: product?.active ?? false,
  });
  const [rows, setRows] = useState<Row[]>(product?.variants.map((v) => ({
    id: v.id, sku: v.sku, size: v.size, color_name: v.color_name, color_hex: v.color_hex, price: String(v.price_paise / 100), mrp: String(v.mrp_paise / 100),
    cost: String(costOf(v.variant_costs) / 100), stock: String(v.stock), weight_g: String(v.weight_g), active: v.active,
  })) ?? []);
  const [images, setImages] = useState(product ? [...product.product_images].sort((a, b) => a.sort - b.sort).map(({ path, alt }) => ({ path, alt })) : []);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof f, v: string | boolean) => setF((o) => ({ ...o, [k]: v }));
  const setRow = (i: number, k: keyof Row, v: string | boolean) => setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));

  const addSizes = (sizes: string[]) => {
    const base = (f.slug || slugify(f.name)).toUpperCase().slice(0, 20) || 'ITEM';
    const last = rows[rows.length - 1];
    setRows((r) => [...r, ...sizes.map((s) => ({ sku: `${base}-${s}`.replace(/[^A-Z0-9-]/g, ''), size: s, color_name: last?.color_name ?? 'Black', color_hex: last?.color_hex ?? '#1d1d1f',
      price: last?.price ?? '', mrp: last?.mrp ?? '', cost: last?.cost ?? '', stock: '0', weight_g: last?.weight_g ?? '400', active: true }))]);
  };

  const upload = async (files: FileList | null) => {
    if (!files) return;
    setBusy(true); setMsg(null);
    try {
      const sb = supabaseBrowser();
      for (const file of Array.from(files).slice(0, 10 - images.length)) {
        const img = await shrinkImage(file, 1600, 0.8);
        const path = `${slugify(f.slug || f.name) || 'product'}/${crypto.randomUUID().replace(/-/g, '')}.${img.ext}`;
        const { error } = await sb.storage.from('product-images').upload(path, img.blob, { contentType: img.type, cacheControl: '31536000' });
        if (error) throw new Error('Upload failed: ' + error.message);
        setImages((im) => [...im, { path, alt: f.name }]);
      }
    } catch (e) { setMsg({ ok: false, text: e instanceof Error ? e.message : 'Upload failed' }); }
    finally { setBusy(false); }
  };

  const save = () => {
    const variants = rows.map((r) => ({
      id: r.id, sku: r.sku, size: r.size, color_name: r.color_name, color_hex: r.color_hex,
      price_paise: rupeesToPaise(r.price) ?? -1, mrp_paise: rupeesToPaise(r.mrp) ?? -1, cost_paise: rupeesToPaise(r.cost || '0') ?? -1,
      stock: Number.parseInt(r.stock || '0', 10), weight_g: Number.parseInt(r.weight_g || '400', 10), active: r.active,
    }));
    start(async () => {
      const r = await saveProduct({ id: product?.id ?? null, product: { ...f, slug: f.slug || slugify(f.name), gst_rate: Number(f.gst_rate), tag: f.tag as '' }, variants, images });
      setMsg(r.ok ? { ok: true, text: 'Saved. The shop is updated.' } : { ok: false, text: r.error ?? 'Could not save' });
      if (r.ok && !product && r.id) router.replace(`/admin/products/${r.id}`);
      else if (r.ok) router.refresh();
    });
  };

  return (
    <div style={{ display: 'grid', gap: 20, maxWidth: 1100 }}>
      <h1>{product ? 'Edit' : 'Add'} <em>product</em></h1>
      <section className="panel grid2">
        <label className="field full">Name<input value={f.name} onChange={(e) => set('name', e.target.value)} onBlur={() => !f.slug && set('slug', slugify(f.name))} maxLength={120} /></label>
        <label className="field">Web address<input value={f.slug} onChange={(e) => set('slug', slugify(e.target.value))} maxLength={80} /><small>/product/{f.slug || '…'}</small></label>
        <label className="field">Category<select value={f.category_id} onChange={(e) => set('category_id', e.target.value)}>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="field">Label<select value={f.tag} onChange={(e) => set('tag', e.target.value)}><option value="">None</option><option value="new">New</option><option value="best">Bestseller</option><option value="soon">Coming soon</option></select></label>
        <label className="field">GST rate<select value={f.gst_rate} onChange={(e) => set('gst_rate', e.target.value)}>{['0', '5', '12', '18'].map((g) => <option key={g} value={g}>{g}%</option>)}</select><small>Confirm the rate for each price band with your CA.</small></label>
        <label className="field">HSN code<input value={f.hsn_code} onChange={(e) => set('hsn_code', e.target.value.replace(/\D/g, ''))} maxLength={8} /></label>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.active} onChange={(e) => set('active', e.target.checked)} />Live in the shop</label>
        <label className="field full">Description<textarea rows={5} value={f.description} onChange={(e) => set('description', e.target.value)} maxLength={4000} /></label>
      </section>

      <section className="panel">
        <h2 style={{ fontSize: 20, margin: 0 }}>Photos</h2>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {images.map((im, i) => (
            <div key={im.path} style={{ display: 'grid', gap: 4, width: 110 }}>
              <Image src={productImageUrl(im.path)} alt="" width={110} height={138} style={{ objectFit: 'cover', borderRadius: 8 }} />
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <button className="link small" disabled={i === 0} onClick={() => setImages((a) => { const b = [...a]; [b[i - 1], b[i]] = [b[i]!, b[i - 1]!]; return b; })}>← First</button>
                <button className="link small" onClick={() => setImages((a) => a.filter((_, j) => j !== i))}>Remove</button>
              </div>
            </div>
          ))}
        </div>
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={busy} onChange={(e) => upload(e.target.files)} />
        <small className="muted">The first photo is the main one. Portrait 4:5 photos on the same plain background look best; they are resized to 1600 px.</small>
      </section>

      <section className="panel">
        <div className="sec-hd" style={{ margin: 0 }}><h2 style={{ fontSize: 20, margin: 0 }}>Sizes, prices &amp; stock</h2>
          <div style={{ display: 'flex', gap: 8 }}><button className="chip" onClick={() => addSizes(['S', 'M', 'L', 'XL', 'XXL'])}>+ S–XXL</button><button className="chip" onClick={() => addSizes(['28', '30', '32', '34', '36'])}>+ 28–36</button><button className="chip" onClick={() => addSizes(['Free'])}>+ Free size</button></div></div>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>SKU</th><th>Size</th><th>Colour</th><th></th><th className="num">Price ₹</th><th className="num">MRP ₹</th><th className="num">Cost ₹</th><th className="num">Stock</th><th className="num">Weight g</th><th>Live</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id ?? `n${i}`}>
              <td><input className="input" style={{ minWidth: 140 }} value={r.sku} onChange={(e) => setRow(i, 'sku', e.target.value.toUpperCase())} /></td>
              <td><input className="input" style={{ width: 70 }} value={r.size} onChange={(e) => setRow(i, 'size', e.target.value)} /></td>
              <td><input className="input" style={{ width: 110 }} value={r.color_name} onChange={(e) => setRow(i, 'color_name', e.target.value)} /></td>
              <td><input type="color" value={r.color_hex} onChange={(e) => setRow(i, 'color_hex', e.target.value)} aria-label="Colour swatch" /></td>
              {(['price', 'mrp', 'cost', 'stock', 'weight_g'] as const).map((k) => <td key={k}><input className="input" style={{ width: 90, textAlign: 'right' }} inputMode="decimal" value={r[k]} onChange={(e) => setRow(i, k, e.target.value)} /></td>)}
              <td><input type="checkbox" checked={r.active} onChange={(e) => setRow(i, 'active', e.target.checked)} aria-label="Size on sale" /></td>
            </tr>
          ))}</tbody>
        </table></div>
        <small className="muted">Cost price is private: only owner, manager and accountant can see it. It is used for profit in Billing.</small>
      </section>

      <div style={{ display: 'flex', gap: 12, alignItems: 'center', position: 'sticky', bottom: 0, background: 'var(--bg)', padding: '12px 0' }}>
        <button className="btn solid" onClick={save} disabled={pending || busy}>{pending ? 'Saving…' : 'Save product'}</button>
        {msg && <span className={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</span>}
      </div>
    </div>
  );
}
