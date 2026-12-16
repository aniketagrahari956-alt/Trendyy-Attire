# Growth features: themes, dynamic pricing, WhatsApp

Three features added in December 2026. All three are switched **off** (or in draft) until the owner turns them on.

| Feature | Where in the back office | Who can use it |
|---|---|---|
| Seasonal & festival themes | Admin → Themes & festivals | Owner, manager |
| Dynamic pricing (top 5 / bottom 10) | Admin → Dynamic pricing | Owner, manager (accountant can view) |
| WhatsApp bills, broadcasts, alerts, agent | Admin → WhatsApp; order page → “Send bill on WhatsApp” | Owner, manager (packer can send bills) |
| Details printed on GST bills | Admin → Store settings → Details on your bills | Owner |

## 1. Seasonal and festival themes

A **theme** (database table `campaigns`) re-skins the shop for a date range:

- **Colours**: nine colour tokens; pick three (background, text, accent) and the rest are worked out. A theme
  must pass contrast checks (text 7:1, muted text and button text 4.5:1, light background) before it can be scheduled.
- **Decoration**: a thin CSS strip under the announcement bar (diya lights, rangoli, Holi colours, crescent & stars,
  snow, sun, rain, petals, leaves, stars, confetti). No images, so the page stays fast.
- **Homepage banner and announcement**: any field left empty falls back to Store settings.
- **Collection page** at `/collections/<slug>`: hand-picked products first, then whole categories. It appears as a
  row on the homepage and (optionally) in the top menu.

Sixteen ready-made looks are included: Linen, Summer, Monsoon, Winter, Wedding season, Diwali, Navratri & Durga Puja,
Holi, Eid, Christmas & New Year, Raksha Bandhan, Pongal/Onam/Lohri/Baisakhi, Independence & Republic Day, New Year,
Valentine's Day, End of season sale. A **Christmas & New Year 2026** draft is already created: add products,
then press **Schedule**.

**How a theme goes live:** Save → *Save & preview shop* (only your browser sees it, for 2 hours) → *Schedule* on the
list. It switches on and off by itself at its dates (India time). If two scheduled themes overlap, the higher
priority wins. Festival dates that follow the lunar calendar (Diwali, Holi, Eid…) change every year, so set the
dates yourself each time.

## 2. Dynamic pricing

Runs every **Monday 03:00 IST** (Supabase pg_cron) once switched on, or on demand with *Work out suggestions now*.

| Bucket | Rule |
|---|---|
| Top sellers (default 5) | Badge **Trending** + homepage “Trending now” row. Optional rise of 0–10%, never above MRP (selling above MRP is illegal). Default 0%: raising prices on what sells does not increase orders. |
| Slow sellers (default 10) | Discount starts at 10%, grows 5% each week the product stays slow, stops at 30%. **Never below cost + 30%** (configurable), so the UPI 5% and coupons still leave a margin. Products with no cost price saved are never discounted. Badge **Price drop** only while the lower price is live. |

- **Suggest mode** (default): changes wait for *Approve*. **Auto mode**: applied immediately.
- Products newer than 21 days and products with fewer than 3 pieces are ignored; *Never auto-price* locks a product.
- Typing a price on a product always wins: the engine forgets that size, and its typed price becomes the normal price.
- Switching dynamic pricing off puts every price back to normal at once.
- Everyone sees the same price; prices are never personalised per shopper. Every change is in `price_history`.

## 3. WhatsApp

### 3.1 Templates to create in Meta
Meta → WhatsApp Manager → Message templates. Exact names, language **English**. The full texts are listed in
Admin → WhatsApp → *Templates to create in Meta* (source: `src/lib/wa-templates.ts`).

| Template | Category | Sent |
|---|---|---|
| `order_confirmed` | Utility | Automatically on payment, with a **View bill** button |
| `order_shipped`, `order_delivered` | Utility | Automatically |
| `order_invoice` | Utility | “Send bill on WhatsApp” on an order |
| `back_in_stock` | Marketing | Automatically when a size someone asked about is restocked |
| `new_arrival` | Marketing | “Announce a new arrival”, or automatically on first publish if switched on |
| `festive_offer`, `catalogue_update` | Marketing | Broadcasts |
| `cart_reminder`, `browse_followup`, `personal_offer` | Marketing | Only by the agent |

> Note: the `order_confirmed` text gained a URL button. If you already created it in Meta without the button,
> create the new version (Meta does not allow adding a variable button to an approved template without re-review).

### 3.2 Bills on WhatsApp
Every paid order gets a GST invoice number, consecutive per financial year: `TA/26-27/000001` (16 characters max, as
GST requires). The bill page is `/invoice/<order number>`. Links sent on WhatsApp/email carry a signature
(`LINK_SIGNING_SECRET`), so the customer opens it without signing in and nobody can open someone else's bill.
Same state as yours → CGST + SGST; other states → IGST. Delivery is taxed at the main item's rate. Fill in
**Details on your bills** first, and ask your CA to check one bill before launch (credit notes for returns are not
generated automatically).

### 3.3 Broadcasts, alerts and the rules
- **Who can receive promotions:** only customers who ticked *Offers, new drops and restock alerts* and have not
  replied STOP. Replying **STOP** blocks all WhatsApp messages and cancels anything queued; **START** turns them back on.
  Every consent change is recorded in `consent_events` (time + source) as proof of consent.
- **Limits:** at most 2 promotional messages per person per week (configurable), none between 21:00 and 09:00 IST.
  Restock alerts the customer asked for do not count towards the weekly limit.
- **Audiences:** everyone opted in · bought from categories · bought or browsed categories recently · asked about or
  browsed products · no order for N days · browsed recently but did not buy.
- **Cost:** Meta charges per delivered message (India, before GST: marketing roughly ₹0.86–1.09, utility roughly
  ₹0.12–0.15 in 2026). The broadcast screen shows an estimate before sending. Check Meta's current rate card.

### 3.4 Browsing signals (for personalisation)
Product views, add-to-bag, checkout and searches are stored in `shopper_events` **only** if the shopper clicked
*Allow* on the cookie banner, or ticked *Suggest products based on what I browse* in their account. Browsing done
before signing in is attached to the account on the next visit. Switching the setting off deletes that person's
history; everything is deleted after 90 days anyway.

### 3.5 The agent
Built separately; the contract is in [`AGENT_API.md`](AGENT_API.md).

## 4. Cron jobs on the Oracle VM

Supabase runs the weekly pricing job itself. WhatsApp sending needs the Meta token, so it runs on the website.
SSH into the VM and keep the secret out of the crontab line:

```bash
sudo install -d -m 700 /etc/trendyy
echo 'CRON_SECRET=<same value as in Coolify>' | sudo tee /etc/trendyy/cron.env > /dev/null
sudo chmod 600 /etc/trendyy/cron.env
sudo crontab -e
```
```cron
# Send queued WhatsApp messages every minute
* * * * * . /etc/trendyy/cron.env && curl -fsS -m 55 -H "Authorization: Bearer $CRON_SECRET" https://YOUR-DOMAIN/api/cron/whatsapp > /dev/null 2>&1
# Backup for releasing unpaid orders (pg_cron already does this)
*/5 * * * * . /etc/trendyy/cron.env && curl -fsS -m 30 -H "Authorization: Bearer $CRON_SECRET" https://YOUR-DOMAIN/api/cron/expire > /dev/null 2>&1
```

## 5. New environment variables (Coolify → Environment Variables)

| Variable | Needed for | How to make it |
|---|---|---|
| `LINK_SIGNING_SECRET` | Bill links that open without sign-in | `openssl rand -hex 32` |
| `AGENT_API_KEY` | The WhatsApp agent calling the website | `openssl rand -hex 32` |
| `AGENT_WEBHOOK_URL` | Forwarding incoming WhatsApp messages to the agent | The agent's https URL |
| `AGENT_WEBHOOK_SECRET` | Signing those forwards | `openssl rand -hex 32` |

All four are optional: without them bills open after sign-in, and the agent API answers `503`.

## 6. Launch checklist

- [ ] Run the four new migrations (`supabase db push`), then confirm `select * from cron.job` lists `weekly-dynamic-pricing`.
- [ ] Store settings → Details on your bills (legal name, GSTIN, address, state).
- [ ] Create the WhatsApp templates; wait for approval; send yourself a test order.
- [ ] Add the WhatsApp cron line; place a test order and check Admin → WhatsApp shows it as *sent → delivered*.
- [ ] Save cost prices on products before switching dynamic pricing on; run it in *Suggest* mode for the first month.
- [ ] Preview the Christmas theme, add products, schedule it.
