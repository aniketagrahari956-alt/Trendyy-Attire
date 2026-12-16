-- Trendyy Attire: server-side business logic.
-- Prices, discounts, stock and order status are decided HERE, never in the browser.
-- Every function pins search_path to '' and names schemas explicitly (prevents search_path hijacking).

-- ───────────────────────── Role helpers ─────────────────────────
-- Staff powers need a signed-in staff member who has passed two-step login (aal2).
create or replace function public.has_staff_role(variadic roles public.staff_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.staff s
     where s.user_id = auth.uid() and s.active and s.role = any (roles)
  ) and coalesce(auth.jwt() ->> 'aal', '') = 'aal2';
$$;

create or replace function public.my_staff_role()
returns public.staff_role language sql stable security definer set search_path = '' as $$
  select s.role from public.staff s where s.user_id = auth.uid() and s.active;
$$;

create or replace function public.setting_int(p_key text, p_field text, p_default int)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce((select (value ->> p_field)::int from public.settings where key = p_key), p_default);
$$;

-- ───────────────────────── Rate limiting ─────────────────────────
-- Returns true when the call is allowed. Fixed windows; old rows are cleaned by the cron job.
create or replace function public.hit_rate_limit(p_bucket text, p_max int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n int;
begin
  insert into public.rate_limits (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into n;
  return n <= p_max;
end $$;

-- ───────────────────────── Pricing (single source of truth) ─────────────────────────
-- p_items: [{"variant_id": "...", "qty": 2}, ...]
-- Returns lines, coupon result, UPI discount, shipping and total. Never trusts prices sent by the browser.
create or replace function public.price_cart(
  p_items  jsonb,
  p_coupon text,
  p_method public.pay_method,
  p_user   uuid,
  p_lock   boolean default false
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_items       jsonb;
  v_line        record;
  v_lines       jsonb := '[]'::jsonb;
  v_errors      jsonb := '[]'::jsonb;
  v_subtotal    int := 0;
  v_mrp         int := 0;
  v_qty         int := 0;
  v_cost        int := 0;
  v_weight      int := 0;
  c             public.coupons%rowtype;
  v_code        text := upper(btrim(coalesce(p_coupon, '')));
  v_coupon_err  text;
  v_eligible    int := 0;
  v_coupon_disc int := 0;
  v_free_ship   boolean := false;
  v_upi_pct     int := public.setting_int('store', 'upi_discount_pct', 5);
  v_upi_disc    int := 0;
  v_ship_fee    int := public.setting_int('store', 'shipping_fee_paise', 7900);
  v_free_min    int := public.setting_int('store', 'free_shipping_min_paise', 99900);
  v_shipping    int := 0;
  v_phone       text;
  v_used        int;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    return jsonb_build_object('errors', jsonb_build_array('Your bag is empty.'));
  end if;
  if jsonb_array_length(p_items) > 20 then
    return jsonb_build_object('errors', jsonb_build_array('Too many items in one order (20 lines max).'));
  end if;

  -- Merge duplicate variants and validate quantities.
  select coalesce(jsonb_agg(jsonb_build_object('variant_id', vid, 'qty', q) order by vid), '[]'::jsonb)
    into v_items
    from (
      select (e ->> 'variant_id')::uuid as vid, sum(least(greatest((e ->> 'qty')::int, 0), 10)) as q
        from jsonb_array_elements(p_items) e
       where (e ->> 'variant_id') ~ '^[0-9a-f-]{36}$' and (e ->> 'qty') ~ '^[0-9]{1,2}$'
       group by 1
    ) s where q > 0;

  if jsonb_array_length(v_items) = 0 then
    return jsonb_build_object('errors', jsonb_build_array('Your bag is empty.'));
  end if;

  -- Lock rows in a fixed order when placing an order so two buyers cannot take the last piece.
  if p_lock then
    perform 1 from public.variants v
      where v.id in (select (e ->> 'variant_id')::uuid from jsonb_array_elements(v_items) e)
      order by v.id for update;
  end if;

  for v_line in
    select (e ->> 'qty')::int as qty, v.id as variant_id, v.sku, v.size, v.color_name, v.price_paise, v.mrp_paise,
           v.stock, v.weight_g, v.active as v_active, p.id as product_id, p.name as product_name, p.active as p_active,
           p.tag, p.category_id, p.gst_rate, coalesce(vc.cost_paise, 0) as cost_paise,
           (select pi.path from public.product_images pi where pi.product_id = p.id order by pi.sort limit 1) as image_path
      from jsonb_array_elements(v_items) e
      left join public.variants v on v.id = (e ->> 'variant_id')::uuid
      left join public.products p on p.id = v.product_id
      left join public.variant_costs vc on vc.variant_id = v.id
  loop
    if v_line.variant_id is null or not v_line.v_active or not v_line.p_active then
      v_errors := v_errors || to_jsonb('An item in your bag is no longer available.'::text);
      continue;
    end if;
    if v_line.tag = 'soon' then
      v_errors := v_errors || to_jsonb(format('%s is not on sale yet.', v_line.product_name));
      continue;
    end if;
    if v_line.stock < v_line.qty then
      v_errors := v_errors || to_jsonb(
        case when v_line.stock = 0 then format('%s (%s) just sold out.', v_line.product_name, v_line.size)
             else format('Only %s left of %s (%s).', v_line.stock, v_line.product_name, v_line.size) end);
    end if;
    v_subtotal := v_subtotal + v_line.price_paise * v_line.qty;
    v_mrp      := v_mrp + v_line.mrp_paise * v_line.qty;
    v_qty      := v_qty + v_line.qty;
    v_cost     := v_cost + v_line.cost_paise * v_line.qty;
    v_weight   := v_weight + v_line.weight_g * v_line.qty;
    v_lines := v_lines || jsonb_build_object(
      'variant_id', v_line.variant_id, 'product_id', v_line.product_id, 'product_name', v_line.product_name,
      'sku', v_line.sku, 'size', v_line.size, 'color_name', v_line.color_name, 'image_path', v_line.image_path,
      'qty', v_line.qty, 'unit_price_paise', v_line.price_paise, 'unit_mrp_paise', v_line.mrp_paise,
      'unit_cost_paise', v_line.cost_paise, 'gst_rate', v_line.gst_rate, 'category_id', v_line.category_id,
      'stock', v_line.stock, 'line_paise', v_line.price_paise * v_line.qty);
  end loop;

  -- ── Coupon eligibility ──
  if v_code <> '' then
    select * into c from public.coupons where code = v_code;
    if not found or not c.active then
      v_coupon_err := 'This coupon code is not valid.';
    elsif now() < c.starts_at then
      v_coupon_err := 'This coupon is not active yet.';
    elsif c.ends_at is not null and now() >= c.ends_at then
      v_coupon_err := 'This coupon has expired.';
    elsif c.usage_limit is not null and c.used_count >= c.usage_limit then
      v_coupon_err := 'This coupon has been fully used.';
    elsif p_user is null then
      v_coupon_err := 'Sign in to use a coupon.';
    elsif c.payment_method is not null and c.payment_method <> p_method then
      v_coupon_err := format('This coupon works only with %s payments.', upper(c.payment_method::text));
    else
      select count(*) into v_used from public.coupon_redemptions r
       where r.coupon_id = c.id and r.user_id = p_user and r.status <> 'released';
      if v_used >= c.per_customer_limit then
        v_coupon_err := 'You have already used this coupon.';
      elsif c.first_order_only and exists (
              select 1 from public.orders o where o.user_id = p_user
                 and o.status not in ('pending_payment', 'expired', 'cancelled')) then
        v_coupon_err := 'This coupon is for your first order only.';
      elsif cardinality(c.allowed_phones) > 0 then
        -- Use the phone number Supabase VERIFIED by OTP, not the editable profile field.
        select right(regexp_replace(coalesce(u.phone, ''), '\D', '', 'g'), 10) into v_phone
          from auth.users u where u.id = p_user;
        if v_phone is null or not (v_phone = any (c.allowed_phones)) then
          v_coupon_err := 'This coupon is not available on your account.';
        end if;
      end if;
    end if;

    if v_coupon_err is null then
      select coalesce(sum((l ->> 'line_paise')::int), 0) into v_eligible
        from jsonb_array_elements(v_lines) l
       where (cardinality(c.category_ids) = 0 or (l ->> 'category_id')::uuid = any (c.category_ids))
         and (cardinality(c.product_ids) = 0 or (l ->> 'product_id')::uuid = any (c.product_ids));
      if v_eligible = 0 then
        v_coupon_err := 'This coupon does not apply to the items in your bag.';
      elsif v_subtotal < c.min_order_paise then
        v_coupon_err := format('Add items worth ₹%s more to use this coupon.', ceil((c.min_order_paise - v_subtotal) / 100.0)::int);
      elsif v_qty < c.min_items then
        v_coupon_err := format('This coupon needs at least %s items in your bag.', c.min_items);
      elsif c.kind = 'percent' then
        v_coupon_disc := floor(v_eligible * c.value / 100.0)::int;
      elsif c.kind = 'fixed' then
        v_coupon_disc := least(c.value, v_eligible);
      else
        v_free_ship := true;
      end if;
      if v_coupon_err is null and c.max_discount_paise is not null then
        v_coupon_disc := least(v_coupon_disc, c.max_discount_paise);
      end if;
    end if;
  end if;

  -- ── UPI offer, shipping, total ──
  if p_method = 'upi' and (v_coupon_err is not null or v_code = '' or c.combine_with_upi) then
    v_upi_disc := floor((v_subtotal - v_coupon_disc) * v_upi_pct / 100.0)::int;
  end if;
  v_shipping := case when v_free_ship or (v_subtotal - v_coupon_disc) >= v_free_min then 0 else v_ship_fee end;

  return jsonb_build_object(
    'lines', v_lines,
    'errors', v_errors,
    'items_mrp_paise', v_mrp,
    'items_subtotal_paise', v_subtotal,
    'item_count', v_qty,
    'cost_paise', v_cost,
    'weight_g', v_weight,
    'coupon', case when v_code = '' then null else jsonb_build_object(
        'code', v_code, 'id', case when v_coupon_err is null then c.id end, 'ok', v_coupon_err is null,
        'error', v_coupon_err, 'discount_paise', v_coupon_disc, 'free_shipping', v_free_ship,
        'description', case when v_coupon_err is null then c.description end) end,
    'coupon_discount_paise', v_coupon_disc,
    'upi_discount_pct', v_upi_pct,
    'upi_discount_paise', v_upi_disc,
    'shipping_fee_paise', v_shipping,
    'free_shipping_min_paise', v_free_min,
    'total_paise', v_subtotal - v_coupon_disc - v_upi_disc + v_shipping
  );
end $$;

-- What the storefront calls to show the bag/checkout summary.
create or replace function public.quote_cart(p_items jsonb, p_coupon text default null, p_method public.pay_method default 'upi')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  r := public.price_cart(p_items, p_coupon, p_method, auth.uid(), false);
  -- Never expose cost price or exact stock to the browser.
  return r - 'cost_paise' || jsonb_build_object('lines', coalesce((
    select jsonb_agg((l - 'unit_cost_paise' - 'stock' - 'category_id')
           || jsonb_build_object('low_stock', (l ->> 'stock')::int <= 3))
      from jsonb_array_elements(r -> 'lines') l), '[]'::jsonb));
end $$;

-- Coupon check for the checkout box (rate limited so codes cannot be guessed quickly).
create or replace function public.check_coupon(p_items jsonb, p_coupon text, p_method public.pay_method default 'upi')
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    return jsonb_build_object('ok', false, 'error', 'Sign in to use a coupon.');
  end if;
  if not public.hit_rate_limit('coupon:' || auth.uid(), 15, 600) then
    return jsonb_build_object('ok', false, 'error', 'Too many tries. Please wait a few minutes.');
  end if;
  return coalesce(public.quote_cart(p_items, p_coupon, p_method) -> 'coupon', jsonb_build_object('ok', false, 'error', 'Enter a code.'));
end $$;

-- ───────────────────────── Place order ─────────────────────────
create or replace function public.place_order(
  p_items      jsonb,
  p_address_id uuid,
  p_method     public.pay_method,
  p_coupon     text default null,
  p_email      text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  a       public.addresses%rowtype;
  q       jsonb;
  v_order public.orders%rowtype;
  l       jsonb;
  v_lines jsonb;
  n       int;
  i       int := 0;
  v_coupon_left int;
  v_upi_left    int;
  v_share_c int;
  v_share_u int;
  v_line_total int;
  v_gst   int := 0;
  v_coupon_id uuid;
begin
  if v_uid is null then raise exception 'Please sign in to place an order.' using errcode = '28000'; end if;
  if not public.hit_rate_limit('order:' || v_uid, 8, 600) then
    raise exception 'Too many attempts. Please wait a few minutes.' using errcode = 'P0001';
  end if;
  if p_email is not null and (char_length(p_email) > 254 or p_email !~ '^[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}$') then
    raise exception 'Please check your email address.';
  end if;

  select * into a from public.addresses where id = p_address_id and user_id = v_uid;
  if not found then raise exception 'Please choose a delivery address.'; end if;

  q := public.price_cart(p_items, p_coupon, p_method, v_uid, true);
  if jsonb_array_length(coalesce(q -> 'errors', '[]')) > 0 then
    raise exception '%', q -> 'errors' ->> 0;
  end if;
  if q -> 'coupon' is not null and not (q -> 'coupon' ->> 'ok')::boolean then
    raise exception '%', q -> 'coupon' ->> 'error';
  end if;

  -- Reserve one coupon use atomically (fails cleanly if the last use was just taken).
  v_coupon_id := (q -> 'coupon' ->> 'id')::uuid;
  if v_coupon_id is not null then
    update public.coupons set used_count = used_count + 1
     where id = v_coupon_id and (usage_limit is null or used_count < usage_limit);
    if not found then raise exception 'This coupon has been fully used.'; end if;
  end if;

  insert into public.orders (
    user_id, payment_method, contact_name, contact_phone, contact_email, ship_to,
    items_mrp_paise, items_subtotal_paise, coupon_id, coupon_code, coupon_discount_paise,
    upi_discount_paise, shipping_fee_paise, total_paise, cost_paise, weight_g)
  values (
    v_uid, p_method, a.name, a.phone, p_email,
    jsonb_build_object('name', a.name, 'phone', a.phone, 'line1', a.line1, 'line2', a.line2,
                       'city', a.city, 'state', a.state, 'pincode', a.pincode),
    (q ->> 'items_mrp_paise')::int, (q ->> 'items_subtotal_paise')::int, v_coupon_id,
    case when v_coupon_id is not null then q -> 'coupon' ->> 'code' end,
    (q ->> 'coupon_discount_paise')::int, (q ->> 'upi_discount_paise')::int,
    (q ->> 'shipping_fee_paise')::int, (q ->> 'total_paise')::int, (q ->> 'cost_paise')::int, (q ->> 'weight_g')::int)
  returning * into v_order;

  -- Spread discounts over the lines (needed for GST and partial returns). Last line takes the remainder.
  v_lines := q -> 'lines';
  n := jsonb_array_length(v_lines);
  v_coupon_left := v_order.coupon_discount_paise;
  v_upi_left := v_order.upi_discount_paise;
  for l in select value from jsonb_array_elements(v_lines) loop
    i := i + 1;
    if i = n then
      v_share_c := v_coupon_left; v_share_u := v_upi_left;
    else
      v_share_c := floor(v_order.coupon_discount_paise * (l ->> 'line_paise')::numeric / greatest(v_order.items_subtotal_paise, 1));
      v_share_u := floor(v_order.upi_discount_paise * (l ->> 'line_paise')::numeric / greatest(v_order.items_subtotal_paise, 1));
    end if;
    v_coupon_left := v_coupon_left - v_share_c;
    v_upi_left := v_upi_left - v_share_u;
    v_line_total := (l ->> 'line_paise')::int - v_share_c - v_share_u;
    v_gst := v_gst + round(v_line_total * (l ->> 'gst_rate')::numeric / (100 + (l ->> 'gst_rate')::numeric));

    insert into public.order_items (order_id, variant_id, product_id, product_name, sku, size, color_name, image_path, qty,
      unit_mrp_paise, unit_price_paise, unit_cost_paise, gst_rate, coupon_share_paise, upi_share_paise, line_total_paise)
    values (v_order.id, (l ->> 'variant_id')::uuid, (l ->> 'product_id')::uuid, l ->> 'product_name', l ->> 'sku',
      l ->> 'size', l ->> 'color_name', l ->> 'image_path', (l ->> 'qty')::int, (l ->> 'unit_mrp_paise')::int,
      (l ->> 'unit_price_paise')::int, (l ->> 'unit_cost_paise')::int, (l ->> 'gst_rate')::numeric,
      v_share_c, v_share_u, v_line_total);

    -- Hold the stock for this order (released if it is not paid in time).
    update public.variants set stock = stock - (l ->> 'qty')::int where id = (l ->> 'variant_id')::uuid;
  end loop;

  update public.orders set gst_paise = v_gst where id = v_order.id;

  if v_coupon_id is not null then
    insert into public.coupon_redemptions (coupon_id, order_id, user_id, discount_paise)
    values (v_coupon_id, v_order.id, v_uid, v_order.coupon_discount_paise);
  end if;

  insert into public.order_events (order_id, kind, to_status, actor, actor_label, note)
  values (v_order.id, 'status', 'pending_payment', v_uid, 'customer', 'Order placed, waiting for payment');

  return jsonb_build_object('order_id', v_order.id, 'number', v_order.number, 'total_paise', v_order.total_paise,
                            'payment_method', v_order.payment_method);
end $$;

-- ───────────────────────── Internal helpers for status changes ─────────────────────────
create or replace function public._restock_and_release(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  for r in select variant_id, qty from public.order_items where order_id = p_order and variant_id is not null order by variant_id loop
    update public.variants set stock = stock + r.qty where id = r.variant_id;
  end loop;
  update public.coupons c set used_count = greatest(c.used_count - 1, 0)
    from public.coupon_redemptions cr
   where cr.order_id = p_order and cr.status <> 'released' and c.id = cr.coupon_id;
  update public.coupon_redemptions set status = 'released' where order_id = p_order;
end $$;

create or replace function public._set_status(
  p_order uuid, p_from public.order_status, p_to public.order_status,
  p_actor uuid, p_label text, p_note text, p_data jsonb default '{}'
) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set
    status = p_to,
    version = version + 1,
    packed_at     = case when p_to = 'packed' then now() when p_to = 'paid' then null else packed_at end,
    dispatched_at = case when p_to = 'dispatched' then coalesce(dispatched_at, now()) else dispatched_at end,
    delivered_at  = case when p_to = 'delivered' then coalesce(delivered_at, now()) else delivered_at end,
    cancelled_at  = case when p_to = 'cancelled' then now() else cancelled_at end,
    refunded_at   = case when p_to = 'refunded' then now() else refunded_at end
  where id = p_order;

  -- Goods come back to the shelf when an order is cancelled before dispatch or physically returned.
  if p_to in ('cancelled', 'expired', 'returned') then
    perform public._restock_and_release(p_order);
  end if;

  insert into public.order_events (order_id, kind, from_status, to_status, actor, actor_label, note, data)
  values (p_order, 'status', p_from, p_to, p_actor, p_label, p_note, coalesce(p_data, '{}'));
end $$;

-- ───────────────────────── Payment (called only by the server with the service key) ─────────────────────────
create or replace function public.attach_gateway_order(p_order uuid, p_gateway_order text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.orders set gateway_order_id = p_gateway_order
   where id = p_order and status = 'pending_payment' and gateway_order_id is null;
  if not found then raise exception 'Order is not waiting for payment'; end if;
end $$;

create or replace function public.mark_order_paid(
  p_gateway_order text, p_payment_id text, p_amount int, p_method text,
  p_fee int default null, p_tax int default null, p_raw jsonb default '{}'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where gateway_order_id = p_gateway_order for update;
  if not found then raise exception 'Unknown payment-gateway order %', p_gateway_order; end if;

  insert into public.payments (order_id, provider_payment_id, status, method, amount_paise, fee_paise, tax_paise, raw)
  values (o.id, p_payment_id, 'captured', p_method, p_amount, p_fee, p_tax, coalesce(p_raw, '{}'))
  on conflict (provider_payment_id) do update set status = 'captured', fee_paise = coalesce(excluded.fee_paise, public.payments.fee_paise),
     tax_paise = coalesce(excluded.tax_paise, public.payments.tax_paise);

  if o.gateway_payment_id = p_payment_id and o.status <> 'pending_payment' then
    return jsonb_build_object('order_id', o.id, 'status', o.status, 'duplicate', true);
  end if;

  if p_amount <> o.total_paise then
    update public.orders set needs_attention = format('Paid ₹%s but order total is ₹%s', p_amount / 100.0, o.total_paise / 100.0) where id = o.id;
    insert into public.order_events (order_id, kind, actor_label, note, data)
    values (o.id, 'flag', 'cashfree', 'Amount mismatch', jsonb_build_object('paid', p_amount, 'expected', o.total_paise));
    return jsonb_build_object('order_id', o.id, 'status', o.status, 'flagged', 'amount_mismatch');
  end if;

  if o.status <> 'pending_payment' then
    -- Money arrived after the order expired or was cancelled: never lose it, ask staff to act.
    update public.orders set needs_attention = 'Payment received after the order ' || o.status::text || '. Refund or re-confirm stock.',
                             gateway_payment_id = coalesce(gateway_payment_id, p_payment_id)
     where id = o.id;
    insert into public.order_events (order_id, kind, actor_label, note) values (o.id, 'flag', 'cashfree', 'Late payment');
    return jsonb_build_object('order_id', o.id, 'status', o.status, 'flagged', 'late_payment');
  end if;

  update public.orders set
    gateway_payment_id = p_payment_id,
    paid_at = now(),
    paid_method_detail = p_method,
    gateway_fee_paise = p_fee,
    needs_attention = case when payment_method = 'upi' and p_method is distinct from 'upi'
                           then 'UPI discount given but paid by ' || coalesce(p_method, 'unknown') end
  where id = o.id;
  update public.coupon_redemptions set status = 'confirmed' where order_id = o.id and status = 'reserved';
  perform public._set_status(o.id, 'pending_payment', 'paid', null, 'cashfree', 'Payment received', jsonb_build_object('payment_id', p_payment_id, 'method', p_method));
  return jsonb_build_object('order_id', o.id, 'status', 'paid', 'number', o.number);
end $$;

-- Customer abandons a held checkout (changed address, method or coupon). Only their own unpaid order.
create or replace function public.release_my_pending_order(p_number bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where number = p_number and user_id = auth.uid() and status = 'pending_payment' for update;
  if not found then return false; end if;
  perform public._set_status(o.id, 'pending_payment', 'expired', auth.uid(), 'customer', 'Customer changed checkout details');
  return true;
end $$;

-- Cron: release stock and coupons held by orders nobody paid for.
create or replace function public.expire_unpaid_orders()
returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0;
begin
  for r in select id from public.orders where status = 'pending_payment' and expires_at < now() order by id for update skip locked loop
    perform public._set_status(r.id, 'pending_payment', 'expired', null, 'system', 'Not paid within 30 minutes');
    n := n + 1;
  end loop;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  return n;
end $$;

-- ───────────────────────── Staff actions ─────────────────────────
create or replace function public.staff_transition(p_order uuid, p_to public.order_status, p_note text default null, p_version int default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  o public.orders%rowtype;
  t public.order_transitions%rowtype;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if p_version is not null and o.version <> p_version then
    raise exception 'This order was just changed by someone else. Refresh and try again.' using errcode = '40001';
  end if;
  select * into t from public.order_transitions where from_status = o.status and to_status = p_to;
  if not found then raise exception 'An order that is % cannot be moved to %', o.status, p_to; end if;
  if not public.has_staff_role(variadic t.roles) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_to = 'refunded' and o.refunded_paise = 0 then
    raise exception 'Record the refund amount first';
  end if;

  perform public._set_status(o.id, o.status, p_to, auth.uid(), 'staff', left(p_note, 500));
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'order.' || p_to, 'order', o.number::text, jsonb_build_object('from', o.status, 'note', left(p_note, 500)));
  return jsonb_build_object('status', p_to, 'version', o.version + 1);
end $$;

create or replace function public.staff_record_refund(p_order uuid, p_amount int, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders%rowtype;
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  if p_amount <= 0 or o.refunded_paise + p_amount > o.total_paise then raise exception 'Refund amount is not valid'; end if;
  update public.orders set refunded_paise = refunded_paise + p_amount, version = version + 1 where id = o.id;
  insert into public.order_events (order_id, kind, actor, actor_label, note, data)
  values (o.id, 'payment', auth.uid(), 'staff', coalesce(left(p_note, 500), 'Refund recorded'), jsonb_build_object('refund_paise', p_amount));
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'order.refund', 'order', o.number::text, jsonb_build_object('amount', p_amount));
end $$;

create or replace function public.staff_update_order(p_order uuid, p_note text, p_shipping_cost int default null, p_clear_flag boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager', 'packer') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_shipping_cost is not null and not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.orders set
    staff_note = left(p_note, 1000),
    shipping_cost_paise = coalesce(p_shipping_cost, shipping_cost_paise),
    needs_attention = case when p_clear_flag then null else needs_attention end,
    version = version + 1
  where id = p_order;
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'order.update', 'order', p_order::text, jsonb_build_object('shipping_cost', p_shipping_cost, 'clear_flag', p_clear_flag));
end $$;

-- Shipment details from Shiprocket (server only). Moves a packed order to dispatched.
create or replace function public.record_shipment(
  p_order uuid, p_sr_order text, p_sr_shipment text, p_courier text, p_awb text,
  p_tracking_url text, p_cost int default null, p_actor uuid default null
) returns void language plpgsql security definer set search_path = '' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Order not found'; end if;
  update public.orders set shiprocket_order_id = p_sr_order, shiprocket_shipment_id = p_sr_shipment,
    courier = left(p_courier, 80), awb = left(p_awb, 40),
    tracking_url = case when p_tracking_url ~ '^https://' then left(p_tracking_url, 300) end,
    shipping_cost_paise = coalesce(p_cost, shipping_cost_paise)
  where id = o.id;
  insert into public.order_events (order_id, kind, actor, actor_label, note, data)
  values (o.id, 'shipment', p_actor, 'shiprocket', 'Shipment created', jsonb_build_object('awb', p_awb, 'courier', p_courier));
end $$;

-- Courier tracking updates (Shiprocket webhook). Only moves forward along the delivery path.
create or replace function public.courier_status(p_awb text, p_to public.order_status, p_note text, p_event_time timestamptz default now())
returns text language plpgsql security definer set search_path = '' as $$
declare o public.orders%rowtype;
begin
  select * into o from public.orders where awb = p_awb for update;
  if not found then return 'unknown_awb'; end if;
  if o.status = p_to then return 'same'; end if;
  if not exists (select 1 from public.order_transitions where from_status = o.status and to_status = p_to) then
    insert into public.order_events (order_id, kind, actor_label, note, data)
    values (o.id, 'shipment', 'shiprocket', left(p_note, 200), jsonb_build_object('ignored_to', p_to));
    return 'ignored';
  end if;
  perform public._set_status(o.id, o.status, p_to, null, 'shiprocket', left(p_note, 200), jsonb_build_object('at', p_event_time));
  return 'moved';
end $$;

-- ───────────────────────── Reviews ─────────────────────────
create or replace function public.submit_review(
  p_order_item uuid, p_rating int, p_title text, p_body text, p_fit text default null, p_photos text[] default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  it record;
  v_name text;
  v_status public.review_status;
  v_id uuid;
  ph text;
begin
  if v_uid is null then raise exception 'Please sign in.' using errcode = '28000'; end if;
  if not public.hit_rate_limit('review:' || v_uid, 5, 3600) then raise exception 'Too many reviews at once. Try again later.'; end if;

  select oi.id, oi.product_id, oi.size, o.status into it
    from public.order_items oi join public.orders o on o.id = oi.order_id
   where oi.id = p_order_item and o.user_id = v_uid;
  if not found then raise exception 'Only customers who bought this item can review it.'; end if;
  if it.status <> 'delivered' then raise exception 'You can review this item once it has been delivered.'; end if;
  if exists (select 1 from public.reviews where order_item_id = p_order_item) then raise exception 'You have already reviewed this item.'; end if;

  p_photos := coalesce(p_photos, '{}');
  if cardinality(p_photos) > 4 then raise exception 'Up to 4 photos per review.'; end if;
  foreach ph in array p_photos loop
    if ph !~ ('^' || v_uid::text || '/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp)$') then
      raise exception 'Photo upload was not valid. Please upload again.';
    end if;
  end loop;

  select coalesce(nullif(split_part(btrim(pr.full_name), ' ', 1), ''), 'Verified')
         || coalesce(' ' || nullif(left(split_part(btrim(pr.full_name), ' ', 2), 1), '') || '.', ' buyer')
    into v_name from public.profiles pr where pr.id = v_uid;

  -- Text reviews go live straight away; photos wait for a staff member to approve them.
  v_status := case when cardinality(p_photos) = 0 then 'published' else 'pending' end;

  insert into public.reviews (product_id, user_id, order_item_id, rating, title, body, fit, size, photos, display_name, status)
  values (it.product_id, v_uid, p_order_item, p_rating, btrim(p_title), btrim(p_body),
          nullif(p_fit, ''), it.size, p_photos, left(coalesce(v_name, 'Verified buyer'), 40), v_status)
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'status', v_status);
end $$;

create or replace function public.vote_review_helpful(p_review uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if auth.uid() is null then raise exception 'Please sign in.' using errcode = '28000'; end if;
  insert into public.review_votes (review_id, user_id)
  select id, auth.uid() from public.reviews where id = p_review and status = 'published' and user_id <> auth.uid()
  on conflict do nothing;
  if found then
    update public.reviews set helpful_count = helpful_count + 1 where id = p_review returning helpful_count into n;
  else
    select helpful_count into n from public.reviews where id = p_review;
  end if;
  return n;
end $$;

create or replace function public.moderate_review(p_review uuid, p_status public.review_status)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager') then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.reviews set status = p_status, moderated_by = auth.uid(), moderated_at = now() where id = p_review;
  insert into public.audit_log (actor, action, entity, entity_id, data)
  values (auth.uid(), 'review.' || p_status, 'review', p_review::text, '{}');
end $$;

-- Public rating summary per product (published reviews only).
create or replace view public.product_ratings with (security_invoker = true) as
  select product_id,
         round(avg(rating)::numeric, 1) as average,
         count(*)::int as total,
         count(*) filter (where rating = 5)::int as r5,
         count(*) filter (where rating = 4)::int as r4,
         count(*) filter (where rating = 3)::int as r3,
         count(*) filter (where rating = 2)::int as r2,
         count(*) filter (where rating = 1)::int as r1,
         count(*) filter (where fit = 'small')::int as fit_small,
         count(*) filter (where fit = 'true')::int as fit_true,
         count(*) filter (where fit = 'large')::int as fit_large
    from public.reviews where status = 'published'
   group by product_id;

-- ───────────────────────── Billing & statements ─────────────────────────
-- One row per period. "Kept" orders are those not cancelled/returned; refunds are subtracted separately.
-- Net profit = money received − refunds − GST in kept sales − cost of goods kept − courier cost − gateway fees.
create or replace function public.sales_report(p_from date, p_to date, p_group text default 'month')
returns table (
  period date, orders int, units int, mrp_value bigint, selling_value bigint,
  coupon_discounts bigint, upi_discounts bigint, total_discounts bigint, shipping_fees bigint,
  gross_receipts bigint, refunds bigint, gst_in_sales bigint, net_sales bigint,
  cost_of_goods bigint, shipping_costs bigint, gateway_fees bigint, net_profit bigint
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_group not in ('day', 'week', 'month', 'year') then raise exception 'Bad grouping'; end if;
  if p_to < p_from or p_to - p_from > 3700 then raise exception 'Choose a range of up to 10 years'; end if;

  return query
  with o as (
    select x.*,
           date_trunc(p_group, x.paid_at at time zone 'Asia/Kolkata')::date as pd,
           x.status in ('cancelled', 'returned', 'refunded') as reversed,
           (select coalesce(sum(qty), 0) from public.order_items i where i.order_id = x.id)::int as qty
      from public.orders x
     where x.paid_at is not null
       and (x.paid_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  )
  select pd,
         count(*)::int,
         sum(case when reversed then 0 else qty end)::int,
         sum(items_mrp_paise)::bigint,
         sum(items_subtotal_paise)::bigint,
         sum(coupon_discount_paise)::bigint,
         sum(upi_discount_paise)::bigint,
         sum(coupon_discount_paise + upi_discount_paise)::bigint,
         sum(shipping_fee_paise)::bigint,
         sum(total_paise)::bigint,
         sum(refunded_paise)::bigint,
         sum(case when reversed then 0 else gst_paise end)::bigint,
         sum(total_paise - refunded_paise - case when reversed then 0 else gst_paise end)::bigint,
         sum(case when reversed then 0 else cost_paise end)::bigint,
         sum(coalesce(shipping_cost_paise, 0))::bigint,
         sum(coalesce(gateway_fee_paise, 0))::bigint,
         sum(total_paise - refunded_paise - case when reversed then 0 else gst_paise + cost_paise end
             - coalesce(shipping_cost_paise, 0) - coalesce(gateway_fee_paise, 0))::bigint
    from o
   group by pd
   order by pd;
end $$;

-- Line-by-line statement for one period (for the CSV export).
create or replace function public.sales_statement_lines(p_from date, p_to date)
returns table (
  order_number bigint, paid_on date, status public.order_status, payment_method public.pay_method,
  items int, selling_value int, coupon_code text, coupon_discount int, upi_discount int, shipping_fee int,
  received int, refunded int, gst_in_sales int, cost_of_goods int, shipping_cost int, gateway_fee int, net_profit int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_to < p_from or p_to - p_from > 3700 then raise exception 'Choose a range of up to 10 years'; end if;
  return query
  select x.number, (x.paid_at at time zone 'Asia/Kolkata')::date, x.status, x.payment_method,
         (select coalesce(sum(qty), 0) from public.order_items i where i.order_id = x.id)::int,
         x.items_subtotal_paise, x.coupon_code, x.coupon_discount_paise, x.upi_discount_paise, x.shipping_fee_paise,
         x.total_paise, x.refunded_paise,
         case when x.status in ('cancelled', 'returned', 'refunded') then 0 else x.gst_paise end,
         case when x.status in ('cancelled', 'returned', 'refunded') then 0 else x.cost_paise end,
         coalesce(x.shipping_cost_paise, 0), coalesce(x.gateway_fee_paise, 0),
         x.total_paise - x.refunded_paise
           - case when x.status in ('cancelled', 'returned', 'refunded') then 0 else x.gst_paise + x.cost_paise end
           - coalesce(x.shipping_cost_paise, 0) - coalesce(x.gateway_fee_paise, 0)
    from public.orders x
   where x.paid_at is not null and (x.paid_at at time zone 'Asia/Kolkata')::date between p_from and p_to
   order by x.paid_at;
end $$;

-- Live counters for the back-office home screen.
create or replace function public.ops_summary()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_staff_role('owner', 'manager', 'packer', 'accountant') then raise exception 'Not allowed' using errcode = '42501'; end if;
  return jsonb_build_object(
    'to_pack',      (select count(*) from public.orders where status = 'paid'),
    'to_dispatch',  (select count(*) from public.orders where status = 'packed'),
    'in_transit',   (select count(*) from public.orders where status in ('dispatched', 'out_for_delivery')),
    'returns',      (select count(*) from public.orders where status = 'return_requested'),
    'attention',    (select count(*) from public.orders where needs_attention is not null),
    'reviews',      (select count(*) from public.reviews where status = 'pending'),
    'low_stock',    (select count(*) from public.variants v join public.products p on p.id = v.product_id where p.active and v.active and v.stock <= 3),
    'today_paise',  (select coalesce(sum(total_paise), 0) from public.orders where paid_at >= date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
  );
end $$;
