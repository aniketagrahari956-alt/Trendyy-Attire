# Running the store (back office guide)

Open `https://yourdomain.in/admin`, sign in with your phone or Google, then enter the 6-digit code from your authenticator app.

## Roles

| Role | Can do |
|---|---|
| Owner | Everything, including adding or removing staff and reading the activity log |
| Manager | Orders (all steps, cancel, refunds), products and stock, coupons, reviews, settings, reports |
| Packer | See orders, mark packed, book the courier, mark dispatched, add notes |
| Accountant | Reports and statements, read orders and payments |

## Daily order routine

1. **Orders → To pack.** Open the oldest order. Click **Print packing slip**, pick the items, pack, then **Mark packed**.
2. **Orders → To dispatch.** Click **Book courier (Shiprocket)**. The AWB and courier appear on the order; Shiprocket schedules the pickup. Write the AWB on the parcel label from Shiprocket.
3. When the courier picks it up, the order moves to **On the way** by itself and the customer gets an email and WhatsApp. Delivery updates arrive the same way.
4. **Orders → Need attention** lists anything unusual, such as money received after an order expired or a payment amount that did not match. Fix it, then click **Mark issue resolved**.

If Shiprocket is not connected yet, write the courier and AWB in the staff note and click **Mark dispatched**.

## Cancellations, returns and refunds

- **Cancel** (paid or packed orders only): stock goes back on sale automatically.
- **Return:** Delivered → **Return requested** → when the parcel is back, **Return received** (stock goes back).
- **Refund:** refund the payment in the Cashfree dashboard first (Payment Gateway → Transactions → the payment → Refund), then on the order enter the amount under **Record a refund**, then **Mark refunded**. Reports subtract refunds automatically.

## Products and stock

**Products & stock → Add product.** Fill name, category, label and GST rate; upload photos (first photo is the main one); add sizes with the quick buttons; type price, MRP, **cost price** and stock for each size; tick *Live in the shop*; Save.
Cost price is private and is used for profit. Stock goes down when someone places an order and comes back if they do not pay within 30 minutes.

## Coupons

**Coupons → New coupon.** Choose the type (percent, fixed ₹, free shipping) and then who can use it:
minimum order, minimum items, start and end, total uses, uses per customer, first order only, UPI-only or card-only, specific categories or products, or specific customers' mobile numbers. You can also decide whether the extra UPI discount stacks on top.
Switch a coupon off at any time from the list. The **Used** column shows how many times it has been used.

## Reviews

Text reviews from verified buyers appear immediately. Reviews with photos wait in **Reviews → Pending**: approve or reject. Reject anything with personal details, faces of other people, or unrelated content.

## Billing and statements

**Billing & reports** shows a graph of money received and net profit, and a table by day, week, month or year.
Use the buttons for a **summary CSV**, an **every-order CSV** for your accountant, or a **printable statement** (Print → Save as PDF).
Net profit = money received − refunds − GST included in kept sales − cost price of kept goods − courier cost − payment gateway fees.
Keep cost prices and courier costs up to date, or profit will look higher than it really is.

## Store settings

UPI discount %, shipping fee, free-shipping amount, the announcement bar and the homepage banner. Changes are live as soon as you save.
