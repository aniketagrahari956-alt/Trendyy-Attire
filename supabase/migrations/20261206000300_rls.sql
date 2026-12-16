-- Trendyy Attire: row-level security.
-- Rule of thumb: the browser may READ public catalogue data and its own rows.
-- Every WRITE that touches money, stock or order status goes through a checked function above.

alter table public.profiles           enable row level security;
alter table public.staff              enable row level security;
alter table public.addresses          enable row level security;
alter table public.categories         enable row level security;
alter table public.products           enable row level security;
alter table public.product_images     enable row level security;
alter table public.variants           enable row level security;
alter table public.variant_costs      enable row level security;
alter table public.settings           enable row level security;
alter table public.coupons            enable row level security;
alter table public.coupon_redemptions enable row level security;
alter table public.orders             enable row level security;
alter table public.order_items        enable row level security;
alter table public.order_events       enable row level security;
alter table public.order_transitions  enable row level security;
alter table public.payments           enable row level security;
alter table public.webhook_events     enable row level security;
alter table public.reviews            enable row level security;
alter table public.review_votes       enable row level security;
alter table public.audit_log          enable row level security;
alter table public.rate_limits        enable row level security;

-- ── Catalogue: everyone reads what is live; owner/manager edit ──
create policy categories_read on public.categories for select using (active or public.has_staff_role('owner', 'manager'));
create policy categories_write on public.categories for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

create policy products_read on public.products for select using (active or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
create policy products_write on public.products for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

create policy product_images_read on public.product_images for select using (
  exists (select 1 from public.products p where p.id = product_id and p.active) or public.has_staff_role('owner', 'manager'));
create policy product_images_write on public.product_images for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

create policy variants_read on public.variants for select using (
  (active and exists (select 1 from public.products p where p.id = product_id and p.active))
  or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
create policy variants_write on public.variants for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

create policy variant_costs_read on public.variant_costs for select using (public.has_staff_role('owner', 'manager', 'accountant'));
create policy variant_costs_write on public.variant_costs for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

create policy settings_read on public.settings for select using (true);
create policy settings_write on public.settings for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));

-- ── Customers: only their own rows ──
create policy profiles_own_read on public.profiles for select using (id = auth.uid() or public.has_staff_role('owner', 'manager', 'packer'));
create policy profiles_own_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
-- Customers may change only these profile columns (phone comes from verified sign-in, never from the form).
revoke update on public.profiles from anon, authenticated;
grant update (full_name, email, whatsapp_opt_in, marketing_opt_in) on public.profiles to authenticated;

create policy addresses_own on public.addresses for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy addresses_staff_read on public.addresses for select using (public.has_staff_role('owner', 'manager'));

-- ── Staff list: you can see your own row; only owners manage staff ──
create policy staff_self_read on public.staff for select using (user_id = auth.uid() or public.has_staff_role('owner'));
create policy staff_owner_write on public.staff for all using (public.has_staff_role('owner')) with check (public.has_staff_role('owner'));

-- ── Orders: customers read their own; staff read all; nobody writes directly ──
create policy orders_read on public.orders for select using (user_id = auth.uid() or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
create policy order_items_read on public.order_items for select using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid())
  or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
create policy order_events_read on public.order_events for select using (
  (kind = 'status' and exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()))
  or public.has_staff_role('owner', 'manager', 'packer', 'accountant'));
create policy order_transitions_read on public.order_transitions for select using (public.has_staff_role('owner', 'manager', 'packer', 'accountant'));

create policy payments_read on public.payments for select using (public.has_staff_role('owner', 'manager', 'accountant'));

-- ── Discounts: staff only (customers check codes through check_coupon) ──
create policy coupons_read on public.coupons for select using (public.has_staff_role('owner', 'manager', 'accountant'));
create policy coupons_write on public.coupons for all
  using (public.has_staff_role('owner', 'manager')) with check (public.has_staff_role('owner', 'manager'));
create policy coupon_redemptions_read on public.coupon_redemptions for select using (public.has_staff_role('owner', 'manager', 'accountant'));

-- ── Reviews ──
create policy reviews_read on public.reviews for select using (
  status = 'published' or user_id = auth.uid() or public.has_staff_role('owner', 'manager'));
create policy reviews_delete_own on public.reviews for delete using (user_id = auth.uid());
create policy review_votes_own on public.review_votes for select using (user_id = auth.uid());

-- ── Logs ──
create policy audit_log_read on public.audit_log for select using (public.has_staff_role('owner'));
-- webhook_events and rate_limits: no policies → only the server (service role) can touch them.

-- ───────────────────────── Function permissions ─────────────────────────
-- Supabase grants EXECUTE to everyone by default; lock it down, then open only what the browser needs.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.has_staff_role(public.staff_role[]) to anon, authenticated;
grant execute on function public.my_staff_role() to authenticated;
grant execute on function public.setting_int(text, text, int) to anon, authenticated;
grant execute on function public.quote_cart(jsonb, text, public.pay_method) to anon, authenticated;
grant execute on function public.check_coupon(jsonb, text, public.pay_method) to authenticated;
grant execute on function public.place_order(jsonb, uuid, public.pay_method, text, text) to authenticated;
grant execute on function public.release_my_pending_order(bigint) to authenticated;
grant execute on function public.submit_review(uuid, int, text, text, text, text[]) to authenticated;
grant execute on function public.vote_review_helpful(uuid) to authenticated;
-- Staff functions check the role inside; they still need EXECUTE.
grant execute on function public.staff_transition(uuid, public.order_status, text, int) to authenticated;
grant execute on function public.staff_record_refund(uuid, int, text) to authenticated;
grant execute on function public.staff_update_order(uuid, text, int, boolean) to authenticated;
grant execute on function public.moderate_review(uuid, public.review_status) to authenticated;
grant execute on function public.sales_report(date, date, text) to authenticated;
grant execute on function public.sales_statement_lines(date, date) to authenticated;
grant execute on function public.ops_summary() to authenticated;
-- price_cart, hit_rate_limit, attach_gateway_order, mark_order_paid, expire_unpaid_orders,
-- record_shipment, courier_status, _set_status and _restock_and_release stay server-only (service role).

-- Trigger functions must still run for the roles that cause the trigger.
grant execute on function public.touch_updated_at() to authenticated;
grant execute on function public.single_default_address() to authenticated;
grant execute on function public.keep_one_owner() to authenticated;

-- New functions created later are not executable by the browser unless granted on purpose.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
