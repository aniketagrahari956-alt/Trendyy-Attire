-- Trendyy Attire: seasonal, festival and occasion themes ("campaigns").
-- A campaign re-skins the storefront (colours + decorative motif), swaps the homepage banner and
-- announcement bar, and gets its own curated collection page at /collections/<slug>.
-- Campaigns are scheduled: the live one is the active campaign whose window contains now();
-- if two overlap, the higher priority wins. Outside any campaign the normal Linen theme shows.

-- Colour tokens must be plain #rrggbb values: nothing else can reach the page's <style> tag.
create or replace function public.valid_theme(t jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select jsonb_typeof(t) = 'object' and not exists (
    select 1 from jsonb_each(t) e
     where e.key not in ('bg', 'ink', 'mute', 'line', 'surf', 'tint', 'acc', 'on_acc', 'card')
        or jsonb_typeof(e.value) <> 'string'
        or (e.value #>> '{}') !~ '^#[0-9a-fA-F]{6}$');
$$;

create table public.campaigns (
  id               uuid primary key default gen_random_uuid(),
  slug             text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name             text not null check (char_length(name) between 2 and 60),
  kind             text not null default 'festival' check (kind in ('season', 'festival', 'occasion', 'sale')),
  preset           text check (char_length(preset) <= 30),
  starts_at        timestamptz not null,
  ends_at          timestamptz not null,
  priority         int not null default 0 check (priority between 0 and 100),
  active           boolean not null default false,   -- false = draft (never shown to shoppers)
  theme            jsonb not null default '{}' check (public.valid_theme(theme)),
  motif            text not null default 'none'
                   check (motif in ('none', 'lights', 'rangoli', 'colours', 'crescent', 'snow', 'sun', 'rain', 'petals', 'leaves', 'stars', 'confetti')),
  hero             jsonb not null default '{}' check (jsonb_typeof(hero) = 'object' and pg_column_size(hero) < 4000),
  announce         text[] not null default '{}' check (coalesce(array_length(announce, 1), 0) <= 3),
  collection_title text check (char_length(collection_title) <= 60),
  collection_intro text check (char_length(collection_intro) <= 300),
  product_ids      uuid[] not null default '{}' check (coalesce(array_length(product_ids, 1), 0) <= 60),
  category_ids     uuid[] not null default '{}' check (coalesce(array_length(category_ids, 1), 0) <= 20),
  show_in_nav      boolean not null default true,
  created_by       uuid references auth.users (id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at > starts_at),
  check (ends_at - starts_at <= interval '120 days')
);
create index campaigns_window_idx on public.campaigns (starts_at, ends_at) where active;
create trigger campaigns_touch before update on public.campaigns for each row execute function public.touch_updated_at();

alter table public.campaigns enable row level security;
-- Shoppers see only the campaigns that are live right now (drafts and future dates stay private).
create policy campaigns_read on public.campaigns for select using (
  (active and now() >= starts_at and now() < ends_at) or public.has_staff_role('owner', 'manager'));
create policy campaigns_write on public.campaigns for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

-- A ready-made draft for the next festival. It stays hidden until the owner adds products and switches it on.
insert into public.campaigns (slug, name, kind, preset, starts_at, ends_at, priority, active, theme, motif, hero, announce, collection_title, collection_intro)
values (
  'christmas-2026', 'Christmas & New Year 2026', 'festival', 'christmas',
  '2026-12-19 18:30:00+00', '2027-01-01 18:30:00+00', 50, false,
  '{"bg":"#fbf8f3","ink":"#1f2a22","mute":"#5f6b62","line":"#e6ded2","surf":"#f1e9dc","tint":"#e8dcc8","acc":"#a3262f","on_acc":"#fbf8f3","card":"#ffffff"}',
  'snow',
  '{"kicker":"The holiday edit","title":"Dressed up for *the season*","text":"Party shirts, cosy knits and gifting picks, delivered before the 25th.","image":"/img/hero-1.jpg","cta":"Shop the edit","href":"/collections/christmas-2026"}',
  '{"Order by *21 Dec* for Christmas delivery in metro cities"}',
  'The holiday edit', 'Party-ready shirts, warm layers and easy gifts.'
) on conflict (slug) do nothing;

-- New functions are executable by everyone unless revoked by name (a per-schema default cannot remove
-- PostgreSQL's built-in PUBLIC grant). The colour check runs for whoever saves a campaign.
revoke execute on function public.valid_theme(jsonb) from public, anon, authenticated;
grant execute on function public.valid_theme(jsonb) to authenticated;
