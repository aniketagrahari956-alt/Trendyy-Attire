'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';
import { submitReview } from '@/app/(shop)/account/actions';
import { shrinkImage } from '@/lib/image-shrink';

// Review photos: max 1200 px, WebP where the browser supports it (see lib/image-shrink).

export function ReviewForm({ orderItemId, userId }: { orderItemId: string; userId: string }) {
  const router = useRouter();
  const [rating, setRating] = useState(0);
  const [fit, setFit] = useState<'' | 'small' | 'true' | 'large'>('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [photos, setPhotos] = useState<{ path: string; preview: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const upload = async (files: FileList | null) => {
    if (!files) return;
    setBusy(true); setMsg(null);
    try {
      const sb = supabaseBrowser();
      for (const f of Array.from(files).slice(0, 4 - photos.length)) {
        const { blob, ext, type } = await shrinkImage(f, 1200, 0.78);
        const path = `${userId}/${crypto.randomUUID().replace(/-/g, '')}.${ext}`;
        const { error } = await sb.storage.from('review-photos').upload(path, blob, { contentType: type, upsert: false });
        if (error) throw new Error('Upload failed. Please try again.');
        setPhotos((p) => [...p, { path, preview: URL.createObjectURL(blob) }]);
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Upload failed.' });
    } finally { setBusy(false); }
  };

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rating) { setMsg({ ok: false, text: 'Please choose a star rating.' }); return; }
    setBusy(true);
    const r = await submitReview({ orderItemId, rating, title, body, fit, photos: photos.map((p) => p.path) });
    setBusy(false);
    if (!r.ok) { setMsg({ ok: false, text: r.error ?? 'Could not save.' }); return; }
    setMsg({ ok: true, text: r.status === 'pending' ? 'Thanks! Your review will appear once we check the photos.' : 'Thanks! Your review is live.' });
    setTimeout(() => router.push('/account'), 1600);
  };

  return (
    <form onSubmit={send} style={{ display: 'grid', gap: 16 }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="field">Your rating</legend>
        <div style={{ display: 'flex', gap: 6 }}>{[1, 2, 3, 4, 5].map((n) => (
          <button type="button" key={n} aria-label={`${n} star${n > 1 ? 's' : ''}`} aria-pressed={rating === n} onClick={() => setRating(n)}
            style={{ fontSize: 32, background: 'none', border: 0, color: n <= rating ? 'var(--ink)' : 'var(--line)' }}>★</button>))}</div>
      </fieldset>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}><legend className="field">How did it fit?</legend>
        <div className="chips">{([['small', 'Runs small'], ['true', 'True to size'], ['large', 'Runs large']] as const).map(([k, l]) => (
          <button type="button" key={k} className={`chip${fit === k ? ' on' : ''}`} aria-pressed={fit === k} onClick={() => setFit(fit === k ? '' : k)}>{l}</button>))}</div>
      </fieldset>
      <label className="field">Headline<input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={2} maxLength={80} placeholder="Soft, warm, a little long" /></label>
      <label className="field">Your review<textarea value={body} onChange={(e) => setBody(e.target.value)} required minLength={10} maxLength={2000} rows={5} placeholder="Fabric, fit, colour, what you wore it with…" /></label>
      <div className="field">Photos (optional, up to 4)
        <small>Photos are checked by our team before they appear.</small>
        <div className="rphotos">{photos.map((p) => (
          // eslint-disable-next-line @next/next/no-img-element -- local preview of a just-picked file
          <img key={p.path} src={p.preview} alt="Your photo" />))}</div>
        {photos.length < 4 && <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={(e) => upload(e.target.files)} disabled={busy} />}
      </div>
      {msg && <p className={msg.ok ? 'ok' : 'err'} role="status">{msg.text}</p>}
      <button className="btn solid" disabled={busy}>{busy ? 'Please wait…' : 'Post review'}</button>
    </form>
  );
}
