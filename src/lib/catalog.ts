import 'server-only';
import { cache } from 'react';
import { supabaseServer } from '@/lib/supabase/server';

export type Category = { id: string; slug: string; name: string; grp: 'top' | 'bottom'; image_path: string | null };
export type Variant = { id: string; sku: string; size: string; color_name: string; color_hex: string; price_paise: number; mrp_paise: number; stock: number; sort: number };
export type Product = {
  id: string; slug: string; name: string; description: string; tag: 'new' | 'best' | 'soon' | null; category_id: string;
  created_at: string; sort: number; auto_badge: 'trending' | 'price_drop' | null;
  variants: Variant[]; product_images: { path: string; alt: string; sort: number }[];
};
export type Rating = { product_id: string; average: number; total: number; r5: number; r4: number; r3: number; r2: number; r1: number; fit_small: number; fit_true: number; fit_large: number };
export type StoreSettings = {
  upi_discount_pct: number; shipping_fee_paise: number; free_shipping_min_paise: number;
  gateway_fee_pct_upi: number; gateway_fee_pct_other: number;
  announce: string[]; hero: { kicker: string; title: string; text: string; image: string; cta: string; href: string };
};

const DEFAULT_SETTINGS: StoreSettings = {
  upi_discount_pct: 5, shipping_fee_paise: 7900, free_shipping_min_paise: 99900, gateway_fee_pct_upi: 0, gateway_fee_pct_other: 2,
  announce: ['Pay with UPI and get an extra 5% off', 'Free shipping on orders over ₹999'],
  hero: { kicker: 'New season', title: 'Layers made for *city* winters', text: 'Jackets, hoodies and easy chinos, delivered across India.', image: '/img/hero-1.jpg', cta: 'Shop the collection', href: '/shop' },
};

const PRODUCT_COLS = 'id, slug, name, description, tag, category_id, created_at, sort, auto_badge, variants(id, sku, size, color_name, color_hex, price_paise, mrp_paise, stock, sort), product_images(path, alt, sort)';

export const getSettings = cache(async (): Promise<StoreSettings> => {
  const sb = await supabaseServer();
  const { data } = await sb.from('settings').select('value').eq('key', 'store').maybeSingle();
  const v = (data?.value ?? {}) as Partial<StoreSettings>;
  return { ...DEFAULT_SETTINGS, ...v, hero: { ...DEFAULT_SETTINGS.hero, ...(v.hero ?? {}) } };
});

export const getCategories = cache(async (): Promise<Category[]> => {
  const sb = await supabaseServer();
  const { data } = await sb.from('categories').select('id, slug, name, grp, image_path').eq('active', true).order('sort');
  return (data ?? []) as Category[];
});

const UUID = /^[0-9a-f-]{36}$/;

export async function getProducts(opts: {
  categoryId?: string; categoryIds?: string[]; ids?: string[]; tag?: 'new' | 'best'; badge?: 'trending' | 'price_drop'; limit?: number;
} = {}): Promise<Product[]> {
  const sb = await supabaseServer();
  let q = sb.from('products').select(PRODUCT_COLS).eq('active', true);
  if (opts.categoryId) q = q.eq('category_id', opts.categoryId);
  if (opts.categoryIds) q = q.in('category_id', opts.categoryIds.filter((x) => UUID.test(x)));
  if (opts.ids) q = q.in('id', opts.ids.filter((x) => UUID.test(x)));
  if (opts.tag) q = q.eq('tag', opts.tag);
  if (opts.badge) q = q.eq('auto_badge', opts.badge);
  const { data } = await q.order('sort').order('created_at', { ascending: false }).limit(opts.limit ?? 200);
  const list = ((data ?? []) as Product[]).map(sortParts);
  // Hand-picked lists keep the order staff chose.
  return opts.ids ? list.sort((a, b) => opts.ids!.indexOf(a.id) - opts.ids!.indexOf(b.id)) : list;
}

export const getProduct = cache(async (slug: string): Promise<Product | null> => {
  if (!/^[a-z0-9-]{2,80}$/.test(slug)) return null;
  const sb = await supabaseServer();
  const { data } = await sb.from('products').select(PRODUCT_COLS).eq('slug', slug).eq('active', true).maybeSingle();
  return data ? sortParts(data as Product) : null;
});

export async function getRatings(productIds: string[]): Promise<Map<string, Rating>> {
  if (!productIds.length) return new Map();
  const sb = await supabaseServer();
  const { data } = await sb.from('product_ratings').select('*').in('product_id', productIds);
  return new Map(((data ?? []) as Rating[]).map((r) => [r.product_id, { ...r, average: Number(r.average) }]));
}

function sortParts(p: Product): Product {
  return {
    ...p,
    variants: [...(p.variants ?? [])].sort((a, b) => a.sort - b.sort),
    product_images: [...(p.product_images ?? [])].sort((a, b) => a.sort - b.sort),
  };
}

export function priceRange(p: Product) {
  const live = p.variants.length ? p.variants : [];
  const cheapest = live.reduce<Variant | null>((m, v) => (!m || v.price_paise < m.price_paise ? v : m), null);
  return { price: cheapest?.price_paise ?? 0, mrp: cheapest?.mrp_paise ?? 0 };
}

export function inStock(p: Product) {
  return p.variants.some((v) => v.stock > 0);
}
