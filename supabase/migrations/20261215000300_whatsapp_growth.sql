-- Trendyy Attire: GST invoices, consent records, shopper activity, WhatsApp outbox/broadcasts/alerts,
-- and the data functions the separately-built WhatsApp agent uses.
--
-- Privacy rules built in here (DPDP Act 2023 friendly):
--   • Promotional WhatsApp only to customers who ticked "offers" (marketing_opt_in) and never after STOP.
--   • Personalised follow-ups (based on what someone browsed) also need personalise_opt_in.
--   • Browsing is recorded only with consent; withdrawing consent deletes that person's browsing history.
--   • Every consent change is logged with when and where it happened (proof of consent).
--   • The agent never receives phone numbers: it asks this database to send, and the database checks consent.

-- ───────────────────────── Consent ─────────────────────────
alter table public.profiles
  add column personalise_opt_in boolean not null default false,   -- "use what I browse to suggest things to me"
  add column whatsapp_blocked   boolean not null default false;   -- customer replied STOP
grant update (personalise_opt_in) on public.profiles to authenticated;

create table public.consent_events (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  purpose    text not null check (purpose in ('whatsapp_updates', 'marketing', 'personalise', 'whatsapp_stop')),
  granted    boolean not null,
  source     text not null default 'account' check (char_length(source) <= 30),
  created_at timestamptz not null default now()
);
create index consent_events_user_idx on public.consent_events (user_id, created_at desc);

create or replace function public.log_consent_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_src text := coalesce(nullif(current_setting('trendyy.consent_source', true), ''), 'account');
begin
  -- Ticking a WhatsApp box again after STOP is a fresh, explicit opt-in.
  if v_src <> 'whatsapp' and ((new.marketing_opt_in and not old.marketing_opt_in) or (new.whatsapp_opt_in and not old.whatsapp_opt_in)) then
    new.whatsapp_blocked := false;
  end if;
  if new.whatsapp_opt_in is distinct from old.whatsapp_opt_in then
    insert into public.consent_events (user_id, purpose, granted, source) values (new.id, 'whatsapp_updates', new.whatsapp_opt_in, v_src);
  end if;
  if new.marketing_opt_in is distinct from old.marketing_opt_in then
    insert into public.consent_events (user_id, purpose, granted, source) values (new.id, 'marketing', new.marketing_opt_in, v_src);
  end if;
  if new.personalise_opt_in is distinct from old.personalise_opt_in then
    insert into public.consent_events (user_id, purpose, granted, source) values (new.id, 'personalise', new.personalise_opt_in, v_src);
    if not new.personalise_opt_in then
      delete from public.shopper_events where user_id = new.id;   -- withdrawal means we stop using it
    end if;
  end if;
  if new.whatsapp_blocked and not old.whatsapp_blocked then
    insert into public.consent_events (user_id, purpose, granted, source) values (new.id, 'whatsapp_stop', true, v_src);
  end if;
  return new;
end $$;

-- ───────────────────────── Shopper activity (consented only) ─────────────────────────
create table public.shopper_events (
  id         bigint generated always as identity primary key,
  user_id    uuid references auth.users (id) on delete cascade,
  visitor_id uuid,
  kind       text not null check (kind in ('view_product', 'add_to_cart', 'begin_checkout', 'search', 'view_collection')),
  product_id uuid references public.products (id) on delete cascade,
  variant_id uuid references public.variants (id) on delete set null,
  query      text check (char_length(query) <= 80),
  created_at timestamptz not null default now(),
  check (user_id is not null or visitor_id is not null)
);
create index shopper_events_user_idx on public.shopper_events (user_id, created_at desc) where user_id is not null;
create index shopper_events_visitor_idx on public.shopper_events (visitor_id) where user_id is null;
create index shopper_events_created_idx on public.shopper_events (created_at);

create trigger profiles_consent before update on public.profiles for each row execute function public.log_consent_change();

-- Called from the storefront. Records only with consent: the cookie choice, or the account setting.
create or replace function public.track_event(p_kind text, p_product uuid, p_variant uuid, p_query text, p_visitor uuid, p_cookie_ok boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if p_kind not in ('view_product', 'add_to_cart', 'begin_checkout', 'search', 'view_collection') then return false; end if;
  if v_uid is null and p_visitor is null then return false; end if;
  if not (coalesce(p_cookie_ok, false)
          or (v_uid is not null and exists (select 1 from public.profiles where id = v_uid and personalise_opt_in))) then
    return false;
  end if;
  if not public.hit_rate_limit('track:' || coalesce(v_uid::text, p_visitor::text), 120, 600) then return false; end if;
  if p_product is not null and not exists (select 1 from public.products where id = p_product and active) then return false; end if;
  if p_variant is not null and not exists (select 1 from public.variants where id = p_variant and product_id = p_product) then return false; end if;
  -- One product view per 30 minutes is enough.
  if p_kind = 'view_product' and exists (
       select 1 from public.shopper_events e
        where e.kind = 'view_product' and e.product_id = p_product and e.created_at > now() - interval '30 minutes'
          and ((v_uid is not null and e.user_id = v_uid) or (v_uid is null and e.visitor_id = p_visitor))) then
    return true;
  end if;
  insert into public.shopper_events (user_id, visitor_id, kind, product_id, variant_id, query)
  values (v_uid, case when v_uid is null then p_visitor end, p_kind, p_product, p_variant, left(nullif(btrim(p_query), ''), 80));
  return true;
end $$;

-- After sign-in, browsing done on this device (before signing in) is attached to the account.
create or replace function public.claim_visitor_events(p_visitor uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null or p_visitor is null then return 0; end if;
  update public.shopper_events set user_id = auth.uid(), visitor_id = null
   where visitor_id = p_visitor and user_id is null and created_at > now() - interval '30 days';
  get diagnostics n = row_count;
  return n;
end $$;

-- ───────────────────────── Back-in-stock requests ─────────────────────────
create table public.product_interests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  product_id  uuid not null references public.products (id) on delete cascade,
  variant_id  uuid not null references public.variants (id) on delete cascade,
  kind        text not null default 'back_in_stock' check (kind in ('back_in_stock')),
  created_at  timestamptz not null default now(),
  notified_at timestamptz,
  unique (user_id, variant_id, kind)
);
create index product_interests_variant_idx on public.product_interests (variant_id) where notified_at is null;

-- ───────────────────────── WhatsApp settings and helpers ─────────────────────────
create or replace function public.wa_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select '{"marketing_per_week":2,"quiet_start_hour":21,"quiet_end_hour":9,"auto_new_arrivals":false,
           "agent_enabled":false,"agent_templates":["cart_reminder","browse_followup","personal_offer"],
           "agent_cooldown_days":3,"agent_max_coupon_pct":10,"agent_max_coupon_paise":50000,"agent_coupon_hours":48}'::jsonb
         || coalesce((select value from public.private_settings where key = 'whatsapp'), '{}'::jsonb);
$$;

-- The phone number Supabase verified by OTP (never the editable profile field). 10 digits or null.
create or replace function public._verified_phone(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select right(regexp_replace(u.phone, '\D', '', 'g'), 10)
    from auth.users u where u.id = p_user and coalesce(u.phone, '') ~ '^\+?91[6-9][0-9]{9}$';
$$;

create or replace function public._first_name(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(split_part(btrim(full_name), ' ', 1), '') from public.profiles where id = p_user), 'there');
$$;

create or replace function public.wa_can_market(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select marketing_opt_in and not whatsapp_blocked from public.profiles where id = p_user), false)
         and public._verified_phone(p_user) is not null;
$$;

-- ───────────────────────── Broadcasts and the outbox ─────────────────────────
create table public.wa_campaigns (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (char_length(name) between 2 and 80),
  template     text not null check (template ~ '^[a-z0-9_]+$' and char_length(template) <= 512),
  lang         text not null default 'en' check (lang ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  params       text[] not null default '{}' check (coalesce(array_length(params, 1), 0) <= 10),
  button_param text check (char_length(button_param) <= 200),
  header_image text check (header_image ~ '^https://' and char_length(header_image) <= 500),
  audience     jsonb not null check (jsonb_typeof(audience) = 'object'),
  status       text not null default 'draft' check (status in ('draft', 'queued', 'cancelled')),
  scheduled_at timestamptz,
  queued_at    timestamptz,
  queued_count int not null default 0,
  created_by   uuid references auth.users (id),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create trigger wa_campaigns_touch before update on public.wa_campaigns for each row execute function public.touch_updated_at();

-- Every WhatsApp message we send (or decided not to send) goes through here: one place for consent,
-- weekly caps, quiet hours, retries and delivery receipts.
create table public.wa_outbox (
  id            bigint generated always as identity primary key,
  user_id       uuid references auth.users (id) on delete set null,
  phone         text not null check (phone ~ '^[6-9][0-9]{9}$'),
  kind          text not null default 'template' check (kind in ('template', 'text')),
  template      text check (template ~ '^[a-z0-9_]+$' and char_length(template) <= 512),
  lang          text not null default 'en' check (lang ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  params        text[] not null default '{}' check (coalesce(array_length(params, 1), 0) <= 10),
  button_param  text check (char_length(button_param) <= 200),
  header_image  text check (header_image ~ '^https://' and char_length(header_image) <= 500),
  body          text check (char_length(body) <= 4096),
  category      text not null check (category in ('utility', 'marketing', 'service')),
  purpose       text not null check (purpose in ('order', 'invoice', 'broadcast', 'back_in_stock', 'new_arrival', 'agent')),
  campaign_id   uuid references public.wa_campaigns (id) on delete set null,
  variant_id    uuid references public.variants (id) on delete set null,
  ref           text unique check (char_length(ref) <= 200),   -- de-duplication key
  send_after    timestamptz not null default now(),
  status        text not null default 'queued'
                check (status in ('queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'skipped', 'cancelled')),
  wa_message_id text unique,
  error         text check (char_length(error) <= 300),
  attempts      int not null default 0,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz,
  updated_at    timestamptz not null default now(),
  check ((kind = 'template' and template is not null) or (kind = 'text' and body is not null))
);
create index wa_outbox_due_idx on public.wa_outbox (send_after) where status = 'queued';
create index wa_outbox_user_idx on public.wa_outbox (user_id, created_at desc);
create index wa_outbox_campaign_idx on public.wa_outbox (campaign_id) where campaign_id is not null;

-- Messages customers send us (for staff, the agent, STOP/START, and the free 24-hour reply window).
create table public.wa_inbox (
  id            bigint generated always as identity primary key,
  wa_message_id text not null unique,
  phone         text not null,
  user_id       uuid references auth.users (id) on delete set null,
  type          text not null check (char_length(type) <= 20),
  body          text check (char_length(body) <= 4096),
  received_at   timestamptz not null default now()
);
create index wa_inbox_phone_idx on public.wa_inbox (phone, received_at desc);
create index wa_inbox_user_idx on public.wa_inbox (user_id, received_at desc);

-- Promotional messages counted against the weekly cap (queued ones count, so nothing gets double-booked).
-- Back-in-stock alerts were asked for by the customer, so they don't use up the cap.
create or replace function public._wa_marketing_recent(p_user uuid, p_days int) returns int
language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.wa_outbox
   where user_id = p_user and category = 'marketing' and purpose <> 'back_in_stock'
     and status not in ('cancelled', 'skipped', 'failed') and created_at > now() - make_interval(days => p_days);
$$;

-- Who a broadcast reaches. Consent, STOP and the weekly cap are applied to every audience.
create or replace function public._wa_audience(p jsonb)
returns table (user_id uuid, phone text, first_name text)
language plpgsql stable security definer set search_path = '' as $$
declare
  t      text := p ->> 'type';
  v_days int := least(greatest(coalesce((p ->> 'days')::int, 90), 1), 365);
  v_cats uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'category_ids', '[]')) x), '{}');
  v_prod uuid[] := coalesce((select array_agg(x::uuid) from jsonb_array_elements_text(coalesce(p -> 'product_ids', '[]')) x), '{}');
  v_cap  int := (public.wa_settings() ->> 'marketing_per_week')::int;
begin
  if t is null or t not in ('all', 'bought_category', 'interested_category', 'interested_product', 'inactive', 'viewed_not_bought') then
    raise exception 'Unknown audience';
  end if;
  return query
  select pr.id, public._verified_phone(pr.id), public._first_name(pr.id)
    from public.profiles pr
   where pr.marketing_opt_in and not pr.whatsapp_blocked
     and public._verified_phone(pr.id) is not null
     and public._wa_marketing_recent(pr.id, 7) < v_cap
     and case t
       when 'all' then true
       when 'bought_category' then exists (
         select 1 from public.order_items oi join public.orders o on o.id = oi.order_id join public.products p2 on p2.id = oi.product_id
          where o.user_id = pr.id and o.paid_at is not null and p2.category_id = any (v_cats))
       when 'interested_category' then exists (
         select 1 from public.order_items oi join public.orders o on o.id = oi.order_id join public.products p2 on p2.id = oi.product_id
          where o.user_id = pr.id and o.paid_at > now() - make_interval(days => v_days) and p2.category_id = any (v_cats))
         or (pr.personalise_opt_in and exists (
         select 1 from public.shopper_events e join public.products p2 on p2.id = e.product_id
          where e.user_id = pr.id and e.created_at > now() - make_interval(days => v_days) and p2.category_id = any (v_cats)))
       when 'interested_product' then exists (
         select 1 from public.product_interests i where i.user_id = pr.id and i.product_id = any (v_prod))
         or (pr.personalise_opt_in and exists (
         select 1 from public.shopper_events e
          where e.user_id = pr.id and e.created_at > now() - make_interval(days => v_days) and e.product_id = any (v_prod)))
       when 'inactive' then pr.created_at < now() - make_interval(days => v_days) and not exists (
         select 1 from public.orders o where o.user_id = pr.id and o.paid_at > now() - make_interval(days => v_days))
       when 'viewed_not_bought' then pr.personalise_opt_in and exists (
         select 1 from public.shopper_events e where e.user_id = pr.id and e.created_at > now() - make_interval(days => v_days))
         and not exists (select 1 from public.orders o where o.user_id = pr.id and o.paid_at > now() - make_interval(days => v_days))
     end
   order by pr.created_at
   limit 5000;
end $$;

create or replace function public.wa_audience_count(p jsonb) returns int
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return (select count(*)::int from public._wa_audience(p));
end $$;

-- Owner/manager: put a broadcast in the queue. {first_name} in a parameter becomes each customer's first name.
create or replace function public.wa_enqueue_campaign(p_campaign uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare c public.wa_campaigns%rowtype; n int;
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from public.wa_campaigns where id = p_campaign for update;
  if not found or c.status <> 'draft' then raise exception 'This broadcast was already sent or cancelled.'; end if;
  insert into public.wa_outbox (user_id, phone, template, lang, params, button_param, header_image, category, purpose, campaign_id, ref, send_after)
  select a.user_id, a.phone, c.template, c.lang,
         coalesce(array(select replace(x, '{first_name}', a.first_name) from unnest(c.params) with ordinality u(x, i) order by i), '{}'),
         c.button_param, c.header_image, 'marketing', 'broadcast', c.id, 'cmp:' || c.id || ':' || a.user_id,
         greatest(coalesce(c.scheduled_at, now()), now())
    from public._wa_audience(c.audience) a
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  update public.wa_campaigns set status = 'queued', queued_at = now(), queued_count = n where id = c.id;
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'whatsapp.broadcast', 'wa_campaign', c.id::text, jsonb_build_object('recipients', n, 'template', c.template));
  return n;
end $$;

create or replace function public.wa_cancel_campaign(p_campaign uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.wa_outbox set status = 'cancelled', error = 'Broadcast cancelled', updated_at = now()
   where campaign_id = p_campaign and status = 'queued';
  get diagnostics n = row_count;
  update public.wa_campaigns set status = 'cancelled' where id = p_campaign and status in ('draft', 'queued');
  return n;
end $$;

-- Owner/manager: tell interested customers about a new product (sent an hour later, so mistakes can be cancelled).
create or replace function public.wa_queue_new_arrival(p_product uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare p record; n int;
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select pr.id, pr.name, pr.slug, pr.category_id, c.name as cat into p
    from public.products pr join public.categories c on c.id = pr.category_id where pr.id = p_product and pr.active;
  if not found then raise exception 'Publish the product first.'; end if;
  insert into public.wa_outbox (user_id, phone, template, params, button_param, category, purpose, ref, send_after)
  select a.user_id, a.phone, 'new_arrival', array[a.first_name, p.name, p.cat], p.slug, 'marketing', 'new_arrival',
         'new:' || p.id || ':' || a.user_id, now() + interval '1 hour'
    from public._wa_audience(jsonb_build_object('type', 'interested_category', 'category_ids', jsonb_build_array(p.category_id), 'days', 90)) a
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'whatsapp.new_arrival', 'product', p.id::text, jsonb_build_object('recipients', n));
  return n;
end $$;

-- Customer: "WhatsApp me when this size is back".
create or replace function public.request_back_in_stock(p_variant uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v record;
begin
  if v_uid is null then return 'sign_in'; end if;
  if not public.hit_rate_limit('bis:' || v_uid, 20, 3600) then return 'slow_down'; end if;
  select va.id, va.product_id, va.stock into v from public.variants va join public.products p on p.id = va.product_id
   where va.id = p_variant and va.active and p.active;
  if not found then return 'unavailable'; end if;
  if v.stock > 0 then return 'in_stock'; end if;
  if public._verified_phone(v_uid) is null then return 'no_phone'; end if;
  if exists (select 1 from public.profiles where id = v_uid and whatsapp_blocked) then return 'blocked'; end if;
  insert into public.product_interests (user_id, product_id, variant_id) values (v_uid, v.product_id, v.id)
  on conflict (user_id, variant_id, kind) do update set notified_at = null, created_at = now();
  return 'ok';
end $$;

-- Stock goes from 0 to something: queue the alerts (sent 15 minutes later, after re-checking stock).
create or replace function public.on_variant_restock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.wa_outbox (user_id, phone, template, params, button_param, category, purpose, variant_id, ref, send_after)
  select i.user_id, public._verified_phone(i.user_id), 'back_in_stock',
         array[public._first_name(i.user_id), left(p.name || ' (size ' || new.size || ')', 200)], p.slug,
         'marketing', 'back_in_stock', new.id, 'bis:' || i.id || ':' || floor(extract(epoch from now()))::bigint,
         now() + interval '15 minutes'
    from public.product_interests i
    join public.products p on p.id = i.product_id and p.active
    join public.profiles pr on pr.id = i.user_id and not pr.whatsapp_blocked
   where i.variant_id = new.id and i.notified_at is null and new.active and public._verified_phone(i.user_id) is not null
  on conflict (ref) do nothing;
  update public.product_interests set notified_at = now() where variant_id = new.id and notified_at is null;
  return new;
end $$;

create trigger variants_restock after update of stock on public.variants
  for each row when (old.stock = 0 and new.stock > 0) execute function public.on_variant_restock();

-- Worker (server only): take the next batch to send. Re-checks consent and stock at send time and
-- holds promotional messages during quiet hours (India time).
create or replace function public.wa_claim(p_limit int default 50)
returns setof public.wa_outbox language plpgsql security definer set search_path = '' as $$
declare
  s  jsonb := public.wa_settings();
  h  int := extract(hour from (now() at time zone 'Asia/Kolkata'))::int;
  qs int := (s ->> 'quiet_start_hour')::int;
  qe int := (s ->> 'quiet_end_hour')::int;
  v_quiet boolean;
begin
  v_quiet := case when qs > qe then h >= qs or h < qe when qs < qe then h >= qs and h < qe else false end;

  -- A worker that crashed mid-send: retry, at most three times.
  update public.wa_outbox set status = case when attempts >= 3 then 'failed' else 'queued' end,
         error = case when attempts >= 3 then 'Gave up after 3 attempts' else error end, updated_at = now()
   where status = 'sending' and updated_at < now() - interval '10 minutes';

  update public.wa_outbox o set status = 'skipped', error = 'Customer sent STOP', updated_at = now()
   where o.status = 'queued' and o.send_after <= now()
     and exists (select 1 from public.profiles p where p.id = o.user_id and p.whatsapp_blocked);
  update public.wa_outbox o set status = 'skipped', error = 'No longer opted in to offers', updated_at = now()
   where o.status = 'queued' and o.send_after <= now() and o.category = 'marketing' and o.purpose <> 'back_in_stock'
     and not public.wa_can_market(o.user_id);
  with gone as (
    update public.wa_outbox o set status = 'skipped', error = 'Sold out again before sending', updated_at = now()
     where o.status = 'queued' and o.send_after <= now() and o.purpose = 'back_in_stock'
       and exists (select 1 from public.variants v where v.id = o.variant_id and v.stock = 0)
    returning o.user_id, o.variant_id)
  update public.product_interests i set notified_at = null from gone where i.user_id = gone.user_id and i.variant_id = gone.variant_id;

  return query
  with due as (
    select id from public.wa_outbox
     where status = 'queued' and send_after <= now() and (category <> 'marketing' or not v_quiet)
     order by send_after, id
     limit least(greatest(p_limit, 1), 200)
     for update skip locked)
  update public.wa_outbox o set status = 'sending', attempts = o.attempts + 1, updated_at = now()
    from due where o.id = due.id
  returning o.*;
end $$;

create or replace function public.wa_mark(p_id bigint, p_ok boolean, p_wa_id text, p_error text, p_retry boolean default false)
returns void language sql security definer set search_path = '' as $$
  update public.wa_outbox set
    status = case when p_ok then 'sent' when p_retry and attempts < 3 then 'queued' else 'failed' end,
    wa_message_id = coalesce(p_wa_id, wa_message_id),
    error = case when p_ok then null else left(p_error, 300) end,
    sent_at = case when p_ok then now() else sent_at end,
    send_after = case when not p_ok and p_retry then now() + make_interval(mins => 5 * attempts) else send_after end,
    updated_at = now()
  where id = p_id and status = 'sending';
$$;

-- Delivery receipts from Meta only ever move forward (sent → delivered → read), or to failed.
create or replace function public.wa_status(p_wa_id text, p_status text, p_error text default null)
returns void language sql security definer set search_path = '' as $$
  update public.wa_outbox set status = p_status, error = coalesce(left(p_error, 300), error), updated_at = now()
   where wa_message_id = p_wa_id and p_status in ('sent', 'delivered', 'read', 'failed')
     and (case p_status when 'failed' then 9 when 'read' then 3 when 'delivered' then 2 else 1 end)
       > (case status when 'read' then 3 when 'delivered' then 2 when 'sent' then 1 when 'sending' then 0 else 9 end);
$$;

-- An incoming WhatsApp message: store it, match it to a customer, and honour STOP / START.
create or replace function public.wa_inbound(p_wa_id text, p_from text, p_type text, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_phone text := right(regexp_replace(coalesce(p_from, ''), '\D', '', 'g'), 10);
  v_user  uuid;
  v_cmd   text := upper(btrim(coalesce(p_body, '')));
  v_res   text;
  v_inbox bigint;
begin
  if v_phone !~ '^[6-9][0-9]{9}$' or coalesce(p_wa_id, '') = '' then return jsonb_build_object('ignored', true); end if;
  select u.id into v_user from auth.users u
   where u.phone is not null and right(regexp_replace(u.phone, '\D', '', 'g'), 10) = v_phone order by u.id limit 1;
  insert into public.wa_inbox (wa_message_id, phone, user_id, type, body)
  values (left(p_wa_id, 200), v_phone, v_user, left(coalesce(p_type, 'text'), 20), left(p_body, 4096))
  on conflict (wa_message_id) do nothing
  returning id into v_inbox;
  if v_inbox is null then return jsonb_build_object('duplicate', true); end if;

  if v_user is not null and v_cmd in ('STOP', 'STOP ALL', 'UNSUBSCRIBE') then
    perform set_config('trendyy.consent_source', 'whatsapp', true);
    update public.profiles set whatsapp_blocked = true, marketing_opt_in = false, whatsapp_opt_in = false where id = v_user;
    update public.wa_outbox set status = 'cancelled', error = 'Customer sent STOP', updated_at = now() where user_id = v_user and status = 'queued';
    v_res := 'stop';
  elsif v_user is not null and v_cmd in ('START', 'SUBSCRIBE') then
    perform set_config('trendyy.consent_source', 'whatsapp', true);
    update public.profiles set whatsapp_blocked = false, marketing_opt_in = true, whatsapp_opt_in = true where id = v_user;
    v_res := 'start';
  end if;
  return jsonb_build_object('inbox_id', v_inbox, 'user_id', v_user, 'first_name', case when v_user is not null then public._first_name(v_user) end,
                            'command', v_res, 'phone_known', v_user is not null);
end $$;

-- ───────────────────────── GST invoices ─────────────────────────
-- Invoice numbers are consecutive per financial year (April–March), issued when payment lands:
-- TA/26-27/000001. At most 16 characters, as GST rules require.
create table public.invoice_counters (
  fy      text primary key check (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_no int not null default 0
);
create table public.invoices (
  order_id  uuid primary key references public.orders (id) on delete restrict,
  number    text not null unique check (char_length(number) <= 16),
  fy        text not null,
  seq       int not null,
  issued_at timestamptz not null default now(),
  unique (fy, seq)
);

create or replace function public.issue_invoice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_d   date := (new.paid_at at time zone 'Asia/Kolkata')::date;
  v_fy  text;
  v_seq int;
begin
  v_fy := case when extract(month from v_d) >= 4
               then to_char(v_d, 'YY') || '-' || to_char(v_d + interval '1 year', 'YY')
               else to_char(v_d - interval '1 year', 'YY') || '-' || to_char(v_d, 'YY') end;
  if exists (select 1 from public.invoices where order_id = new.id) then return new; end if;
  insert into public.invoice_counters (fy, last_no) values (v_fy, 1)
  on conflict (fy) do update set last_no = public.invoice_counters.last_no + 1
  returning last_no into v_seq;
  insert into public.invoices (order_id, number, fy, seq, issued_at)
  values (new.id, 'TA/' || v_fy || '/' || lpad(v_seq::text, 6, '0'), v_fy, v_seq, new.paid_at);
  return new;
end $$;

create trigger orders_issue_invoice after update of paid_at on public.orders
  for each row when (old.paid_at is null and new.paid_at is not null) execute function public.issue_invoice();

-- ───────────────────────── Agent data (server only, never the browser) ─────────────────────────
alter table public.coupons add column source text not null default 'staff' check (source in ('staff', 'agent'));

create or replace function public._agent_product(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', p.id, 'name', p.name, 'slug', p.slug, 'category', c.name, 'badge', p.auto_badge,
    'image_path', (select pi.path from public.product_images pi where pi.product_id = p.id order by pi.sort limit 1),
    'price_paise', (select min(v.price_paise) from public.variants v where v.product_id = p.id and v.active),
    'mrp_paise', (select max(v.mrp_paise) from public.variants v where v.product_id = p.id and v.active),
    'in_stock', exists (select 1 from public.variants v where v.product_id = p.id and v.active and v.stock > 0),
    'sizes_in_stock', coalesce((select jsonb_agg(distinct v.size) from public.variants v where v.product_id = p.id and v.active and v.stock > 0), '[]'))
    from public.products p join public.categories c on c.id = p.category_id
   where p.id = p_id and p.active;
$$;

create or replace function public._agent_context(p_user uuid, p_hours int) returns jsonb
language sql stable security definer set search_path = '' as $$
  with ev as (
    select kind, product_id, query, created_at from public.shopper_events
     where user_id = p_user and created_at > now() - make_interval(hours => p_hours)
  ), prod as (
    select product_id,
           sum(case kind when 'begin_checkout' then 5 when 'add_to_cart' then 3 else 1 end) as score,
           count(*) filter (where kind = 'view_product') as views,
           bool_or(kind in ('add_to_cart', 'begin_checkout')) as carted,
           max(created_at) as last_at
      from ev where product_id is not null group by product_id
     order by score desc, last_at desc limit 5
  )
  select jsonb_build_object(
    'user_id', p_user,
    'first_name', public._first_name(p_user),
    'stage', case when exists (select 1 from ev where kind = 'begin_checkout') then 'checkout'
                  when exists (select 1 from ev where kind = 'add_to_cart') then 'cart' else 'browsing' end,
    'last_seen', (select max(created_at) from ev),
    'searches', coalesce((select jsonb_agg(distinct query) from ev where kind = 'search' and query is not null), '[]'),
    'paid_orders', (select count(*) from public.orders o where o.user_id = p_user and o.paid_at is not null),
    'last_order_at', (select max(paid_at) from public.orders o where o.user_id = p_user),
    'products', coalesce((select jsonb_agg(public._agent_product(prod.product_id)
                   || jsonb_build_object('views', prod.views, 'carted', prod.carted, 'last_seen', prod.last_at) order by prod.score desc, prod.last_at desc)
                   from prod where public._agent_product(prod.product_id) is not null), '[]'),
    'can_message', public.wa_can_market(p_user),
    'can_reply_free', exists (select 1 from public.wa_inbox i where i.user_id = p_user and i.received_at > now() - interval '24 hours'));
$$;

-- Shoppers who browsed or carted with consent, did not buy afterwards, and have not been messaged recently.
create or replace function public.agent_leads(p_hours int default 48, p_limit int default 50) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s     jsonb := public.wa_settings();
  v_h   int := least(greatest(coalesce(p_hours, 48), 1), 720);
begin
  return (
    select coalesce(jsonb_agg(public._agent_context(y.user_id, v_h) order by y.last_seen desc), '[]')
      from (
        select x.user_id, x.last_seen
          from (select e.user_id, max(e.created_at) as last_seen, min(e.created_at) as first_seen
                  from public.shopper_events e
                 where e.user_id is not null and e.kind in ('view_product', 'add_to_cart', 'begin_checkout')
                   and e.created_at > now() - make_interval(hours => v_h)
                 group by e.user_id) x
          join public.profiles pr on pr.id = x.user_id
         where pr.personalise_opt_in and public.wa_can_market(x.user_id)
           and not exists (select 1 from public.orders o where o.user_id = x.user_id and o.paid_at >= x.first_seen)
           and not exists (select 1 from public.wa_outbox w
                            where w.user_id = x.user_id and w.purpose in ('agent', 'broadcast', 'new_arrival')
                              and w.status not in ('cancelled', 'skipped', 'failed')
                              and w.created_at > now() - make_interval(days => (s ->> 'agent_cooldown_days')::int))
           and public._wa_marketing_recent(x.user_id, 7) < (s ->> 'marketing_per_week')::int
         order by x.last_seen desc
         limit least(greatest(coalesce(p_limit, 50), 1), 200)) y);
end $$;

create or replace function public.agent_customer(p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.profiles where id = p_user and personalise_opt_in)
              then public._agent_context(p_user, 720) end;
$$;

-- The agent asks; the database decides. Returns {id,status} or {error}.
create or replace function public.agent_enqueue(p_user uuid, p_template text, p_lang text, p_params text[], p_button text, p_header text, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.wa_settings(); v_id bigint; v_status text;
begin
  if not coalesce((s ->> 'agent_enabled')::boolean, false) then return jsonb_build_object('error', 'agent_disabled'); end if;
  if not (p_template = any (array(select jsonb_array_elements_text(s -> 'agent_templates')))) then
    return jsonb_build_object('error', 'template_not_allowed');
  end if;
  if not exists (select 1 from public.profiles where id = p_user and personalise_opt_in) or not public.wa_can_market(p_user) then
    return jsonb_build_object('error', 'no_consent');
  end if;
  select id, status into v_id, v_status from public.wa_outbox where ref = 'agent:' || p_key;
  if found then return jsonb_build_object('id', v_id, 'status', v_status, 'duplicate', true); end if;
  if public._wa_marketing_recent(p_user, 7) >= (s ->> 'marketing_per_week')::int then
    return jsonb_build_object('error', 'weekly_cap_reached');
  end if;
  insert into public.wa_outbox (user_id, phone, template, lang, params, button_param, header_image, category, purpose, ref)
  values (p_user, public._verified_phone(p_user), p_template, coalesce(p_lang, 'en'), coalesce(p_params, '{}'),
          p_button, p_header, 'marketing', 'agent', 'agent:' || p_key)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'queued');
end $$;

-- Free-text reply, allowed only inside WhatsApp's 24-hour window after the customer wrote to us.
create or replace function public.agent_reply(p_user uuid, p_text text, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.wa_settings(); v_phone text; v_id bigint; v_status text;
begin
  if not coalesce((s ->> 'agent_enabled')::boolean, false) then return jsonb_build_object('error', 'agent_disabled'); end if;
  if exists (select 1 from public.profiles where id = p_user and whatsapp_blocked) then return jsonb_build_object('error', 'customer_sent_stop'); end if;
  select phone into v_phone from public.wa_inbox where user_id = p_user and received_at > now() - interval '24 hours'
   order by received_at desc limit 1;
  if v_phone is null then return jsonb_build_object('error', 'outside_24h_window'); end if;
  select id, status into v_id, v_status from public.wa_outbox where ref = 'reply:' || p_key;
  if found then return jsonb_build_object('id', v_id, 'status', v_status, 'duplicate', true); end if;
  insert into public.wa_outbox (user_id, phone, kind, body, category, purpose, ref)
  values (p_user, v_phone, 'text', left(p_text, 4096), 'service', 'agent', 'reply:' || p_key)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'queued');
end $$;

-- Reply to a specific incoming message (works for people without an account too). The agent passes the
-- inbox id it was given in the webhook; the phone number never leaves the database.
create or replace function public.agent_reply_to(p_inbox bigint, p_text text, p_key text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.wa_settings(); m public.wa_inbox%rowtype; v_id bigint; v_status text;
begin
  if not coalesce((s ->> 'agent_enabled')::boolean, false) then return jsonb_build_object('error', 'agent_disabled'); end if;
  select * into m from public.wa_inbox where id = p_inbox;
  if not found then return jsonb_build_object('error', 'unknown_message'); end if;
  -- The window is counted from the customer's latest message, not just this one.
  if not exists (select 1 from public.wa_inbox where phone = m.phone and received_at > now() - interval '24 hours') then
    return jsonb_build_object('error', 'outside_24h_window');
  end if;
  if m.user_id is not null and exists (select 1 from public.profiles where id = m.user_id and whatsapp_blocked) then
    return jsonb_build_object('error', 'customer_sent_stop');
  end if;
  if upper(btrim(coalesce((select body from public.wa_inbox where phone = m.phone order by received_at desc limit 1), ''))) in ('STOP', 'STOP ALL', 'UNSUBSCRIBE') then
    return jsonb_build_object('error', 'customer_sent_stop');
  end if;
  select id, status into v_id, v_status from public.wa_outbox where ref = 'reply:' || p_key;
  if found then return jsonb_build_object('id', v_id, 'status', v_status, 'duplicate', true); end if;
  insert into public.wa_outbox (user_id, phone, kind, body, category, purpose, ref)
  values (m.user_id, m.phone, 'text', left(p_text, 4096), 'service', 'agent', 'reply:' || p_key)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', 'queued');
end $$;

-- A one-time personal coupon, locked to the customer's verified phone. One live agent coupon per person.
create or replace function public.agent_coupon(p_user uuid, p_pct int, p_hours int)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s jsonb := public.wa_settings(); v_phone text := public._verified_phone(p_user); v_code text; c record;
begin
  if not coalesce((s ->> 'agent_enabled')::boolean, false) then return jsonb_build_object('error', 'agent_disabled'); end if;
  if p_pct is null or p_pct < 1 or p_pct > (s ->> 'agent_max_coupon_pct')::int then return jsonb_build_object('error', 'percent_too_high'); end if;
  if not exists (select 1 from public.profiles where id = p_user and personalise_opt_in) or not public.wa_can_market(p_user) then
    return jsonb_build_object('error', 'no_consent');
  end if;
  select code, value, ends_at into c from public.coupons
   where source = 'agent' and allowed_phones = array[v_phone] and active and ends_at > now() and used_count = 0
   order by ends_at desc limit 1;
  if found then return jsonb_build_object('code', c.code, 'percent', c.value, 'ends_at', c.ends_at, 'existing', true); end if;
  v_code := 'TA' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  insert into public.coupons (code, description, kind, value, max_discount_paise, usage_limit, per_customer_limit,
                              allowed_phones, starts_at, ends_at, source)
  values (v_code, 'Personal offer', 'percent', p_pct, (s ->> 'agent_max_coupon_paise')::int, 1, 1, array[v_phone], now(),
          now() + make_interval(hours => least(greatest(coalesce(p_hours, 48), 1), (s ->> 'agent_coupon_hours')::int)), 'agent')
  returning code, value, ends_at into c;
  return jsonb_build_object('code', c.code, 'percent', c.value, 'ends_at', c.ends_at, 'existing', false);
end $$;

-- ───────────────────────── Housekeeping (replaces the earlier version) ─────────────────────────
create or replace function public.housekeeping()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n_hooks int; n_audit int; n_limits int; n_events int; n_inbox int; n_outbox int;
begin
  delete from public.webhook_events where received_at < now() - interval '90 days';
  get diagnostics n_hooks = row_count;
  delete from public.audit_log where created_at < now() - interval '2 years';
  get diagnostics n_audit = row_count;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  get diagnostics n_limits = row_count;
  -- Browsing history is only useful for a few weeks; keeping less is safer.
  delete from public.shopper_events where created_at < now() - interval '90 days';
  get diagnostics n_events = row_count;
  delete from public.wa_inbox where received_at < now() - interval '180 days';
  get diagnostics n_inbox = row_count;
  -- Outbox rows are proof of what was sent; keep a year. Consent records are never deleted.
  delete from public.wa_outbox where created_at < now() - interval '1 year';
  get diagnostics n_outbox = row_count;
  return jsonb_build_object('webhook_events', n_hooks, 'audit_log', n_audit, 'rate_limits', n_limits,
                            'shopper_events', n_events, 'wa_inbox', n_inbox, 'wa_outbox', n_outbox);
end $$;
revoke execute on function public.housekeeping() from public, anon, authenticated;

-- ───────────────────────── Row-level security ─────────────────────────
alter table public.consent_events    enable row level security;
alter table public.shopper_events    enable row level security;
alter table public.product_interests enable row level security;
alter table public.wa_campaigns      enable row level security;
alter table public.wa_outbox         enable row level security;
alter table public.wa_inbox          enable row level security;
alter table public.invoice_counters  enable row level security;
alter table public.invoices          enable row level security;

create policy consent_events_read on public.consent_events for select using (user_id = auth.uid() or public.has_staff_role('owner'));
create policy shopper_events_read on public.shopper_events for select using (public.has_staff_role('owner', 'manager'));
create policy product_interests_own on public.product_interests for select using (user_id = auth.uid() or public.has_staff_role('owner', 'manager'));
create policy product_interests_delete_own on public.product_interests for delete using (user_id = auth.uid());
create policy wa_campaigns_rw on public.wa_campaigns for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));
create policy wa_outbox_read on public.wa_outbox for select using (public.has_staff_role('owner', 'manager'));
create policy wa_inbox_read on public.wa_inbox for select using (public.has_staff_role('owner', 'manager'));
create policy invoices_read on public.invoices for select using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid())
  or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
-- invoice_counters: no policies, only the trigger touches it.

-- ───────────────────────── Permissions ─────────────────────────
-- Lock every new function first (PostgreSQL grants EXECUTE to PUBLIC by default), then open only what the
-- browser and staff need. Everything else is callable only by the server's service role.
revoke execute on function public.log_consent_change() from public, anon, authenticated;
revoke execute on function public.track_event(text, uuid, uuid, text, uuid, boolean) from public, anon, authenticated;
revoke execute on function public.claim_visitor_events(uuid) from public, anon, authenticated;
revoke execute on function public.wa_settings() from public, anon, authenticated;
revoke execute on function public._verified_phone(uuid) from public, anon, authenticated;
revoke execute on function public._first_name(uuid) from public, anon, authenticated;
revoke execute on function public.wa_can_market(uuid) from public, anon, authenticated;
revoke execute on function public._wa_marketing_recent(uuid, int) from public, anon, authenticated;
revoke execute on function public._wa_audience(jsonb) from public, anon, authenticated;
revoke execute on function public.wa_audience_count(jsonb) from public, anon, authenticated;
revoke execute on function public.wa_enqueue_campaign(uuid) from public, anon, authenticated;
revoke execute on function public.wa_cancel_campaign(uuid) from public, anon, authenticated;
revoke execute on function public.wa_queue_new_arrival(uuid) from public, anon, authenticated;
revoke execute on function public.request_back_in_stock(uuid) from public, anon, authenticated;
revoke execute on function public.on_variant_restock() from public, anon, authenticated;
revoke execute on function public.wa_claim(int) from public, anon, authenticated;
revoke execute on function public.wa_mark(bigint, boolean, text, text, boolean) from public, anon, authenticated;
revoke execute on function public.wa_status(text, text, text) from public, anon, authenticated;
revoke execute on function public.wa_inbound(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.issue_invoice() from public, anon, authenticated;
revoke execute on function public._agent_product(uuid) from public, anon, authenticated;
revoke execute on function public._agent_context(uuid, int) from public, anon, authenticated;
revoke execute on function public.agent_leads(int, int) from public, anon, authenticated;
revoke execute on function public.agent_customer(uuid) from public, anon, authenticated;
revoke execute on function public.agent_enqueue(uuid, text, text, text[], text, text, text) from public, anon, authenticated;
revoke execute on function public.agent_reply(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.agent_coupon(uuid, int, int) from public, anon, authenticated;
revoke execute on function public.agent_reply_to(bigint, text, text) from public, anon, authenticated;

grant execute on function public.track_event(text, uuid, uuid, text, uuid, boolean) to anon, authenticated;
grant execute on function public.claim_visitor_events(uuid) to authenticated;
grant execute on function public.request_back_in_stock(uuid) to authenticated;
grant execute on function public.wa_audience_count(jsonb) to authenticated;
grant execute on function public.wa_enqueue_campaign(uuid) to authenticated;
grant execute on function public.wa_cancel_campaign(uuid) to authenticated;
grant execute on function public.wa_queue_new_arrival(uuid) to authenticated;
-- Trigger functions run for whoever causes the trigger.
grant execute on function public.log_consent_change() to authenticated;
grant execute on function public.on_variant_restock() to authenticated;
grant execute on function public.issue_invoice() to authenticated;
-- wa_claim, wa_mark, wa_status, wa_inbound and agent_* stay server-only (service role).
