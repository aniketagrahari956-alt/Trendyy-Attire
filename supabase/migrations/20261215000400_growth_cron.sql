-- Weekly dynamic-pricing run: Monday 03:00 IST (= Sunday 21:30 UTC).
-- It does nothing until the owner switches dynamic pricing on in Admin → Pricing.
-- WhatsApp sending runs from the server (it needs the Meta token), see docs/GROWTH.md → "Cron jobs".
select cron.schedule('weekly-dynamic-pricing', '30 21 * * 0', $$select public.run_price_engine()$$);
