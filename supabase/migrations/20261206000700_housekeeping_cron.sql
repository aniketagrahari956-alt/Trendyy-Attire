-- Weekly clean-up of short-lived rows (Sunday 03:30 IST = 22:00 UTC Saturday).
select cron.schedule('weekly-housekeeping', '0 22 * * 6', $$select public.housekeeping()$$);
