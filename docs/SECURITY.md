# Security

Small stores are usually broken into in a few predictable ways: the server trusts what the browser sends, an admin account is taken over, a secret leaks, a webhook is faked, or a package is out of date.
This store is built so that each of these fails on its own, even if another layer has a mistake ("defence in depth").

## What is in place

| Threat | Protection |
|---|---|
| Changing prices, discounts or order status from the browser | Only item ids and quantities come from the browser. Prices, coupons, UPI offer, shipping and totals are computed in `price_cart()`. Orders can only be created and moved by database functions; tables have no customer write policies. Tested in `supabase/tests`. |
| Reading other people's data | Row-level security on every table. Customers see only their own orders, addresses and reviews. Cost price lives in a separate staff-only table. |
| Staff account takeover | Staff need phone/Google sign-in **and** an authenticator app code (aal2). The database checks role and aal2 on every staff query, not just the page. Roles limit what each person can do. The last owner cannot be removed. |
| Fake payment confirmations | The browser's "paid" is never trusted: the server asks Cashfree's API for the order's payments and needs one with status *SUCCESS*, in INR. The amount must equal the database total or the order is flagged. Webhooks are verified with HMAC-SHA256 over timestamp + raw body (constant-time compare), stale timestamps are refused (no replays), the payment is re-fetched from the API, and repeats are ignored. |
| Fake courier / WhatsApp webhooks | Shiprocket token and Meta `X-Hub-Signature-256` checked in constant time. Courier updates can only move an order along allowed steps. |
| Overselling and coupon races | Rows locked in a fixed order while placing an order; coupon uses reserved with an atomic `used_count < usage_limit` update; unpaid orders release both after 30 minutes. |
| Coupon guessing, OTP and order spam | Rate limits in the database (coupon checks, orders, reviews) and Supabase Auth's SMS limits. |
| Coupon abuse by editing a profile | Phone-restricted coupons use the phone Supabase verified by OTP; customers cannot edit their phone column. |
| Cross-site scripting | React escapes all text; raw HTML is banned by a lint rule; strict Content-Security-Policy with a fresh nonce per request; `*word*` formatting is rendered without HTML; JSON-LD escapes `<`. |
| Clickjacking, sniffing, downgrade | `frame-ancestors 'none'`, `X-Frame-Options: DENY`, `nosniff`, HSTS (2 years), strict referrer policy, permissions policy. |
| Open redirects after login | `next` must be a same-site path (`safeNext`, tested). |
| Malicious uploads | Buckets accept only images with a size limit; customers can upload only into their own folder; photos are re-encoded in the browser (strips location data); review photos stay private until approved. |
| CSV/Excel formula injection | Every exported cell starting with `= + - @` is neutralised. |
| Secrets leaking | Secrets only in Vercel environment variables, validated at start-up; `server-only` imports stop server code reaching the browser; `.env*` git-ignored; gitleaks and GitHub push protection block commits with keys. |
| Vulnerable packages | Exact versions, `npm audit` in CI, Dependabot weekly, CodeQL weekly. |
| Search-path hijacking in SQL | Every function pins `search_path = ''`; EXECUTE is revoked by default and granted one function at a time. |
| Personal data (DPDP Act 2023) | Data kept to what delivery needs; analytics only after consent; WhatsApp and marketing opt-in with easy opt-out; privacy page with grievance contact; no customer data sent to Google Analytics. |

## Before launch

- [ ] Every secret is set in Vercel only, different for Preview (test) and Production (live).
- [ ] The `service_role` key has never been pasted anywhere else. If in doubt, rotate it in Supabase.
- [ ] Two-step login on: GitHub, Vercel, Supabase, Cashfree, Shiprocket, Meta, Resend, Google, domain registrar, email.
- [ ] Supabase: Point-in-time recovery or daily backups on; SMS rate limit set; only the redirect URLs you use are allowed.
- [ ] Cashfree client secret is stored only in Vercel; test a payment with the webhook while the browser tab is closed; your domain is whitelisted in Cashfree.
- [ ] Staff list reviewed: only people who need access, with the smallest role that works.
- [ ] `npm run check` passes and the GitHub CI is green.
- [ ] Privacy policy, terms and returns pages completed with real business details and a grievance officer.
- [ ] Test with a packer account that Billing, Coupons and Staff are blocked.

## Every month

- [ ] Merge Dependabot updates after CI passes.
- [ ] Read Billing for odd refunds or discounts; check orders marked *Need attention*.
- [ ] Owner reads Staff → Recent activity.
- [ ] Remove staff who left.

## If something goes wrong

1. **Stop the damage.** Rotate the affected key (Supabase, Cashfree, etc.), disable the staff account, or switch off a coupon.
2. **Keep evidence.** Export `audit_log`, `order_events` and Vercel logs before changing more.
3. **Report.** Under CERT-In rules, report cyber incidents to CERT-In (incident@cert-in.org.in) within 6 hours of noticing. If personal data was breached, the DPDP Act requires telling the Data Protection Board and affected customers.
4. **Fix and learn.** Patch, add a test that would have caught it, and write down what happened.
