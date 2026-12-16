import 'server-only';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';

export type Review = {
  id: string; rating: number; title: string; body: string; fit: 'small' | 'true' | 'large' | null; size: string | null;
  photos: string[]; display_name: string; helpful_count: number; created_at: string; photoUrls: string[];
};

export async function getReviews(productId: string, opts: { stars?: number; withPhotos?: boolean; sort?: 'recent' | 'helpful' | 'high' | 'low' }) {
  const sb = await supabaseServer();
  let q = sb.from('reviews').select('id, rating, title, body, fit, size, photos, display_name, helpful_count, created_at')
    .eq('product_id', productId).eq('status', 'published');
  if (opts.stars) q = opts.stars <= 3 ? q.lte('rating', 3) : q.eq('rating', opts.stars);
  if (opts.withPhotos) q = q.neq('photos', '{}');
  const order = { recent: ['created_at', false], helpful: ['helpful_count', false], high: ['rating', false], low: ['rating', true] } as const;
  const [col, asc] = order[opts.sort ?? 'recent'];
  const { data } = await q.order(col, { ascending: asc }).order('created_at', { ascending: false }).limit(30);
  const rows = (data ?? []) as Omit<Review, 'photoUrls'>[];

  // Review photos are private files. Published ones are shown through links that expire after an hour.
  const paths = rows.flatMap((r) => r.photos);
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await supabaseAdmin().storage.from('review-photos').createSignedUrls(paths, 3600);
    signed?.forEach((s) => { if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl); });
  }
  return rows.map((r) => ({ ...r, photoUrls: r.photos.map((p) => urls.get(p)).filter((u): u is string => Boolean(u)) }));
}
