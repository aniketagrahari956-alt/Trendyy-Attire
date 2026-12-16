# Trendyy Attire — store platform

The complete online store for Trendyy Attire: shop, checkout, customer accounts, reviews and a back office for the team.

| Part | What it uses |
|---|---|
| Website and back office | Next.js 16 (App Router), React 19, TypeScript, hosted on Vercel (Mumbai region) |
| Database, sign-in, file storage | Supabase: Postgres with row-level security, phone OTP and Google sign-in, Storage |
| Payments | Cashfree Payments (UPI, cards, net banking). UPI gets an extra 5% off |
| Shipping | Shiprocket: courier booking, AWB, pickup, tracking webhooks |
| Messages | WhatsApp Cloud API (templates) and Resend (email) |
| Analytics | Google Analytics 4 (consent first) plus server-side purchase events and in-house sales reports |
| Source control | GitHub with CI, CodeQL, secret scanning, Dependabot and migration deploys |

## Start here

1. **[docs/SETUP.md](docs/SETUP.md)**: create the accounts and go live, step by step (about 2–3 hours the first time).
2. **[docs/OPERATIONS.md](docs/OPERATIONS.md)**: how the team packs, ships, refunds, runs coupons and downloads statements.
3. **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**: how the parts fit together.
4. **[docs/SECURITY.md](docs/SECURITY.md)**: the security design and the pre-launch checklist.
5. **[docs/RESEARCH.md](docs/RESEARCH.md)**: what was learned from Medusa, Saleor and Next.js Commerce.
6. **[docs/GROWTH.md](docs/GROWTH.md)**: festival themes, dynamic pricing, WhatsApp bills/broadcasts/alerts, and the cron line for WhatsApp.
7. **[docs/AGENT_API.md](docs/AGENT_API.md)**: the contract for the separately-built WhatsApp agent.

## Run it on your computer

```bash
npm ci
cp .env.example .env.local      # fill in your Supabase keys and Cashfree sandbox keys
npm run dev                     # http://localhost:3000
```

## Checks (also run on every GitHub push)

```bash
npm run typecheck   # TypeScript
npm run lint        # code rules, including "no raw HTML"
npm test            # unit tests (money, CSV, signatures, validation)
npm run test:sql    # 20 database tests: prices, coupons, stock, permissions, billing
npm run build
```

## Folder map

```
supabase/migrations/   database: tables, business rules, security policies, storage, scheduled jobs
supabase/seed.sql      the 20 starter products, categories and a WELCOME10 coupon
supabase/tests/        database tests that run without Docker
src/proxy.ts           runs before every page: session refresh and security headers
src/app/(shop)/        storefront: home, shop, product, bag, checkout, login, account, reviews
src/app/admin/         back office: orders, products, coupons, reviews, billing, settings, staff
src/app/api/webhooks/  Cashfree, courier (Shiprocket) and WhatsApp webhooks
src/lib/               payments, shipping, messages, auth helpers, validation
```
