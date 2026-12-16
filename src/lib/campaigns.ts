import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { supabaseServer } from '@/lib/supabase/server';
import { getStaff } from '@/lib/auth';
import { getProducts, type Product } from '@/lib/catalog';
import type { CampaignKind, Motif, ThemeTokens } from '@/lib/themes';

export type CampaignHero = { kicker?: string; title?: string; text?: string; image?: string; cta?: string; href?: string };
export type Campaign = {
  id: string; slug: string; name: string; kind: CampaignKind; preset: string | null; starts_at: string; ends_at: string; priority: number;
  active: boolean; theme: Partial<ThemeTokens>; motif: Motif; hero: CampaignHero; announce: string[];
  collection_title: string | null; collection_intro: string | null; product_ids: string[]; category_ids: string[]; show_in_nav: boolean;
};

export const CAMPAIGN_COLS = 'id, slug, name, kind, preset, starts_at, ends_at, priority, active, theme, motif, hero, announce, collection_title, collection_intro, product_ids, category_ids, show_in_nav';
export const PREVIEW_COOKIE = 'ta_theme_preview';

export const isLive = (c: Pick<Campaign, 'active' | 'starts_at' | 'ends_at'>, now = Date.now()) =>
  c.active && Date.parse(c.starts_at) <= now && now < Date.parse(c.ends_at);

// The campaign shoppers see right now. Owners/managers can preview any campaign (even a draft)
// in their own browser; nobody else is affected by a preview.
export const getLiveCampaign = cache(async (): Promise<{ campaign: Campaign | null; preview: boolean }> => {
  const sb = await supabaseServer();
  const pv = (await cookies()).get(PREVIEW_COOKIE)?.value;
  if (pv && /^[0-9a-f-]{36}$/.test(pv)) {
    const s = await getStaff();
    if (s.aal2 && (s.role === 'owner' || s.role === 'manager')) {
      const { data } = await sb.from('campaigns').select(CAMPAIGN_COLS).eq('id', pv).maybeSingle();
      if (data) return { campaign: data as Campaign, preview: true };
    }
  }
  const now = new Date().toISOString();
  const { data } = await sb.from('campaigns').select(CAMPAIGN_COLS)
    .eq('active', true).lte('starts_at', now).gt('ends_at', now)
    .order('priority', { ascending: false }).order('starts_at', { ascending: false }).limit(1).maybeSingle();
  return { campaign: (data as Campaign | null) ?? null, preview: false };
});

// Row-level security returns a campaign by slug only while it is live (or to owner/manager).
export const getCampaignBySlug = cache(async (slug: string): Promise<Campaign | null> => {
  if (!/^[a-z0-9-]{2,40}$/.test(slug)) return null;
  const sb = await supabaseServer();
  const { data } = await sb.from('campaigns').select(CAMPAIGN_COLS).eq('slug', slug).maybeSingle();
  return (data as Campaign | null) ?? null;
});

// Hand-picked products first (in the order chosen), then the rest of the chosen categories.
export async function campaignProducts(c: Campaign, limit = 60): Promise<Product[]> {
  const [picked, fromCats] = await Promise.all([
    c.product_ids.length ? getProducts({ ids: c.product_ids, limit }) : Promise.resolve([]),
    c.category_ids.length ? getProducts({ categoryIds: c.category_ids, limit }) : Promise.resolve([]),
  ]);
  const seen = new Set(picked.map((p) => p.id));
  return [...picked, ...fromCats.filter((p) => !seen.has(p.id))].slice(0, limit);
}
