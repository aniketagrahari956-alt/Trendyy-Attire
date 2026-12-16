# Architecture

```
 Shopper's phone / laptop                         Staff (back office, two-step sign-in)
          │  HTTPS                                           │
          ▼                                                  ▼
 ┌──────────────────────── Vercel (Mumbai) ── Next.js 16 ─────────────────────────┐
 │ proxy.ts: session refresh · CSP with per-request nonce · no-store on private pages │
 │ Storefront pages (server-rendered)   Server actions (cart, checkout, reviews)      │
 │ Back office pages /admin             Webhooks /api/webhooks/{cashfree,courier,whatsapp} │
 └───────┬────────────────────────────────────┬───────────────────────┬────────────┘
         │ user's own session (RLS applies)    │ service key (server only)
         ▼                                     ▼
 ┌──────────────── Supabase ────────────────────────────┐   Cashfree ── payments, refunds
 │ Postgres: tables + row-level security + functions    │   Shiprocket ── AWB, pickup, tracking
 │ Auth: phone OTP, Google, TOTP for staff               │   Meta WhatsApp ── templates
 │ Storage: product-images (public), review-photos (private) │ Resend ── email
 │ pg_cron: releases unpaid orders every 5 minutes       │   GA4 ── analytics (after consent)
 └──────────────────────────────────────────────────────┘
```

## The one rule that keeps money safe

**The browser never decides a price, a discount, stock or an order status.** It sends only *which* items and *how many*.
`public.price_cart()` in the database looks up prices, checks stock, applies the coupon rules and the UPI offer, and works out shipping.
`place_order()` runs the same function with the rows locked, so two people cannot buy the last piece, and a coupon's last use cannot be taken twice.
Cashfree is then asked to collect exactly the total stored in the database, and only with the method the customer chose (UPI-only for the UPI offer).

## The 15 areas

| # | Area | How it is built | Where |
|---|---|---|---|
| 1 | Database | Postgres on Supabase. Money in integer paise. Every table has RLS. Cost price kept in its own table that customers can never read. | `supabase/migrations/*_schema.sql` |
| 2 | Authentication | Supabase Auth: phone OTP (SMS) and Google. Staff also need an authenticator app (aal2), checked again inside the database on every staff query. | `src/components/LoginForm.tsx`, `src/lib/auth.ts`, `has_staff_role()` |
| 3 | Backend logic | Postgres functions for pricing, orders, coupons, reviews, status changes and reports; Next.js server actions call them. | `*_functions.sql`, `src/app/**/actions.ts` |
| 4 | Images & files | Supabase Storage. Product photos are public; review photos are private and shown through links that expire after an hour, and only after approval. Photos are resized in the browser before upload. | `*_storage.sql`, `ProductEditor.tsx`, `ReviewForm.tsx` |
| 5 | Frontend hosting | Vercel, region `bom1` (Mumbai), HTTPS, security headers, self-hosted fonts. | `vercel.json`, `next.config.ts`, `src/proxy.ts` |
| 6 | Source control | GitHub: protected `main`, CI on every push, CodeQL, gitleaks, Dependabot, CODEOWNERS, approved DB migrations. | `.github/` |
| 7 | Payment gateway | Cashfree PG: Create Order (amount from the database, `payment_methods` limited to UPI or cards/net banking) → Cashfree popup checkout → server re-checks *Get Payments for an Order*. Signed webhook as the source of truth; idempotent. Gateway fee estimated from Store settings. Retrying re-opens the same held order instead of creating another. | `src/lib/cashfree.ts`, `src/lib/payments.ts`, `api/webhooks/cashfree` |
| 8 | WhatsApp | Cloud API templates for confirmed, shipped, delivered. Opt-in at sign-in and in the account page; STOP opts out. Signed webhooks. | `src/lib/whatsapp.ts`, `api/webhooks/whatsapp` |
| 9 | Shipping | Shiprocket: create order → assign AWB → request pickup, from one button. Tracking webhook moves orders to shipped / out for delivery / delivered / RTO. | `src/lib/shiprocket.ts`, `api/webhooks/courier` |
| 10 | Transactional email | Resend. Order confirmed, shipped, delivered (with review link). All values escaped. | `src/lib/email.ts`, `src/lib/notify.ts` |
| 11 | Analytics | GA4 with consent mode (off until accepted) + server-side purchase events (no personal data). Business numbers come from the back office reports. | `src/app/layout.tsx`, `src/lib/analytics.ts` |
| 12 | Security | See `SECURITY.md`. | everywhere |
| 13 | Discounts | Coupons: percent / fixed / free shipping; cap; minimum order and items; dates; total and per-customer limits; first order only; UPI-only or card-only; chosen categories or products; chosen customers by verified mobile; stack with UPI or not. | `coupons` table, `price_cart()`, `/admin/coupons` |
| 14 | Billing | Sales graph; monthly / yearly / custom statements with selling price, discounts, shipping fees, cost price, GST, courier cost, gateway fees, refunds and net profit; CSV per period and per order; printable PDF. | `sales_report()`, `/admin/billing` |
| 15 | Team interface | Orders board (to pack → to dispatch → on the way → delivered → returns), order page with packing slip, courier booking, notes, refunds, timeline; roles owner / manager / packer / accountant. | `/admin/orders`, `order_transitions` table |

## Order life cycle

```
pending_payment ──paid──▶ paid ──▶ packed ──(Book courier: AWB)──▶ dispatched ──▶ out_for_delivery ──▶ delivered
      │ 30 min unpaid                 │          │                      │                │                 │
      ▼                               ▼          ▼                      ▼ (RTO)          ▼ (RTO)           ▼
   expired (stock + coupon back)   cancelled  cancelled              returned ◀──────────────────── return_requested
                                       │                                 │
                                       └───────────▶ refunded ◀──────────┘   (after the refund is recorded)
```

Allowed moves and the roles that may make them live in the `order_transitions` table. Every move is written to `order_events` (the timeline) and staff moves also to `audit_log`.

## Data that never reaches the browser

Cost price, exact stock counts (shoppers only see "few left"), other customers' orders and addresses, coupon lists, payment records, webhook logs, the audit log, and every secret key.
