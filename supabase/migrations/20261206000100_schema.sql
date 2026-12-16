-- Trendyy Attire: core schema
-- Money is always stored as integer paise (₹1 = 100 paise). Never floats.
-- Every table has row-level security switched on in the RLS migration.

-- ───────────────────────── Types ─────────────────────────
create type public.staff_role as enum ('owner', 'manager', 'packer', 'accountant');

create type public.order_status as enum (
  'pending_payment',   -- created, waiting for payment (Cashfree)
  'paid',              -- payment captured, ready to pack
  'packed',
  'dispatched',        -- AWB assigned / picked up
  'out_for_delivery',
  'delivered',
  'cancelled',
  'expired',           -- never paid; stock and coupon released
  'return_requested',
  'returned',          -- goods back (customer return or RTO)
  'refunded'
);

create type public.pay_method as enum ('upi', 'card');
create type public.coupon_kind as enum ('percent', 'fixed', 'free_shipping');
create type public.review_status as enum ('pending', 'published', 'rejected');

-- ───────────────────────── People ─────────────────────────
create table public.profiles (
  id               uuid primary key references auth.users (id) on delete cascade,
  full_name        text check (char_length(full_name) <= 80),
  phone            text check (phone ~ '^\+?[0-9]{10,15}$'),
  email            text check (char_length(email) <= 254),
  whatsapp_opt_in  boolean not null default false,
  marketing_opt_in boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.staff (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  role       public.staff_role not null,
  active     boolean not null default true,
  added_by   uuid references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.addresses (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name       text not null check (char_length(name) between 2 and 80),
  phone      text not null check (phone ~ '^[6-9][0-9]{9}$'),
  line1      text not null check (char_length(line1) between 3 and 120),
  line2      text check (char_length(line2) <= 120),
  city       text not null check (char_length(city) between 2 and 60),
  state      text not null check (char_length(state) between 2 and 60),
  pincode    text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create index addresses_user_idx on public.addresses (user_id);

-- ───────────────────────── Catalogue ─────────────────────────
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  slug       text not null unique check (slug ~ '^[a-z0-9-]{1,40}$'),
  name       text not null check (char_length(name) between 1 and 40),
  grp        text not null default 'top' check (grp in ('top', 'bottom')),
  image_path text check (char_length(image_path) <= 300),
  sort       int not null default 0,
  active     boolean not null default true
);

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]{2,80}$'),
  name        text not null check (char_length(name) between 2 and 120),
  description text not null default '' check (char_length(description) <= 4000),
  category_id uuid not null references public.categories (id) on delete restrict,
  tag         text check (tag in ('new', 'best', 'soon')),
  gst_rate    numeric(4, 2) not null default 5 check (gst_rate in (0, 5, 12, 18)),
  hsn_code    text check (hsn_code ~ '^[0-9]{4,8}$'),
  sort        int not null default 0,
  active      boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index products_category_idx on public.products (category_id) where active;

create table public.product_images (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products (id) on delete cascade,
  path       text not null check (char_length(path) <= 300),
  alt        text not null default '' check (char_length(alt) <= 160),
  sort       int not null default 0
);
create index product_images_product_idx on public.product_images (product_id, sort);

create table public.variants (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products (id) on delete cascade,
  sku         text not null unique check (sku ~ '^[A-Z0-9-]{3,40}$'),
  size        text not null check (size ~ '^[A-Za-z0-9]{1,5}$'),
  color_name  text not null check (char_length(color_name) between 1 and 20),
  color_hex   text not null default '#888888' check (color_hex ~ '^#[0-9a-fA-F]{6}$'),
  price_paise int  not null check (price_paise between 100 and 10000000),
  mrp_paise   int  not null check (mrp_paise >= price_paise),
  stock       int  not null default 0 check (stock >= 0),
  weight_g    int  not null default 400 check (weight_g between 10 and 30000),
  sort        int  not null default 0,
  active      boolean not null default true,
  unique (product_id, size, color_name)
);
create index variants_product_idx on public.variants (product_id);

-- Cost price is kept apart so the public can never read it (RLS is per row, not per column).
create table public.variant_costs (
  variant_id uuid primary key references public.variants (id) on delete cascade,
  cost_paise int not null check (cost_paise >= 0),
  updated_at timestamptz not null default now()
);

-- Store-wide settings that the storefront reads (no secrets here, ever).
create table public.settings (
  key        text primary key check (key ~ '^[a-z_]{2,40}$'),
  value      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id)
);

-- ───────────────────────── Discounts ─────────────────────────
create table public.coupons (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique check (code ~ '^[A-Z0-9]{3,20}$'),
  description        text not null default '' check (char_length(description) <= 200),
  kind               public.coupon_kind not null,
  value              int not null default 0 check (value >= 0),
  max_discount_paise int check (max_discount_paise > 0),
  min_order_paise    int not null default 0 check (min_order_paise >= 0),
  min_items          int not null default 1 check (min_items between 1 and 50),
  starts_at          timestamptz not null default now(),
  ends_at            timestamptz,
  usage_limit        int check (usage_limit > 0),          -- total uses across everyone; null = unlimited
  per_customer_limit int not null default 1 check (per_customer_limit between 1 and 100),
  first_order_only   boolean not null default false,
  payment_method     public.pay_method,                     -- null = any method
  category_ids       uuid[] not null default '{}',          -- empty = every category
  product_ids        uuid[] not null default '{}',          -- empty = every product
  allowed_phones     text[] not null default '{}',          -- empty = every customer; else 10-digit mobiles
  combine_with_upi   boolean not null default true,         -- does the 5% UPI offer stack on top?
  active             boolean not null default true,
  used_count         int not null default 0 check (used_count >= 0),
  created_by         uuid references auth.users (id),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at),
  check (kind <> 'percent' or value between 1 and 90),
  check (kind <> 'fixed' or value >= 100),
  check (usage_limit is null or used_count <= usage_limit)
);

-- ───────────────────────── Orders ─────────────────────────
create sequence public.order_number_seq start 10001;

create table public.orders (
  id                    uuid primary key default gen_random_uuid(),
  number                bigint not null unique default nextval('public.order_number_seq'),
  user_id               uuid not null references auth.users (id),
  status                public.order_status not null default 'pending_payment',
  payment_method        public.pay_method not null,
  contact_name          text not null,
  contact_phone         text not null,
  contact_email         text,
  ship_to               jsonb not null,
  items_mrp_paise       int not null,
  items_subtotal_paise  int not null,
  coupon_id             uuid references public.coupons (id),
  coupon_code           text,
  coupon_discount_paise int not null default 0,
  upi_discount_paise    int not null default 0,
  shipping_fee_paise    int not null default 0,
  total_paise           int not null check (total_paise >= 100),
  cost_paise            int not null default 0,   -- cost of goods at the time of sale
  gst_paise             int not null default 0,   -- GST included in the item prices
  shipping_cost_paise   int,                      -- what the courier charged us
  gateway_fee_paise     int,                      -- payment gateway fee incl. GST (estimated at payment time, editable)
  refunded_paise        int not null default 0,
  gateway_order_id     text unique,
  gateway_payment_id   text unique,
  paid_method_detail    text,
  needs_attention       text,
  paid_at               timestamptz,
  packed_at             timestamptz,
  dispatched_at         timestamptz,
  delivered_at          timestamptz,
  cancelled_at          timestamptz,
  refunded_at           timestamptz,
  shiprocket_order_id   text,
  shiprocket_shipment_id text,
  courier               text,
  awb                   text,
  tracking_url          text check (tracking_url is null or tracking_url ~ '^https://'),
  weight_g              int not null default 0,
  staff_note            text check (char_length(staff_note) <= 1000),
  expires_at            timestamptz not null default now() + interval '30 minutes',
  version               int not null default 1,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create index orders_user_idx on public.orders (user_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at);
create index orders_paid_at_idx on public.orders (paid_at) where paid_at is not null;
create index orders_pending_idx on public.orders (expires_at) where status = 'pending_payment';

create table public.order_items (
  id                uuid primary key default gen_random_uuid(),
  order_id          uuid not null references public.orders (id) on delete cascade,
  variant_id        uuid references public.variants (id) on delete set null,
  product_id        uuid references public.products (id) on delete set null,
  product_name      text not null,
  sku               text not null,
  size              text not null,
  color_name        text not null,
  image_path        text,
  qty               int not null check (qty between 1 and 10),
  unit_mrp_paise    int not null,
  unit_price_paise  int not null,
  unit_cost_paise   int not null default 0,
  gst_rate          numeric(4, 2) not null default 5,
  coupon_share_paise int not null default 0,
  upi_share_paise   int not null default 0,
  line_total_paise  int not null
);
create index order_items_order_idx on public.order_items (order_id);

create table public.order_events (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders (id) on delete cascade,
  kind        text not null,                     -- status | payment | shipment | note | flag
  from_status public.order_status,
  to_status   public.order_status,
  actor       uuid references auth.users (id),
  actor_label text not null default 'system',    -- customer | staff | cashfree | shiprocket | system
  note        text,
  data        jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index order_events_order_idx on public.order_events (order_id, id);

create table public.order_transitions (
  from_status public.order_status not null,
  to_status   public.order_status not null,
  roles       public.staff_role[] not null,
  label       text not null,
  primary key (from_status, to_status)
);

create table public.coupon_redemptions (
  id             uuid primary key default gen_random_uuid(),
  coupon_id      uuid not null references public.coupons (id),
  order_id       uuid not null unique references public.orders (id) on delete cascade,
  user_id        uuid not null references auth.users (id),
  discount_paise int not null,
  status         text not null default 'reserved' check (status in ('reserved', 'confirmed', 'released')),
  created_at     timestamptz not null default now()
);
create index coupon_redemptions_user_idx on public.coupon_redemptions (coupon_id, user_id) where status <> 'released';

create table public.payments (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.orders (id),
  provider            text not null default 'cashfree',
  provider_payment_id text not null unique,
  status              text not null,
  method              text,
  amount_paise        int not null,
  fee_paise           int,
  tax_paise           int,
  raw                 jsonb not null default '{}',
  created_at          timestamptz not null default now()
);

create table public.webhook_events (
  provider    text not null,
  event_id    text not null,
  received_at timestamptz not null default now(),
  primary key (provider, event_id)
);

-- ───────────────────────── Reviews ─────────────────────────
create table public.reviews (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references public.products (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  order_item_id  uuid not null unique references public.order_items (id) on delete cascade,
  rating         smallint not null check (rating between 1 and 5),
  title          text not null check (char_length(title) between 2 and 80),
  body           text not null check (char_length(body) between 10 and 2000),
  fit            text check (fit in ('small', 'true', 'large')),
  size           text,
  photos         text[] not null default '{}' check (coalesce(array_length(photos, 1), 0) <= 4),
  display_name   text not null default 'Verified buyer',
  status         public.review_status not null default 'pending',
  helpful_count  int not null default 0,
  moderated_by   uuid references auth.users (id),
  moderated_at   timestamptz,
  created_at     timestamptz not null default now()
);
create index reviews_product_idx on public.reviews (product_id, created_at desc) where status = 'published';

create table public.review_votes (
  review_id  uuid not null references public.reviews (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (review_id, user_id)
);

-- ───────────────────────── Security plumbing ─────────────────────────
create table public.audit_log (
  id         bigint generated always as identity primary key,
  actor      uuid references auth.users (id),
  action     text not null,
  entity     text not null,
  entity_id  text,
  data       jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on public.audit_log (created_at desc);

create table public.rate_limits (
  bucket       text not null,
  window_start timestamptz not null,
  hits         int not null default 0,
  primary key (bucket, window_start)
);

-- ───────────────────────── Housekeeping triggers ─────────────────────────
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles for each row execute function public.touch_updated_at();
create trigger products_touch before update on public.products for each row execute function public.touch_updated_at();
create trigger coupons_touch  before update on public.coupons  for each row execute function public.touch_updated_at();
create trigger orders_touch   before update on public.orders   for each row execute function public.touch_updated_at();

-- New sign-up → profile row. Supabase stores phones as 91XXXXXXXXXX.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, phone, email, full_name)
  values (
    new.id,
    case when new.phone ~ '^\+?[0-9]{10,15}$' then '+' || ltrim(new.phone, '+') end,
    new.email,
    left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 80)
  )
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Never leave the store without an active owner.
create or replace function public.keep_one_owner() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (tg_op = 'DELETE' and old.role = 'owner' and old.active)
     or (tg_op = 'UPDATE' and old.role = 'owner' and old.active and (new.role <> 'owner' or not new.active)) then
    if not exists (select 1 from public.staff where role = 'owner' and active and user_id <> old.user_id) then
      raise exception 'The store must keep at least one active owner';
    end if;
  end if;
  return coalesce(new, old);
end $$;

create trigger staff_keep_owner before update or delete on public.staff
  for each row execute function public.keep_one_owner();

-- Only one default address per customer.
create or replace function public.single_default_address() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_default then
    update public.addresses set is_default = false
     where user_id = new.user_id and id <> new.id and is_default;
  end if;
  return new;
end $$;

create trigger addresses_single_default after insert or update of is_default on public.addresses
  for each row when (new.is_default) execute function public.single_default_address();

-- Order lifecycle rules (who may move an order from which status to which).
insert into public.order_transitions (from_status, to_status, roles, label) values
  ('paid',             'packed',           '{owner,manager,packer}', 'Mark packed'),
  ('packed',           'paid',             '{owner,manager}',        'Undo packed'),
  ('packed',           'dispatched',       '{owner,manager,packer}', 'Mark dispatched'),
  ('dispatched',       'out_for_delivery', '{owner,manager}',        'Out for delivery'),
  ('dispatched',       'delivered',        '{owner,manager}',        'Mark delivered'),
  ('out_for_delivery', 'delivered',        '{owner,manager}',        'Mark delivered'),
  ('dispatched',       'returned',         '{owner,manager}',        'Returned to us (RTO)'),
  ('out_for_delivery', 'returned',         '{owner,manager}',        'Returned to us (RTO)'),
  ('paid',             'cancelled',        '{owner,manager}',        'Cancel order'),
  ('packed',           'cancelled',        '{owner,manager}',        'Cancel order'),
  ('delivered',        'return_requested', '{owner,manager}',        'Return requested'),
  ('return_requested', 'returned',         '{owner,manager}',        'Return received'),
  ('return_requested', 'delivered',        '{owner,manager}',        'Reject return'),
  ('returned',         'refunded',         '{owner,manager}',        'Mark refunded'),
  ('cancelled',        'refunded',         '{owner,manager}',        'Mark refunded');
