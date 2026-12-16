# What we learned from three open-source stores

Three well-regarded open-source commerce codebases were cloned and read (December 2026) before this platform was written.
Nothing was copied; the platform is a new structure that borrows ideas.

| | Next.js Commerce (`vercel/commerce`) | Medusa (`medusajs/medusa`) | Saleor (`saleor/saleor`) |
|---|---|---|---|
| What it is | Storefront template (Shopify does the backend) | Full commerce engine in TypeScript/Node, MIT | Full commerce engine in Python/Django + GraphQL, BSD |
| Best at | Fast server-rendered pages, server actions for the cart, cache tags, image allow-lists, SEO (sitemap, robots, OG) | Modular commerce: orders with versions and change logs, workflows made of validated steps, promotions with rules and budgets | Mature discount (voucher) rules, fine-grained staff permissions, order status model, signed webhooks |
| Weak spots we avoided | Webhook secret sent in the URL and compared with `!==` (not constant-time); returns 200 with an error body | Needs its own server, Redis and admin hosting, which is heavy for a new store | Large Python stack; more than a small team needs |

## Ideas taken, and how they were adapted

**From Next.js Commerce**
- Server components for every page, server actions for the bag; the bag cookie holds only ids and quantities.
- `next/image` with an allow-list of image hosts; sitemap, robots and product JSON-LD.
- *Changed:* webhook secrets travel in headers and are compared in constant time.

**From Medusa**
- Orders carry a `version`, and every change is written to an event log (our `order_events` timeline).
- Business steps are guarded ("throw if order is cancelled") before they run; here those guards live in Postgres functions so no client can skip them.
- Promotion rules with operators, targets (order, items, shipping) and budgets became our coupon fields: categories/products, min order, min items, total and per-customer limits.
- Separate public `id` and human `display_id`; here `orders.number` starts at 10001.

**From Saleor**
- Voucher checks: minimum spend, minimum quantity, once per customer, usage limit, date window. Atomic `used = used + 1` and releasing a use when an order is cancelled.
- Order statuses (unconfirmed/unfulfilled/fulfilled/returned/expired) became our India-specific flow: pending payment → paid → packed → dispatched → out for delivery → delivered, plus returns and RTO.
- Permissions per area (orders, discounts, products) became four staff roles enforced in the database.

## What is new here

- Money, stock and coupons are decided in one SQL function used for both the quote and the order, and covered by database tests that run without Docker.
- Staff security is enforced in the database (role **and** two-step sign-in level), not just in pages.
- India specifics: UPI-first checkout with a UPI-only discount that is verified against the actual payment method, Shiprocket, WhatsApp templates, GST inside prices, the April–March financial year in reports, DPDP-style consent.
