-- Trendyy Attire: dynamic pricing for the top sellers and the slowest sellers.
--
-- How it works (run weekly by cron, or on demand from Admin → Pricing):
--   1. Rank live products by units sold in the last N days (paid, not cancelled/returned).
--   2. Top 5 = "hot": badge "Trending" and, only if the owner sets a markup, a small rise (never above MRP).
--   3. Bottom 10 = "slow": a discount that deepens each week the product stays slow
--      (10% → 15% → 20% … up to a cap), but NEVER below cost price + a minimum markup.
--   4. Products that leave a bucket go back to their normal price automatically.
-- Modes: "suggest" (owner approves each change) or "auto" (applied straight away).
-- Everyone sees the same price; prices are never personalised per shopper.
-- The engine only ever writes variants.price_paise, so the cart, checkout, invoices and reports
-- keep working exactly as before.

-- Settings that must not be public (the cost floor hints at cost price) live in a staff-only table.
create table public.private_settings (
  key        text primary key check (key ~ '^[a-z_]{2,40}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);
alter table public.private_settings enable row level security;
create policy private_settings_rw on public.private_settings for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

alter table public.products
  add column auto_badge   text check (auto_badge in ('trending', 'price_drop')),
  add column price_locked boolean not null default false;   -- "never let the engine touch this product"

create table public.dynamic_prices (
  variant_id       uuid primary key references public.variants (id) on delete cascade,
  product_id       uuid not null references public.products (id) on delete cascade,
  bucket           text not null check (bucket in ('hot', 'slow')),
  base_price_paise int not null check (base_price_paise > 0),   -- the normal price we return to
  new_price_paise  int not null check (new_price_paise > 0),
  status           text not null default 'suggested' check (status in ('suggested', 'applied')),
  weeks            int not null default 1 check (weeks between 1 and 52),
  units_sold       int not null default 0,
  reason           text not null default '' check (char_length(reason) <= 200),
  run_id           bigint,
  created_at       timestamptz not null default now(),
  applied_at       timestamptz,
  applied_by       uuid references auth.users (id)
);
create index dynamic_prices_product_idx on public.dynamic_prices (product_id);

create table public.price_engine_runs (
  id      bigint generated always as identity primary key,
  ran_at  timestamptz not null default now(),
  actor   uuid references auth.users (id),
  mode    text not null check (mode in ('suggest', 'apply')),
  summary jsonb not null default '{}'
);

-- Every price change, whoever made it. Useful for audits and for answering "was this really a price drop?".
create table public.price_history (
  id              bigint generated always as identity primary key,
  variant_id      uuid not null references public.variants (id) on delete cascade,
  old_price_paise int not null,
  new_price_paise int not null,
  source          text not null check (source in ('manual', 'dynamic', 'revert')),
  actor           uuid references auth.users (id),
  created_at      timestamptz not null default now()
);
create index price_history_variant_idx on public.price_history (variant_id, created_at desc);

alter table public.dynamic_prices    enable row level security;
alter table public.price_engine_runs enable row level security;
alter table public.price_history     enable row level security;
create policy dynamic_prices_read on public.dynamic_prices for select using (public.has_staff_role('owner', 'manager', 'accountant'));
create policy price_engine_runs_read on public.price_engine_runs for select using (public.has_staff_role('owner', 'manager', 'accountant'));
create policy price_history_read on public.price_history for select using (public.has_staff_role('owner', 'manager', 'accountant'));
-- No write policies: only the functions below change these tables.

-- ───────── Helpers ─────────
create or replace function public.pricing_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select '{"enabled":false,"mode":"suggest","window_days":30,"hot_count":5,"slow_count":10,
           "hot_markup_pct":0,"slow_discount_pct":10,"slow_step_pct":5,"slow_max_discount_pct":30,
           "min_markup_over_cost_pct":30,"min_age_days":21,"min_stock":3}'::jsonb
         || coalesce((select value from public.private_settings where key = 'pricing'), '{}'::jsonb);
$$;

-- ₹1,234 → ₹1,229 · ₹1,299 → ₹1,299 (always rounds DOWN to a price ending in 9).
create or replace function public.price_round9(p int) returns int
language sql immutable set search_path = '' as $$
  select greatest((((p / 100) + 1) / 10) * 10 - 1, 1) * 100;
$$;

-- Units sold per live product in the window, plus what the engine needs to decide.
create or replace function public._price_rank(s jsonb)
returns table (product_id uuid, units int, revenue bigint, stock int, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with sales as (
    select oi.product_id, sum(oi.qty)::int as units, sum(oi.line_total_paise)::bigint as revenue
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
     where o.paid_at >= now() - make_interval(days => (s ->> 'window_days')::int)
       and o.status not in ('pending_payment', 'expired', 'cancelled', 'returned', 'refunded')
     group by 1
  )
  select p.id, coalesce(sa.units, 0), coalesce(sa.revenue, 0),
         (select coalesce(sum(v.stock), 0)::int from public.variants v where v.product_id = p.id and v.active),
         p.created_at
    from public.products p
    left join sales sa on sa.product_id = p.id
   where p.active and not p.price_locked and p.tag is distinct from 'soon'
     and p.created_at <= now() - make_interval(days => (s ->> 'min_age_days')::int);
$$;

-- Badges follow reality: "Trending" for current top sellers, "Price drop" only while a real reduction is live.
create or replace function public._refresh_badges(p_product uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.products p set auto_badge = x.badge
    from (
      select p2.id,
             case when exists (select 1 from public.dynamic_prices d where d.product_id = p2.id and d.bucket = 'hot') then 'trending'
                  when exists (select 1 from public.dynamic_prices d join public.variants v on v.id = d.variant_id
                                where d.product_id = p2.id and d.bucket = 'slow' and v.price_paise < d.base_price_paise) then 'price_drop'
             end as badge
        from public.products p2
       where p_product is null or p2.id = p_product
    ) x
   where x.id = p.id and p.auto_badge is distinct from x.badge;
end $$;

-- Put suggested prices live (all, or one product's).
create or replace function public._apply_dynamic(p_product uuid, p_actor uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  perform set_config('trendyy.price_source', 'dynamic', true);
  for r in select * from public.dynamic_prices
            where status = 'suggested' and (p_product is null or product_id = p_product)
            order by variant_id for update
  loop
    update public.variants set price_paise = r.new_price_paise where id = r.variant_id;
    update public.dynamic_prices set status = 'applied', applied_at = now(), applied_by = p_actor where variant_id = r.variant_id;
    n := n + 1;
  end loop;
  perform set_config('trendyy.price_source', '', true);
  perform public._refresh_badges(p_product);
  return n;
end $$;

-- Put the normal price back and forget the dynamic row (all, or one product's).
create or replace function public._revert_dynamic(p_product uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  perform set_config('trendyy.price_source', 'revert', true);
  for r in select d.*, v.price_paise as current_price from public.dynamic_prices d join public.variants v on v.id = d.variant_id
            where p_product is null or d.product_id = p_product order by d.variant_id for update of d
  loop
    if r.current_price <> r.base_price_paise then
      update public.variants set price_paise = r.base_price_paise where id = r.variant_id;
      n := n + 1;
    end if;
    delete from public.dynamic_prices where variant_id = r.variant_id;
  end loop;
  perform set_config('trendyy.price_source', '', true);
  perform public._refresh_badges(p_product);
  return n;
end $$;

-- ───────── The engine ─────────
-- p_apply: null = follow the saved mode; true = apply now; false = suggestions only.
create or replace function public.run_price_engine(p_apply boolean default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s          jsonb := public.pricing_settings();
  v_actor    uuid := auth.uid();
  v_apply    boolean;
  v_run      bigint;
  v_hot      uuid[];
  v_slow     uuid[];
  v_window   int := (s ->> 'window_days')::int;
  v_markup   int := least(greatest((s ->> 'hot_markup_pct')::int, 0), 10);
  v_disc0    int := least(greatest((s ->> 'slow_discount_pct')::int, 0), 50);
  v_step     int := least(greatest((s ->> 'slow_step_pct')::int, 0), 20);
  v_max      int := least(greatest((s ->> 'slow_max_discount_pct')::int, 0), 60);
  v_floor_pct int := greatest((s ->> 'min_markup_over_cost_pct')::int, 0);
  r          record;
  v_base     int;
  v_new      int;
  v_floor    int;
  v_disc     int;
  v_weeks    int;
  v_reason   text;
  n_rows     int := 0;
  n_reverted int := 0;
  n_applied  int := 0;
begin
  -- Staff run it from the back office (owner/manager with two-step login).
  -- The weekly cron runs it without a signed-in user, and then only when the owner has switched it on.
  if v_actor is not null and not public.has_staff_role('owner', 'manager') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if v_actor is null and not coalesce((s ->> 'enabled')::boolean, false) then
    return jsonb_build_object('skipped', 'Dynamic pricing is switched off');
  end if;
  v_apply := coalesce(p_apply, s ->> 'mode' = 'auto');

  select coalesce(array_agg(product_id order by units desc, revenue desc, product_id), '{}') into v_hot
    from (select * from public._price_rank(s) where units > 0 and stock > 0
           order by units desc, revenue desc, product_id limit greatest((s ->> 'hot_count')::int, 0)) h;

  select coalesce(array_agg(product_id order by units, created_at, product_id), '{}') into v_slow
    from (select * from public._price_rank(s)
           where stock >= greatest((s ->> 'min_stock')::int, 1) and not (product_id = any (v_hot))
           order by units, created_at, product_id limit greatest((s ->> 'slow_count')::int, 0)) w;

  insert into public.price_engine_runs (actor, mode) values (v_actor, case when v_apply then 'apply' else 'suggest' end)
  returning id into v_run;

  -- 1. Products that left their bucket go back to normal.
  for r in select distinct d.product_id from public.dynamic_prices d
            where not ((d.bucket = 'hot' and d.product_id = any (v_hot)) or (d.bucket = 'slow' and d.product_id = any (v_slow)))
  loop
    n_reverted := n_reverted + public._revert_dynamic(r.product_id);
  end loop;

  -- 2. Work out the new price for every live variant of the chosen products.
  for r in
    select v.id as variant_id, v.product_id, v.price_paise, v.mrp_paise, coalesce(vc.cost_paise, 0) as cost,
           case when v.product_id = any (v_hot) then 'hot' else 'slow' end as bucket,
           d.base_price_paise as prev_base, d.created_at as prev_created,
           coalesce(rk.units, 0) as units
      from public.variants v
      left join public.variant_costs vc on vc.variant_id = v.id
      left join public.dynamic_prices d on d.variant_id = v.id
      left join public._price_rank(s) rk on rk.product_id = v.product_id
     where v.active and v.product_id = any (v_hot || v_slow)
     order by v.id
  loop
    v_base := coalesce(r.prev_base, r.price_paise);
    -- Weeks in the bucket are counted from when the product entered it, so re-running the engine
    -- on the same day never deepens a discount (half a day of slack absorbs cron timing jitter).
    v_weeks := case when r.prev_created is null then 1
                    else least(1 + floor((extract(epoch from now() - r.prev_created) + 43200) / 604800)::int, 52) end;
    if r.bucket = 'hot' then
      v_new := least(r.mrp_paise, public.price_round9(v_base * (100 + v_markup) / 100));
      if v_markup = 0 or v_new <= v_base then v_new := v_base; end if;
      v_reason := format('Top seller: %s sold in %s days', r.units, v_window)
                  || case when v_new > v_base then format(' · +%s%%', v_markup) else '' end;
    elsif r.cost <= 0 then
      v_new := v_base;
      v_reason := 'Slow seller, but no cost price is saved, so it was not discounted';
    else
      v_disc  := least(v_max, v_disc0 + (v_weeks - 1) * v_step);
      v_floor := ceil(r.cost * (100 + v_floor_pct) / 100.0)::int;
      v_new   := least(v_base, greatest(public.price_round9(v_base * (100 - v_disc) / 100), v_floor));
      v_reason := format('Slow seller: %s sold in %s days · %s%% off (week %s)', r.units, v_window, v_disc, v_weeks)
                  || case when v_new = v_floor and v_floor < v_base then ' · held at cost floor' else '' end
                  || case when v_new >= v_base then ' · already at cost floor, no discount' else '' end;
    end if;

    insert into public.dynamic_prices (variant_id, product_id, bucket, base_price_paise, new_price_paise, status, weeks, units_sold, reason, run_id)
    -- Nothing to approve when the live price already is the new price.
    values (r.variant_id, r.product_id, r.bucket, v_base, v_new, case when r.price_paise = v_new then 'applied' else 'suggested' end,
            v_weeks, r.units, left(v_reason, 200), v_run)
    on conflict (variant_id) do update set
      bucket = excluded.bucket, base_price_paise = excluded.base_price_paise, new_price_paise = excluded.new_price_paise,
      weeks = excluded.weeks, units_sold = excluded.units_sold, reason = excluded.reason, run_id = excluded.run_id,
      status = excluded.status;
    n_rows := n_rows + 1;
  end loop;

  if v_apply then n_applied := public._apply_dynamic(null, v_actor); end if;
  perform public._refresh_badges(null);

  update public.price_engine_runs set summary = jsonb_build_object(
    'hot', to_jsonb(v_hot), 'slow', to_jsonb(v_slow), 'variants', n_rows, 'applied', n_applied, 'reverted', n_reverted)
   where id = v_run;
  return jsonb_build_object('run', v_run, 'hot', cardinality(v_hot), 'slow', cardinality(v_slow),
                            'variants', n_rows, 'applied', n_applied, 'reverted', n_reverted, 'mode', case when v_apply then 'apply' else 'suggest' end);
end $$;

-- Owner/manager decisions from the Pricing page.
-- apply  = put this product's suggestions live      revert = back to normal price now
-- lock   = revert and never auto-price it again      unlock = let the engine consider it again
-- p_product null with 'revert' = switch everything back to normal prices.
create or replace function public.price_engine_decide(p_product uuid, p_decision text)
returns int language plpgsql security definer set search_path = '' as $$
declare n int := 0;
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_decision = 'apply' and p_product is not null then
    n := public._apply_dynamic(p_product, auth.uid());
  elsif p_decision = 'revert' then
    n := public._revert_dynamic(p_product);
  elsif p_decision = 'lock' and p_product is not null then
    n := public._revert_dynamic(p_product);
    update public.products set price_locked = true where id = p_product;
  elsif p_decision = 'unlock' and p_product is not null then
    update public.products set price_locked = false where id = p_product;
  else
    raise exception 'Unknown decision';
  end if;
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'pricing.' || p_decision, 'product', coalesce(p_product::text, 'all'), jsonb_build_object('variants', n));
  return n;
end $$;

-- Every price change is logged. A price typed by staff wins: the engine forgets that variant
-- (its typed price becomes the new normal price) and its badge is refreshed.
create or replace function public.on_variant_price_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_src text := coalesce(nullif(current_setting('trendyy.price_source', true), ''), 'manual');
begin
  if new.price_paise is distinct from old.price_paise then
    insert into public.price_history (variant_id, old_price_paise, new_price_paise, source, actor)
    values (new.id, old.price_paise, new.price_paise, v_src, auth.uid());
    if v_src = 'manual' and exists (select 1 from public.dynamic_prices where variant_id = new.id) then
      delete from public.dynamic_prices where variant_id = new.id;
      perform public._refresh_badges(new.product_id);
    end if;
  end if;
  return new;
end $$;

create trigger variants_price_change after update of price_paise on public.variants
  for each row execute function public.on_variant_price_change();

-- Lock every new function first (PostgreSQL grants EXECUTE to PUBLIC by default), then open only what staff call.
revoke execute on function public.pricing_settings() from public, anon, authenticated;
revoke execute on function public.price_round9(int) from public, anon, authenticated;
revoke execute on function public._price_rank(jsonb) from public, anon, authenticated;
revoke execute on function public._refresh_badges(uuid) from public, anon, authenticated;
revoke execute on function public._apply_dynamic(uuid, uuid) from public, anon, authenticated;
revoke execute on function public._revert_dynamic(uuid) from public, anon, authenticated;
revoke execute on function public.run_price_engine(boolean) from public, anon, authenticated;
revoke execute on function public.price_engine_decide(uuid, text) from public, anon, authenticated;
revoke execute on function public.on_variant_price_change() from public, anon, authenticated;

grant execute on function public.run_price_engine(boolean) to authenticated;
grant execute on function public.price_engine_decide(uuid, text) to authenticated;
grant execute on function public.on_variant_price_change() to authenticated;
