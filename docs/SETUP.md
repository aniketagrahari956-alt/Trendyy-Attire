# Setup: from zero to live

Do the steps in order. Use **test/sandbox keys first**, place a few test orders, then switch to live keys.
Keep every secret in a password manager. Never paste one into chat, email, screenshots or code.

## 0. Before you start

- A business email (for example `you@trendyyattire.in`) and the store's mobile number.
- For live payments: PAN, bank account, and GSTIN if you have one (Cashfree KYC).
- A domain name (for example `trendyyattire.in`) from any registrar. Turn on two-step login and the registrar lock.

## 1. GitHub (source control)

1. Create a **private** repository, for example `trendyy-attire-platform`.
2. In the unzipped folder:
   ```bash
   git init -b main && git add -A && git commit -m "Initial import"
   git remote add origin git@github.com:<you>/trendyy-attire-platform.git
   git push -u origin main
   ```
3. Settings → Branches → add a rule for `main`: require a pull request, require the **CI** check to pass, block force pushes.
4. Settings → Code security: turn on **Secret scanning**, **Push protection** and **Dependabot alerts**.
5. Edit `.github/CODEOWNERS` and put your GitHub username in place of `@YOUR-GITHUB-USERNAME`.
6. Turn on two-step login for every GitHub account that can push.

## 2. Supabase (database, sign-in, photos)

1. Create a project at supabase.com. Region: **Mumbai (ap-south-1)**. Save the database password in your password manager.
   For a real store use the Pro plan: free projects pause after a week without activity and have no daily backups.
2. Install the CLI (`npm i -g supabase`), then:
   ```bash
   supabase login
   supabase link --project-ref <your-project-id>
   supabase db push                    # creates every table, rule, policy, bucket and scheduled job
   psql "<connection string>" -f supabase/seed.sql   # or paste seed.sql into the SQL editor
   ```
3. **Auth → URL configuration**: Site URL = `https://yourdomain.in`; Redirect URLs = `https://yourdomain.in/auth/callback` and `http://localhost:3000/auth/callback`.
4. **Auth → Providers → Phone**: switch on and choose an SMS provider. In India every OTP SMS must use a DLT-registered sender ID and template:
   register on a DLT portal (Jio, Airtel, Vodafone Idea or BSNL), then use Twilio with your DLT details, or use Supabase's *Send SMS hook* with an Indian provider such as MSG91.
   OTP template example: `Your Trendyy Attire code is {{ .Code }}. Do not share it with anyone.`
5. **Auth → Providers → Google**: create an OAuth client in Google Cloud Console (type *Web*), add the redirect URL Supabase shows, paste the client ID and secret.
6. **Auth → Multi-factor**: make sure **TOTP** (authenticator app) is enabled. Staff cannot enter the back office without it.
7. **Auth → Rate limits**: keep the SMS limit low (for example 30 per hour) so nobody can run up your SMS bill.
8. **Project settings → API**: copy the URL, the `anon` key and the `service_role` key (the last one is secret).

**Make yourself the owner.** Open the shop, sign in once with your phone, then run in the SQL editor:
```sql
insert into public.staff (user_id, role)
select id, 'owner' from auth.users where phone = '91XXXXXXXXXX';   -- your number, no + sign
```
Next time you open `/admin` it asks you to set up an authenticator app.

## 3. Cashfree Payments (payment gateway)

1. Sign up at cashfree.com and complete KYC for the Payment Gateway. Start in **Test (sandbox)** mode.
2. Payment Gateway → Developers → **API keys**: generate keys. App ID → `CASHFREE_CLIENT_ID`, Secret key → `CASHFREE_CLIENT_SECRET`. Keep `NEXT_PUBLIC_CASHFREE_MODE=sandbox` while testing.
3. Developers → **Whitelisting**: add your domain (`yourdomain.in`). Cashfree's checkout does not open on domains that are not whitelisted.
4. Developers → **Webhooks** → Add: URL `https://yourdomain.in/api/webhooks/cashfree`, events *Payment* (success, failed, user dropped) and *Refund*. Cashfree signs them with your secret key; nothing else to paste.
5. Back office → **Store settings**: enter your plan's fee % for UPI and for cards / net banking (including GST), so profit reports are close. Exact fees are in Cashfree's settlement reports.
6. Refunds are issued from the Cashfree dashboard; then record them on the order in the back office.
7. To go live: switch to production keys and set `NEXT_PUBLIC_CASHFREE_MODE=production` in Vercel's Production environment, and add the webhook again in production mode.

## 4. Shiprocket (shipping)

1. Sign up and add your **pickup address**. Note its exact name (for example `Primary`) → `SHIPROCKET_PICKUP_LOCATION`.
2. Settings → API → **Create an API user** with a new email (not your login). Its email and password → `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD`.
3. Settings → API → **Webhooks**: URL `https://yourdomain.in/api/webhooks/courier` (Shiprocket refuses URLs containing "shiprocket"), token = a long random string → `SHIPROCKET_WEBHOOK_TOKEN`.
4. Recharge the Shiprocket wallet before booking couriers.

## 5. WhatsApp (order updates)

1. In Meta Business Suite, verify the business and add a WhatsApp number (it cannot be a number already used in the WhatsApp app).
2. developers.facebook.com → create an app → add **WhatsApp**. Copy the **Phone number ID** → `WHATSAPP_PHONE_NUMBER_ID`.
3. Business settings → System users → create one, give it the app, generate a **permanent token** with `whatsapp_business_messaging` → `WHATSAPP_ACCESS_TOKEN`.
4. App settings → Basic → **App secret** → `WHATSAPP_APP_SECRET`.
5. WhatsApp → Configuration → Webhook: URL `https://yourdomain.in/api/webhooks/whatsapp`, verify token = a random string (also in `WHATSAPP_VERIFY_TOKEN`), subscribe to `messages`.
6. Create and get approval for three **Utility** templates in English (`en`), with exactly these names and variables:
   - `order_confirmed`: `Hi {{1}}, your Trendyy Attire order #{{2}} for {{3}} is confirmed. We'll message you when it ships.`
   - `order_shipped`: `Your order #{{1}} is on its way with {{2}}. Track it here: {{3}}`
   - `order_delivered`: `Your order #{{1}} was delivered. Tell us how it fits: {{2}}`
   Customers only get WhatsApp messages if they ticked the opt-in. Replying STOP turns them off.

## 6. Email (Resend)

1. Sign up at resend.com, add your domain and create the DNS records it shows (SPF, DKIM). Add a DMARC record too: `v=DMARC1; p=quarantine; rua=mailto:you@yourdomain.in`.
2. Create an API key with *sending* access only → `RESEND_API_KEY`. Set `EMAIL_FROM="Trendyy Attire <orders@yourdomain.in>"`.

## 7. Analytics (Google Analytics 4)

1. Create a GA4 property and a Web data stream → Measurement ID (`G-…`) → `NEXT_PUBLIC_GA_MEASUREMENT_ID`.
2. In the stream: Measurement Protocol API secrets → create → `GA_API_SECRET`.
3. GA only switches on after a shopper accepts the cookie banner. Sales, profit and stock reports live in the back office and need no cookies.

## 8. Vercel (website hosting)

1. Import the GitHub repository at vercel.com. A store is a commercial site, so use the **Pro** plan (Hobby is for non-commercial use).
2. Settings → Environment Variables: add everything from `.env.example`. Use **test** keys for *Preview* and **live** keys only for *Production*. Mark secrets as *Sensitive*.
3. Settings → Domains: add `yourdomain.in` and `www.yourdomain.in`; follow the DNS steps. HTTPS is automatic.
4. Settings → Deployment Protection: protect Preview deployments so only your team can open them.
5. Optional: after launch, submit your domain to hstspreload.org (the header is already sent).

## 9. Database migrations from GitHub

Add repository secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD`, `SUPABASE_PROJECT_ID`, and create a GitHub environment named `production` with yourself as required reviewer.
From then on, a merged change in `supabase/migrations/` is applied to the live database only after you approve it.

## 10. Test before going live (test keys)

- [ ] Sign in with phone OTP and with Google. Sign out.
- [ ] Place a UPI order and a card order using Cashfree's sandbox test UPI IDs and test cards (listed in Cashfree's docs). Both show **Confirmed**; email and WhatsApp arrive.
- [ ] Close the payment window without paying, then press Pay again: the same order re-opens. Change the coupon and pay: the old order is released first.
- [ ] Leave an order unpaid: after 30 minutes it is released and stock comes back.
- [ ] Apply `WELCOME10`; try it again on a second order (it must be refused).
- [ ] In the back office: mark packed → Book courier → AWB appears. Use Shiprocket's test tools to send tracking updates.
- [ ] Mark one order delivered, write a review with a photo, approve it in **Reviews**.
- [ ] Billing → download both CSVs and print a statement.
- [ ] Sign in as a *packer* test account: Billing, Coupons and Staff must be hidden and blocked.

Then switch Cashfree to production keys, place one real ₹ order, refund it, and you are open.
