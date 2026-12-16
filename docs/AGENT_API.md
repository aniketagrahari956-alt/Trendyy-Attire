# WhatsApp agent: integration contract

The website is the **system of record and the gatekeeper**. The agent is a separate service (any language, any
LLM) that decides *what to say and when*. It never talks to Meta directly and never sees a phone number:
it asks the website to send, and the database checks consent, STOP, quiet hours, the weekly cap and the
template allow-list every time.

```
 Shopper ──WhatsApp──► Meta ──webhook──► website /api/webhooks/whatsapp ──signed POST──► AGENT_WEBHOOK_URL
                                            │                                              │
                                            ▼                                              │
                              Supabase (consent, outbox, catalogue)  ◄── /api/agent/v1/* ──┘ (Bearer AGENT_API_KEY)
                                            │
                                            ▼
                        cron /api/cron/whatsapp (every minute) ──► Meta ──► Shopper
```

## 1. Set-up

| Where | Variable | Value |
|---|---|---|
| Website (Coolify) | `AGENT_API_KEY` | `openssl rand -hex 32`. The agent sends it as `Authorization: Bearer …` |
| Website (Coolify) | `AGENT_WEBHOOK_URL` | The agent's HTTPS endpoint that receives incoming messages |
| Website (Coolify) | `AGENT_WEBHOOK_SECRET` | `openssl rand -hex 32`. Signs what the website sends to the agent |
| Agent | the same three values | Keep them in the agent's own secret store, never in code |

Then, in **Admin → WhatsApp → Rules** (owner only): tick *Allow the agent to message shoppers*, list the
templates it may use, and set the personal-coupon limits. Until that box is ticked every send returns
`agent_disabled`.

Meta's webhook stays pointed at the **website** (`https://YOUR-DOMAIN/api/webhooks/whatsapp`). A WhatsApp
number can have only one webhook, and the website must see STOP messages and delivery receipts.

## 2. Calling the website

Base URL `https://YOUR-DOMAIN/api/agent/v1`, JSON in and out, `Authorization: Bearer <AGENT_API_KEY>`.
Rate limit: 300 requests per minute (HTTP 429 with `Retry-After`).

### `GET /leads?hours=48&limit=50`
Shoppers worth a personal follow-up. Only people who (a) allowed personalised suggestions, (b) opted in to
offers and did not send STOP, (c) browsed, added to bag or reached checkout in the window, (d) have **not**
paid for an order since, (e) were not messaged by a broadcast/agent in the cool-down (default 3 days), and
(f) are under the weekly promotional cap.

```json
{ "hours": 48, "leads": [{
  "user_id": "5f0c…", "first_name": "Asha", "stage": "cart",        // browsing | cart | checkout
  "last_seen": "2026-12-15T10:42:11Z", "searches": ["linen shirt"],
  "paid_orders": 2, "last_order_at": "2026-10-03T08:10:00Z",
  "can_message": true, "can_reply_free": false,                       // free-text allowed only inside 24 h of their last message
  "products": [{
    "id": "…", "name": "Mid-Wash Slim Jeans", "slug": "mid-jeans", "category": "Jeans", "badge": "price_drop",
    "price_paise": 107900, "mrp_paise": 199900, "price": "₹1,079", "mrp": "₹1,999",
    "in_stock": true, "sizes_in_stock": ["30", "32"], "url": "https://YOUR-DOMAIN/product/mid-jeans",
    "image_url": "https://…/product-images/…jpg", "views": 3, "carted": true, "last_seen": "…"
  }]
}]}
```

### `GET /customers/{user_id}`
The same context for one person (last 30 days). `404 not_found_or_no_consent` if they have not allowed
personalisation.

### `GET /products?q=linen&category=shirts&badge=trending&ids=a,b&limit=20`
Live catalogue for recommendations (same product shape as above). Never quote a price you did not get from here.

### `POST /messages` → `202 {"id": 123, "status": "queued"}`
Queue an approved **template** message (works any time, costs a Marketing message).
```json
{ "user_id": "5f0c…", "template": "cart_reminder", "language": "en",
  "params": ["Asha", "Mid-Wash Slim Jeans"], "button_param": "mid-jeans",
  "idempotency_key": "lead-5f0c-2026-12-15" }
```
`params` fill `{{1}}`, `{{2}}`… in order; new lines are turned into spaces (Meta rejects them).
`button_param` is the end of the template's URL button. Sending the same `idempotency_key` again returns the
first message (`"duplicate": true`): retry safely.

`GET /messages?id=123` → `{status: queued|sending|sent|delivered|read|failed|skipped|cancelled, error, sent_at}`.

### `POST /replies` → `202`
Free-text reply inside WhatsApp's 24-hour customer-service window (free of charge).
```json
{ "inbox_id": 981, "text": "Yes! The jeans are in stock in 32. Here's the link: …", "idempotency_key": "reply-981" }
```
Use `inbox_id` from the webhook (works for people without an account) or `user_id` for a known customer.

### `POST /coupons` → `201 {"code": "TA4F2A91C0", "percent": 10, "ends_at": "…", "existing": false}`
```json
{ "user_id": "5f0c…", "percent": 10, "valid_hours": 48 }
```
One-time code, locked to that customer's verified phone, capped by the owner's limits (max %, max ₹, max
hours). If they already have an unused agent code, that one is returned (`"existing": true`).

### Policy answers (HTTP 422) — not errors, just "don't"

| `error` | Meaning | What the agent should do |
|---|---|---|
| `no_consent` | Not opted in to offers / personalisation, or sent STOP | Drop the lead |
| `weekly_cap_reached` | Already got the weekly maximum | Try next week |
| `template_not_allowed` | Template not on the owner's allow-list | Use an allowed one |
| `outside_24h_window` | Free text only within 24 h of their last message | Use a template instead |
| `customer_sent_stop` | They opted out | Never contact again |
| `percent_too_high` | Over the owner's coupon limit | Offer less |
| `agent_disabled` (503) | Owner switched the agent off | Pause everything |

## 3. What the website sends the agent

For every new incoming WhatsApp message (STOP/START already handled):

```
POST AGENT_WEBHOOK_URL
X-Trendyy-Timestamp: 1765795331
X-Trendyy-Signature: sha256=<hex HMAC-SHA256(AGENT_WEBHOOK_SECRET, "<timestamp>.<raw body>")>

{ "event": "message.received", "inbox_id": 981, "user_id": "5f0c…" | null, "first_name": "Asha" | null,
  "type": "text", "text": "Do you have this in XL?", "command": null | "stop" | "start",
  "in_reply_to_wa_id": "wamid…" | null, "received_at": "…", "sent_at": "…" }
```

Verify before trusting it (Node example):

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
export function verify(rawBody, ts, sig, secret) {
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;           // reject replays older than 5 min
  const expected = 'sha256=' + createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');
  return sig?.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}
```
Answer `200` quickly and do the thinking afterwards; the website does not retry.

## 4. A sensible agent loop

1. Every 30–60 minutes (09:00–20:00 IST): `GET /leads?hours=24`.
2. For each lead pick one action: `checkout`/`cart` → `cart_reminder`; `browsing` with 2+ views → `browse_followup`;
   a repeat customer who stalled at checkout → maybe `personal_offer` with a small `POST /coupons`.
3. `POST /messages` with an idempotency key like `lead-<user_id>-<date>`.
4. On `message.received`: answer questions with `POST /replies` using facts from `GET /products`
   (stock, sizes, price). Hand anything about refunds, complaints or order problems to a human.
5. Never message the same person twice in the cool-down; the website enforces it anyway.

## 5. Guarantees the website keeps (so the agent can't break them)

- No phone numbers, emails or addresses ever leave the website through this API.
- Promotional messages only with opt-in; never after STOP; none between 21:00 and 09:00 IST (configurable);
  at most N per person per week (default 2).
- Every send is logged in `wa_outbox` with its delivery status; the owner sees it in Admin → WhatsApp.
- Coupons are personal, one-time, time-limited and capped by the owner.
