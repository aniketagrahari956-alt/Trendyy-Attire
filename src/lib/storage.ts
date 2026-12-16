import { publicEnv } from '@/lib/public-env';

// Public product images live in the "product-images" bucket. Seeded demo images live in /public/img.
export function productImageUrl(path: string | null | undefined) {
  if (!path) return '/img/placeholder.svg';
  if (path.startsWith('/img/')) return path;
  const safe = path.split('/').map(encodeURIComponent).join('/');
  return `${publicEnv.supabaseUrl}/storage/v1/object/public/product-images/${safe}`;
}
