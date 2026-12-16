-- Keeps the free 500 MB database lean. Orders, payments, items and reviews are NEVER deleted
-- (they are your accounting and tax records). Only short-lived plumbing rows are trimmed.
create or replace function public.housekeeping()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare n_hooks int; n_audit int; n_limits int;
begin
  -- Webhook de-duplication only matters for a few days (gateways retry for at most ~24 h).
  delete from public.webhook_events where received_at < now() - interval '90 days';
  get diagnostics n_hooks = row_count;
  -- Staff action history: keep 2 years.
  delete from public.audit_log where created_at < now() - interval '2 years';
  get diagnostics n_audit = row_count;
  delete from public.rate_limits where window_start < now() - interval '1 day';
  get diagnostics n_limits = row_count;
  return jsonb_build_object('webhook_events', n_hooks, 'audit_log', n_audit, 'rate_limits', n_limits);
end $$;

revoke execute on function public.housekeeping() from public, anon, authenticated;

-- Storage report for the owner: how close you are to the free-plan limits.
create or replace function public.usage_report()
returns jsonb language plpgsql security definer set search_path = '' stable as $$
begin
  if not public.has_staff_role('owner') then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'database_limit_bytes', 500 * 1024 * 1024,
    'storage_bytes', coalesce((select sum((metadata->>'size')::bigint) from storage.objects), 0),
    'storage_limit_bytes', 1024 * 1024 * 1024
  );
end $$;

revoke execute on function public.usage_report() from public, anon;
grant execute on function public.usage_report() to authenticated;
