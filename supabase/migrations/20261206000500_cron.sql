-- Scheduled jobs inside the database (Supabase pg_cron). Works on the free plan, needs no secret URL.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

select cron.schedule('expire-unpaid-orders', '*/5 * * * *', $$select public.expire_unpaid_orders()$$);
