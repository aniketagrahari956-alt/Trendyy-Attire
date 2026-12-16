// Runs every migration in an in-memory Postgres (PGlite) and checks prices, stock, coupons,
// permissions and row-level security from the point of view of each kind of user.
// Usage: npm run test:sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const here = dirname(fileURLToPath(import.meta.url));
const migDir = join(here, '..', 'migrations');
const db = new PGlite();

let passed = 0;
const results = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    results.push(`  ✓ ${name}`);
  } catch (e) {
    results.push(`  ✗ ${name}\n      ${e.message}`);
    process.exitCode = 1;
  }
}

const U = {
  asha: '11111111-1111-4111-8111-111111111111',
  ravi: '22222222-2222-4222-8222-222222222222',
  owner: '33333333-3333-4333-8333-333333333333',
  packer: '44444444-4444-4444-8444-444444444444',
  accountant: '55555555-5555-4555-8555-555555555555',
};

// Run one statement as a given role / user, inside a transaction so settings do not leak.
async function as(who, sql, params = [], aal = 'aal1') {
  const role = who === 'anon' ? 'anon' : who === 'service' ? 'service_role' : 'authenticated';
  const claims = who === 'anon' || who === 'service' ? '' : JSON.stringify({ sub: U[who], role, aal });
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims]);
    await tx.query(`set local role ${role}`);
    return tx.query(sql, params);
  });
}
const one = async (...a) => (await as(...a)).rows[0];
async function rejects(promise, re) {
  try {
    await promise;
  } catch (e) {
    if (re && !re.test(e.message)) throw new Error(`Wrong error: ${e.message}`);
    return;
  }
  throw new Error('Expected an error, but the call succeeded');
}

// ── Set up ──
await db.exec(readFileSync(join(here, 'supabase-stubs.sql'), 'utf8'));
// pg_cron is not available in PGlite; the cron file only schedules a function that is tested directly.
for (const f of readdirSync(migDir).filter((f) => f.endsWith('.sql') && !f.endsWith('_cron.sql')).sort()) {
  await db.exec(readFileSync(join(migDir, f), 'utf8'));
}

await db.exec(`
  insert into auth.users (id, phone, raw_user_meta_data) values
    ('${U.asha}', '919876543210', '{"full_name":"Asha Verma"}'),
    ('${U.ravi}', '919812345678', '{"full_name":"Ravi"}'),
    ('${U.owner}', '919800000001', '{}'),
    ('${U.packer}', '919800000002', '{}'),
    ('${U.accountant}', '919800000003', '{}');
  insert into public.staff (user_id, role) values ('${U.owner}', 'owner'), ('${U.packer}', 'packer'), ('${U.accountant}', 'accountant');
  insert into public.settings (key, value) values ('store', '{"upi_discount_pct":5,"shipping_fee_paise":7900,"free_shipping_min_paise":99900}');
  insert into public.categories (id, slug, name, grp) values
    ('aaaaaaaa-0000-4000-8000-000000000001', 'hoodies', 'Hoodies', 'top'),
    ('aaaaaaaa-0000-4000-8000-000000000002', 'jeans', 'Jeans', 'bottom');
  insert into public.products (id, slug, name, category_id, active, tag) values
    ('bbbbbbbb-0000-4000-8000-000000000001', 'sand-hoodie', 'Sand Oversized Hoodie', 'aaaaaaaa-0000-4000-8000-000000000001', true, 'best'),
    ('bbbbbbbb-0000-4000-8000-000000000002', 'mid-jeans', 'Mid-Wash Slim Jeans', 'aaaaaaaa-0000-4000-8000-000000000002', true, null),
    ('bbbbbbbb-0000-4000-8000-000000000003', 'secret-drop', 'Hidden Draft', 'aaaaaaaa-0000-4000-8000-000000000001', false, null),
    ('bbbbbbbb-0000-4000-8000-000000000004', 'ss-hoodie', 'Short-Sleeve Hoodie', 'aaaaaaaa-0000-4000-8000-000000000001', true, 'soon');
  insert into public.variants (id, product_id, sku, size, color_name, price_paise, mrp_paise, stock) values
    ('cccccccc-0000-4000-8000-000000000001', 'bbbbbbbb-0000-4000-8000-000000000001', 'HOOD-SAND-M', 'M', 'Beige', 129900, 199900, 5),
    ('cccccccc-0000-4000-8000-000000000002', 'bbbbbbbb-0000-4000-8000-000000000002', 'JEAN-MID-32', '32', 'Blue', 119900, 199900, 1),
    ('cccccccc-0000-4000-8000-000000000003', 'bbbbbbbb-0000-4000-8000-000000000001', 'HOOD-SAND-S', 'S', 'Beige', 49900, 79900, 10),
    ('cccccccc-0000-4000-8000-000000000004', 'bbbbbbbb-0000-4000-8000-000000000004', 'HOOD-SS-M', 'M', 'Black', 89900, 149900, 3);
  insert into public.variant_costs (variant_id, cost_paise) values
    ('cccccccc-0000-4000-8000-000000000001', 52000), ('cccccccc-0000-4000-8000-000000000002', 48000), ('cccccccc-0000-4000-8000-000000000003', 20000);
  insert into public.coupons (code, kind, value, max_discount_paise, min_order_paise, per_customer_limit, description) values
    ('WELCOME10', 'percent', 10, 20000, 50000, 1, '10% off your first order');
  insert into public.coupons (code, kind, value, usage_limit, combine_with_upi) values ('ONLYONE', 'fixed', 10000, 1, false);
  insert into public.coupons (code, kind, value, category_ids) values ('JEANS15', 'percent', 15, '{aaaaaaaa-0000-4000-8000-000000000002}');
  insert into public.coupons (code, kind, value, allowed_phones) values ('VIPRAVI', 'percent', 20, '{9812345678}');
  insert into public.coupons (code, kind, value, ends_at, starts_at) values ('OLDSALE', 'percent', 20, now() - interval '1 day', now() - interval '10 days');
`);

const HOOD_M = 'cccccccc-0000-4000-8000-000000000001';
const JEANS = 'cccccccc-0000-4000-8000-000000000002';
const HOOD_S = 'cccccccc-0000-4000-8000-000000000003';
const SOON = 'cccccccc-0000-4000-8000-000000000004';
const cart = (...pairs) => JSON.stringify(pairs.map(([variant_id, qty]) => ({ variant_id, qty })));

// ── Tests ──
await test('sign-up creates a profile with +91 phone', async () => {
  const r = await db.query(`select phone, full_name from public.profiles where id = $1`, [U.asha]);
  assert.equal(r.rows[0].phone, '+919876543210');
  assert.equal(r.rows[0].full_name, 'Asha Verma');
});

await test('shoppers see live products only, never drafts, cost price or coupons', async () => {
  const p = await as('anon', `select slug from public.products order by slug`);
  assert.deepEqual(p.rows.map((r) => r.slug), ['mid-jeans', 'sand-hoodie', 'ss-hoodie']);
  assert.equal((await as('anon', `select * from public.variant_costs`)).rows.length, 0);
  assert.equal((await as('asha', `select * from public.coupons`)).rows.length, 0);
  assert.equal((await as('asha', `select * from public.staff`)).rows.length, 0);
});

await test('quote: UPI gets 5% off, shipping free over ₹999, no cost price leaks', async () => {
  const q = (await one('anon', `select public.quote_cart($1::jsonb, null, 'upi') q`, [cart([HOOD_M, 1])])).q;
  assert.equal(q.items_subtotal_paise, 129900);
  assert.equal(q.upi_discount_paise, 6495); // 5% of 1299.00
  assert.equal(q.shipping_fee_paise, 0);
  assert.equal(q.total_paise, 129900 - 6495);
  assert.equal(q.cost_paise, undefined);
  assert.equal(q.lines[0].unit_cost_paise, undefined);
  assert.equal(q.lines[0].stock, undefined);
});

await test('quote: card has no UPI discount; small orders pay ₹79 shipping', async () => {
  const q = (await one('anon', `select public.quote_cart($1::jsonb, null, 'card') q`, [cart([HOOD_S, 1])])).q;
  assert.equal(q.upi_discount_paise, 0);
  assert.equal(q.shipping_fee_paise, 7900);
  assert.equal(q.total_paise, 49900 + 7900);
});

await test('quote: coming-soon and over-stock items are refused', async () => {
  const q = (await one('anon', `select public.quote_cart($1::jsonb, null, 'upi') q`, [cart([SOON, 1], [JEANS, 3])])).q;
  assert.equal(q.errors.length, 2);
  assert.match(q.errors.join(' '), /not on sale yet/);
  assert.match(q.errors.join(' '), /Only 1 left/);
});

await test('coupon: percent with cap, then UPI on the reduced amount', async () => {
  const q = (await one('asha', `select public.quote_cart($1::jsonb, 'welcome10', 'upi') q`, [cart([HOOD_M, 2])])).q;
  assert.equal(q.coupon.ok, true);
  assert.equal(q.coupon_discount_paise, 20000); // 10% of 2598 = 259.80, capped at ₹200
  assert.equal(q.upi_discount_paise, Math.floor((259800 - 20000) * 0.05));
});

await test('coupon eligibility: category-only, expired, phone-restricted, signed-out', async () => {
  const j = (await one('asha', `select public.quote_cart($1::jsonb, 'JEANS15', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.match(j.coupon.error, /does not apply/);
  const j2 = (await one('asha', `select public.quote_cart($1::jsonb, 'JEANS15', 'card') q`, [cart([HOOD_M, 1], [JEANS, 1])])).q;
  assert.equal(j2.coupon_discount_paise, Math.floor(119900 * 0.15));
  const old = (await one('asha', `select public.quote_cart($1::jsonb, 'OLDSALE', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.match(old.coupon.error, /expired/);
  const vipA = (await one('asha', `select public.quote_cart($1::jsonb, 'VIPRAVI', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.match(vipA.coupon.error, /not available on your account/);
  await rejects(as('asha', `update public.profiles set phone = '+919812345678' where id = $1`, [U.asha]), /permission denied/);
  const vipA2 = (await one('asha', `select public.quote_cart($1::jsonb, 'VIPRAVI', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.match(vipA2.coupon.error, /not available on your account/);
  const vipR = (await one('ravi', `select public.quote_cart($1::jsonb, 'VIPRAVI', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.equal(vipR.coupon.ok, true);
  const anon = (await one('anon', `select public.quote_cart($1::jsonb, 'WELCOME10', 'card') q`, [cart([HOOD_M, 1])])).q;
  assert.match(anon.coupon.error, /Sign in/);
});

await test('coupon minimum order is enforced', async () => {
  const q = (await one('asha', `select public.quote_cart($1::jsonb, 'WELCOME10', 'upi') q`, [cart([HOOD_S, 1])])).q;
  assert.match(q.coupon.error, /Add items worth ₹1 more/);
});

let ashaAddr, order1;
await test('customer can save an address and place an order; stock is held', async () => {
  ashaAddr = (await one('asha', `insert into public.addresses (name, phone, line1, city, state, pincode, is_default)
     values ('Asha Verma', '9876543210', '12 MG Road', 'Bengaluru', 'Karnataka', '560001', true) returning id`)).id;
  const r = (await one('asha', `select public.place_order($1::jsonb, $2, 'upi', 'WELCOME10', 'asha@example.com') r`, [cart([HOOD_M, 2]), ashaAddr])).r;
  order1 = r.order_id;
  assert.equal(r.number, 10001);
  assert.equal(r.total_paise, 259800 - 20000 - Math.floor(239800 * 0.05));
  const stock = (await db.query(`select stock from public.variants where id = $1`, [HOOD_M])).rows[0].stock;
  assert.equal(stock, 3);
  const used = (await db.query(`select used_count from public.coupons where code = 'WELCOME10'`)).rows[0].used_count;
  assert.equal(used, 1);
  const items = (await db.query(`select sum(line_total_paise)::int t, sum(coupon_share_paise + upi_share_paise)::int d from public.order_items where order_id = $1`, [order1])).rows[0];
  assert.equal(items.t + items.d, 259800);
});

await test('the same customer cannot reuse a one-per-customer coupon', async () => {
  await rejects(as('asha', `select public.place_order($1::jsonb, $2, 'upi', 'WELCOME10')`, [cart([HOOD_M, 1]), ashaAddr]), /already used/);
});

await test('customers cannot change prices, statuses or other people\'s data', async () => {
  const upd = await as('asha', `update public.orders set status = 'paid', total_paise = 100 where id = $1`, [order1]);
  assert.equal(upd.affectedRows ?? 0, 0);
  const st = (await db.query(`select status, total_paise from public.orders where id = $1`, [order1])).rows[0];
  assert.equal(st.status, 'pending_payment');
  await rejects(as('asha', `insert into public.orders (user_id, payment_method, contact_name, contact_phone, ship_to, items_mrp_paise, items_subtotal_paise, total_paise)
     values ($1, 'upi', 'x', 'x', '{}', 1, 1, 100)`, [U.asha]));
  const v = await as('asha', `update public.variants set price_paise = 100 where id = $1`, [HOOD_M]);
  assert.equal(v.affectedRows ?? 0, 0);
  await rejects(as('asha', `select public.mark_order_paid('x', 'y', 1, 'upi')`), /permission denied/);
  await rejects(as('asha', `select public.price_cart('[]'::jsonb, null, 'upi', $1)`, [U.ravi]), /permission denied/);
  assert.equal((await as('ravi', `select * from public.orders`)).rows.length, 0);
  assert.equal((await as('ravi', `select * from public.addresses`)).rows.length, 0);
  assert.equal((await as('asha', `select * from public.orders`)).rows.length, 1);
});

await test('payment: wrong amount is flagged, right amount marks paid, retries are harmless', async () => {
  await as('service', `select public.attach_gateway_order($1, 'TA-10001')`, [order1]);
  const total = (await db.query(`select total_paise from public.orders where id = $1`, [order1])).rows[0].total_paise;
  const bad = (await one('service', `select public.mark_order_paid('TA-10001', '5114910634570', 100, 'upi') r`)).r;
  assert.equal(bad.flagged, 'amount_mismatch');
  const ok = (await one('service', `select public.mark_order_paid('TA-10001', '5114910634577', $1, 'upi', 3000, 540) r`, [total])).r;
  assert.equal(ok.status, 'paid');
  const again = (await one('service', `select public.mark_order_paid('TA-10001', '5114910634577', $1, 'upi') r`, [total])).r;
  assert.equal(again.duplicate, true);
  const conf = (await db.query(`select status from public.coupon_redemptions where order_id = $1`, [order1])).rows[0].status;
  assert.equal(conf, 'confirmed');
});

await test('staff actions need two-step login (aal2) and the right role', async () => {
  await rejects(as('owner', `select public.staff_transition($1, 'packed')`, [order1], 'aal1'), /Not allowed/);
  await rejects(as('accountant', `select public.staff_transition($1, 'packed')`, [order1], 'aal2'), /Not allowed/);
  await rejects(as('asha', `select public.staff_transition($1, 'packed')`, [order1], 'aal2'), /Not allowed/);
  const r = (await one('packer', `select public.staff_transition($1, 'packed', 'Packed in brown box', 2) r`, [order1], 'aal2')).r;
  assert.equal(r.status, 'packed');
  await rejects(as('packer', `select public.staff_transition($1, 'cancelled')`, [order1], 'aal2'), /Not allowed/);
  await rejects(as('owner', `select public.staff_transition($1, 'delivered')`, [order1], 'aal2'), /cannot be moved/);
  await rejects(as('owner', `select public.staff_transition($1, 'dispatched', null, 1)`, [order1], 'aal2'), /changed by someone else/);
  assert.equal((await as('packer', `select * from public.orders`, [], 'aal2')).rows.length, 1);
  assert.equal((await as('packer', `select * from public.orders`, [], 'aal1')).rows.length, 0);
});

await test('courier updates move the order forward and ignore impossible jumps', async () => {
  await as('service', `select public.record_shipment($1, 'SR1', 'SH1', 'Delhivery', 'AWB123', 'https://track.example/AWB123', 6500)`, [order1]);
  await one('packer', `select public.staff_transition($1, 'dispatched') r`, [order1], 'aal2');
  assert.equal((await one('service', `select public.courier_status('AWB123', 'pending_payment', 'weird') r`)).r, 'ignored');
  assert.equal((await one('service', `select public.courier_status('AWB123', 'out_for_delivery', 'Out for delivery') r`)).r, 'moved');
  assert.equal((await one('service', `select public.courier_status('AWB123', 'delivered', 'Delivered') r`)).r, 'moved');
});

await test('reviews: verified buyers only, photos wait for approval, one per item', async () => {
  const item = (await db.query(`select id from public.order_items where order_id = $1`, [order1])).rows[0].id;
  await rejects(as('ravi', `select public.submit_review($1, 5, 'Great', 'Lovely hoodie, warm.')`, [item]), /Only customers who bought/);
  await rejects(as('asha', `select public.submit_review($1, 5, 'Great', 'Lovely hoodie, warm.', 'true', array['someone-else/x.jpg'])`, [item]), /Photo upload was not valid/);
  const r = (await one('asha', `select public.submit_review($1, 4, 'Soft and warm', 'Lovely hoodie, a little long.', 'large') r`, [item])).r;
  assert.equal(r.status, 'published');
  await rejects(as('asha', `select public.submit_review($1, 5, 'Again', 'Second review attempt')`, [item]), /already reviewed/);
  const pub = (await as('anon', `select display_name, rating from public.reviews`)).rows;
  assert.deepEqual(pub, [{ display_name: 'Asha V.', rating: 4 }]);
  assert.equal((await one('ravi', `select public.vote_review_helpful($1) n`, [r.id])).n, 1);
  assert.equal((await one('ravi', `select public.vote_review_helpful($1) n`, [r.id])).n, 1);
  const pr = await one('anon', `select average, total, fit_large from public.product_ratings`);
  assert.equal(Number(pr.average), 4);
  assert.equal(pr.fit_large, 1);
});

await test('last piece: the second buyer is told it sold out', async () => {
  const raviAddr = (await one('ravi', `insert into public.addresses (name, phone, line1, city, state, pincode)
     values ('Ravi K', '9812345678', '4 Park St', 'Kolkata', 'West Bengal', '700016') returning id`)).id;
  await one('ravi', `select public.place_order($1::jsonb, $2, 'card', 'ONLYONE') r`, [cart([JEANS, 1]), raviAddr]);
  await rejects(as('asha', `select public.place_order($1::jsonb, $2, 'card')`, [cart([JEANS, 1]), ashaAddr]), /sold out/);
  await rejects(as('asha', `select public.place_order($1::jsonb, $2, 'card', 'ONLYONE')`, [cart([HOOD_S, 1]), ashaAddr]), /fully used/);
});

await test('a customer can release only their own held checkout', async () => {
  const held = (await one('asha', `select public.place_order($1::jsonb, $2, 'card') r`, [cart([HOOD_S, 2]), ashaAddr])).r;
  const before = (await db.query(`select stock from public.variants where id = $1`, [HOOD_S])).rows[0].stock;
  assert.equal((await one('ravi', `select public.release_my_pending_order($1) ok`, [held.number])).ok, false);
  assert.equal((await one('asha', `select public.release_my_pending_order($1) ok`, [held.number])).ok, true);
  assert.equal((await db.query(`select stock from public.variants where id = $1`, [HOOD_S])).rows[0].stock, before + 2);
  assert.equal((await one('asha', `select public.release_my_pending_order($1) ok`, [held.number])).ok, false);
});

await test('unpaid orders expire and give back stock and coupon uses', async () => {
  await db.exec(`update public.orders set expires_at = now() - interval '1 minute' where status = 'pending_payment'`);
  const n = (await one('service', `select public.expire_unpaid_orders() n`)).n;
  assert.equal(n, 1);
  assert.equal((await db.query(`select stock from public.variants where id = $1`, [JEANS])).rows[0].stock, 1);
  assert.equal((await db.query(`select used_count from public.coupons where code = 'ONLYONE'`)).rows[0].used_count, 0);
});

await test('billing: accountant gets the statement; customers and aal1 staff do not', async () => {
  const rows = (await as('accountant', `select * from public.sales_report(current_date - 1, current_date + 1, 'month')`, [], 'aal2')).rows;
  assert.equal(rows.length, 1);
  const r = rows[0];
  const total = (await db.query(`select total_paise, gst_paise from public.orders where id = $1`, [order1])).rows[0];
  assert.equal(Number(r.gross_receipts), total.total_paise);
  assert.equal(Number(r.cost_of_goods), 104000);
  assert.equal(Number(r.shipping_costs), 6500);
  assert.equal(Number(r.gateway_fees), 3000);
  assert.equal(Number(r.net_profit), total.total_paise - total.gst_paise - 104000 - 6500 - 3000);
  const lines = (await as('accountant', `select * from public.sales_statement_lines(current_date - 1, current_date + 1)`, [], 'aal2')).rows;
  assert.equal(lines.length, 1);
  await rejects(as('asha', `select * from public.sales_report(current_date - 1, current_date, 'month')`, [], 'aal2'), /Not allowed/);
  await rejects(as('accountant', `select * from public.sales_report(current_date - 1, current_date, 'month')`, [], 'aal1'), /Not allowed/);
});

await test('the last owner cannot be removed', async () => {
  await rejects(db.query(`update public.staff set active = false where user_id = $1`, [U.owner]), /at least one active owner/);
});

await test('rate limit stops coupon guessing', async () => {
  let last;
  for (let i = 0; i < 16; i++) last = (await one('ravi', `select public.check_coupon($1::jsonb, 'NOPE${i}', 'card') r`, [cart([HOOD_M, 1])])).r;
  assert.match(last.error, /Too many tries/);
});

await test('housekeeping trims old plumbing rows but never orders; usage report is owner-only', async () => {
  const ordersBefore = (await db.query(`select count(*)::int n from public.orders`)).rows[0].n;
  await db.exec(`insert into public.webhook_events (provider, event_id, received_at) values ('cashfree', 'old-1', now() - interval '120 days'), ('cashfree', 'new-1', now())`);
  const r = (await one('service', `select public.housekeeping() r`)).r;
  assert.equal(r.webhook_events, 1);
  assert.equal((await db.query(`select count(*)::int n from public.webhook_events where event_id in ('old-1','new-1')`)).rows[0].n, 1);
  assert.equal((await db.query(`select count(*)::int n from public.orders`)).rows[0].n, ordersBefore);
  await rejects(as('asha', `select public.housekeeping()`, [], 'aal2'), /permission denied/);
  const u = (await as('owner', `select public.usage_report() u`, [], 'aal2')).rows[0].u;
  assert.equal(u.database_limit_bytes, 500 * 1024 * 1024);
  await rejects(as('asha', `select public.usage_report()`, [], 'aal2'), /not allowed/);
});


// ───────── Growth features: themes, dynamic pricing, invoices, consent, WhatsApp, agent ─────────
const P_HOOD = 'bbbbbbbb-0000-4000-8000-000000000001';
const P_JEANS = 'bbbbbbbb-0000-4000-8000-000000000002';
const VISITOR = '99999999-9999-4999-8999-999999999999';
const fyNow = (() => { const d = new Date(Date.now() + 5.5 * 3600e3); const y = d.getUTCFullYear() % 100; const a = d.getUTCMonth() >= 3 ? y : y - 1; return `${String(a).padStart(2, '0')}-${String((a + 1) % 100).padStart(2, '0')}`; })();

await test('themes: shoppers see only live campaigns; colours cannot carry CSS; only owner/manager edit', async () => {
  assert.equal((await as('anon', `select slug from public.campaigns`)).rows.length, 0); // seeded Christmas draft stays hidden
  await db.exec(`insert into public.campaigns (slug, name, starts_at, ends_at, active, theme) values
    ('live-now', 'Live', now() - interval '1 day', now() + interval '1 day', true, '{"bg":"#ffffff","acc":"#a3262f"}'),
    ('later', 'Later', now() + interval '5 days', now() + interval '9 days', true, '{}')`);
  assert.deepEqual((await as('anon', `select slug from public.campaigns`)).rows.map((r) => r.slug), ['live-now']);
  assert.equal((await as('owner', `select slug from public.campaigns`, [], 'aal2')).rows.length, 3);
  await rejects(db.query(`insert into public.campaigns (slug, name, starts_at, ends_at, theme)
    values ('bad', 'Bad', now(), now() + interval '1 day', '{"bg":"red;} body{display:none"}')`), /check constraint/);
  await rejects(db.query(`insert into public.campaigns (slug, name, starts_at, ends_at, theme)
    values ('bad2', 'Bad', now(), now() + interval '1 day', '{"font":"#ffffff"}')`), /check constraint/);
  await rejects(as('asha', `insert into public.campaigns (slug, name, starts_at, ends_at) values ('mine', 'Mine', now(), now() + interval '1 day')`), /row-level security/);
  await rejects(as('owner', `insert into public.campaigns (slug, name, starts_at, ends_at) values ('mine', 'Mine', now(), now() + interval '1 day')`, [], 'aal1'), /row-level security/);
  await as('owner', `insert into public.campaigns (slug, name, starts_at, ends_at) values ('mine', 'Mine', now(), now() + interval '1 day')`, [], 'aal2');
});

await test('pricing: rounding keeps prices ending in 9 and only rounds down', async () => {
  const r = (await db.query(`select public.price_round9(123456) a, public.price_round9(129900) b, public.price_round9(107910) c, public.price_round9(500) d`)).rows[0];
  assert.deepEqual([r.a, r.b, r.c, r.d], [122900, 129900, 107900, 100]);
});

await test('pricing: top seller is "trending", slow seller gets a suggested discount above the cost floor', async () => {
  await db.exec(`insert into public.private_settings (key, value) values ('pricing',
    '{"enabled":false,"mode":"suggest","min_age_days":0,"hot_count":1,"slow_count":1,"min_stock":1,"slow_discount_pct":10,"min_markup_over_cost_pct":30}')`);
  await rejects(as('asha', `select public.run_price_engine()`, [], 'aal2'), /Not allowed/);
  await rejects(as('owner', `select public.run_price_engine()`, [], 'aal1'), /Not allowed/);
  assert.match((await one('service', `select public.run_price_engine() r`)).r.skipped, /switched off/);
  const r = (await one('owner', `select public.run_price_engine(false) r`, [], 'aal2')).r;
  assert.equal(r.hot, 1);
  assert.equal(r.slow, 1);
  const rows = (await db.query(`select variant_id, bucket, base_price_paise b, new_price_paise n, status from public.dynamic_prices order by variant_id`)).rows;
  const jeans = rows.find((x) => x.variant_id === JEANS);
  assert.equal(jeans.bucket, 'slow');
  assert.equal(jeans.n, 107900);            // 10% off ₹1,199 = ₹1,079.10 → ₹1,079
  assert.equal(jeans.status, 'suggested');   // suggest mode: nothing changes until approved
  assert.equal(rows.find((x) => x.variant_id === HOOD_M).status, 'applied'); // hot, no markup set: nothing to approve
  assert.equal((await db.query(`select price_paise from public.variants where id = $1`, [JEANS])).rows[0].price_paise, 119900);
  const badges = (await as('anon', `select slug, auto_badge from public.products order by slug`)).rows;
  assert.equal(badges.find((b) => b.slug === 'sand-hoodie').auto_badge, 'trending');
  assert.equal(badges.find((b) => b.slug === 'mid-jeans').auto_badge, null);
  assert.equal((await as('anon', `select * from public.dynamic_prices`)).rows.length, 0);
  assert.equal((await as('anon', `select * from public.private_settings`)).rows.length, 0);
});

await test('pricing: owner approves; cart uses the new price; a typed price wins over the engine', async () => {
  await rejects(as('packer', `select public.price_engine_decide($1, 'apply')`, [P_JEANS], 'aal2'), /Not allowed/);
  await one('owner', `select public.price_engine_decide($1, 'apply') n`, [P_JEANS], 'aal2');
  assert.equal((await db.query(`select price_paise from public.variants where id = $1`, [JEANS])).rows[0].price_paise, 107900);
  assert.equal((await db.query(`select auto_badge from public.products where id = $1`, [P_JEANS])).rows[0].auto_badge, 'price_drop');
  const q = (await one('anon', `select public.quote_cart($1::jsonb, null, 'card') q`, [cart([JEANS, 1])])).q;
  assert.equal(q.items_subtotal_paise, 107900);
  const h = (await db.query(`select source from public.price_history where variant_id = $1 order by id`, [JEANS])).rows.map((x) => x.source);
  assert.deepEqual(h, ['dynamic']);
  await as('owner', `update public.variants set price_paise = 115000 where id = $1`, [JEANS], 'aal2');
  assert.equal((await db.query(`select count(*)::int n from public.dynamic_prices where variant_id = $1`, [JEANS])).rows[0].n, 0);
  assert.equal((await db.query(`select auto_badge from public.products where id = $1`, [P_JEANS])).rows[0].auto_badge, null);
  assert.equal((await db.query(`select source from public.price_history where variant_id = $1 order by id desc limit 1`, [JEANS])).rows[0].source, 'manual');
});

await test('pricing: the discount never goes below cost + minimum markup; revert restores normal prices', async () => {
  await db.exec(`update public.variant_costs set cost_paise = 85000 where variant_id = '${JEANS}'`);
  await one('owner', `select public.run_price_engine(true) r`, [], 'aal2');
  const d = (await db.query(`select base_price_paise b, new_price_paise n, reason from public.dynamic_prices where variant_id = $1`, [JEANS])).rows[0];
  assert.equal(d.b, 115000);
  assert.equal(d.n, 110500);                // 10% off would be ₹1,029, but cost ₹850 × 1.30 = ₹1,105
  assert.match(d.reason, /cost floor/);
  assert.equal((await db.query(`select price_paise from public.variants where id = $1`, [JEANS])).rows[0].price_paise, 110500);
  await db.exec(`update public.variant_costs set cost_paise = 48000 where variant_id = '${JEANS}'`);
  const again = (await one('owner', `select public.run_price_engine(true) r`, [], 'aal2')).r;
  assert.equal(again.hot, 1);
  // Same week: the discount does not deepen just because the engine ran twice.
  assert.equal((await db.query(`select weeks from public.dynamic_prices where variant_id = $1`, [JEANS])).rows[0].weeks, 1);
  await one('owner', `select public.price_engine_decide(null, 'revert') n`, [], 'aal2');
  assert.equal((await db.query(`select price_paise from public.variants where id = $1`, [JEANS])).rows[0].price_paise, 115000);
  assert.equal((await db.query(`select count(*)::int n from public.dynamic_prices`)).rows[0].n, 0);
  assert.equal((await db.query(`select count(*)::int n from public.products where auto_badge is not null`)).rows[0].n, 0);
  await one('owner', `select public.price_engine_decide($1, 'lock') n`, [P_JEANS], 'aal2');
  const locked = (await one('owner', `select public.run_price_engine(false) r`, [], 'aal2')).r;
  assert.equal(locked.slow, 0);              // locked products are left alone
  await one('owner', `select public.price_engine_decide($1, 'unlock') n`, [P_JEANS], 'aal2');
  await one('owner', `select public.price_engine_decide(null, 'revert') n`, [], 'aal2');
});

await test('invoices: numbered when paid, consecutive per financial year, visible only to the buyer and staff', async () => {
  const inv = (await db.query(`select number, seq from public.invoices where order_id = $1`, [order1])).rows[0];
  assert.equal(inv.number, `TA/${fyNow}/000001`);
  assert.ok(inv.number.length <= 16);
  const o = (await one('asha', `select public.place_order($1::jsonb, $2, 'card') r`, [cart([HOOD_S, 1]), ashaAddr])).r;
  await as('service', `select public.attach_gateway_order($1, 'TA-INV2')`, [o.order_id]);
  await as('service', `select public.mark_order_paid('TA-INV2', 'PAY-INV2', $1, 'card')`, [o.total_paise]);
  assert.equal((await db.query(`select number from public.invoices where order_id = $1`, [o.order_id])).rows[0].number, `TA/${fyNow}/000002`);
  assert.equal((await as('asha', `select number from public.invoices`)).rows.length, 2);
  assert.equal((await as('ravi', `select number from public.invoices`)).rows.length, 0);
  assert.equal((await as('accountant', `select number from public.invoices`, [], 'aal2')).rows.length, 2);
});

await test('browsing is recorded only with consent; withdrawing consent deletes it', async () => {
  assert.equal((await one('asha', `select public.track_event('view_product', $1, null, null, null, false) ok`, [P_JEANS])).ok, false);
  assert.equal((await db.query(`select count(*)::int n from public.shopper_events`)).rows[0].n, 0);
  assert.equal((await one('anon', `select public.track_event('view_product', $1, null, null, $2, true) ok`, [P_JEANS, VISITOR])).ok, true);
  assert.equal((await one('anon', `select public.track_event('view_product', $1, null, null, $2, true) ok`, [P_JEANS, VISITOR])).ok, true);
  assert.equal((await db.query(`select count(*)::int n from public.shopper_events where visitor_id = $1`, [VISITOR])).rows[0].n, 1); // de-duplicated
  assert.equal((await one('anon', `select public.track_event('view_product', 'bbbbbbbb-0000-4000-8000-000000000003', null, null, $1, true) ok`, [VISITOR])).ok, false); // draft product
  assert.equal((await one('asha', `select public.claim_visitor_events($1) n`, [VISITOR])).n, 1);
  assert.equal((await as('asha', `select * from public.shopper_events`)).rows.length, 0);   // customers cannot read the log
  assert.equal((await as('owner', `select * from public.shopper_events`, [], 'aal2')).rows.length, 1);
  await as('asha', `update public.profiles set personalise_opt_in = true where id = $1`, [U.asha]);
  await as('asha', `update public.profiles set personalise_opt_in = false where id = $1`, [U.asha]);
  assert.equal((await db.query(`select count(*)::int n from public.shopper_events where user_id = $1`, [U.asha])).rows[0].n, 0);
  const c = (await as('asha', `select purpose, granted from public.consent_events order by id`)).rows;
  assert.deepEqual(c, [{ purpose: 'personalise', granted: true }, { purpose: 'personalise', granted: false }]);
  await rejects(as('asha', `update public.profiles set whatsapp_blocked = false where id = $1`, [U.asha]), /permission denied/);
});

await test('back-in-stock: request, alert queued on restock, skipped if it sells out again', async () => {
  await db.exec(`update public.variants set stock = 0 where id = '${JEANS}'`);
  assert.equal((await one('ravi', `select public.request_back_in_stock($1) r`, [JEANS])).r, 'ok');
  assert.equal((await one('asha', `select public.request_back_in_stock($1) r`, [HOOD_S])).r, 'in_stock');
  await rejects(as('anon', `select public.request_back_in_stock($1)`, [JEANS]), /permission denied/);
  await as('owner', `update public.variants set stock = 4 where id = $1`, [JEANS], 'aal2');
  const q = (await db.query(`select purpose, template, params, button_param, send_after > now() later, status from public.wa_outbox where user_id = $1`, [U.ravi])).rows;
  assert.equal(q.length, 1);
  assert.deepEqual(q[0].params, ['Ravi', 'Mid-Wash Slim Jeans (size 32)']);
  assert.equal(q[0].button_param, 'mid-jeans');
  assert.equal(q[0].later, true);
  assert.equal((await db.query(`select count(*)::int n from public.wa_outbox`)).rows[0].n, 1);
  await db.exec(`update public.wa_outbox set send_after = now() - interval '1 minute';
                 insert into public.private_settings (key, value) values ('whatsapp', '{"quiet_start_hour":0,"quiet_end_hour":0,"marketing_per_week":2}');
                 update public.variants set stock = 0 where id = '${JEANS}'`);
  assert.equal((await as('service', `select * from public.wa_claim(10)`)).rows.length, 0);
  assert.equal((await db.query(`select status from public.wa_outbox where user_id = $1`, [U.ravi])).rows[0].status, 'skipped');
  assert.equal((await db.query(`select notified_at from public.product_interests where user_id = $1`, [U.ravi])).rows[0].notified_at, null);
  await db.exec(`update public.variants set stock = 1 where id = '${JEANS}'`);
  await rejects(as('asha', `select * from public.wa_claim(10)`), /permission denied/);
  assert.equal((await as('ravi', `select * from public.wa_outbox`)).rows.length, 0);
});

let cmp1;
await test('broadcasts reach only opted-in customers, respect the weekly cap, and receipts only move forward', async () => {
  await as('asha', `update public.profiles set marketing_opt_in = true where id = $1`, [U.asha]);
  assert.equal((await one('owner', `select public.wa_audience_count('{"type":"all"}') n`, [], 'aal2')).n, 1);
  await rejects(as('asha', `select public.wa_audience_count('{"type":"all"}')`, [], 'aal2'), /Not allowed/);
  await rejects(as('owner', `select public.wa_audience_count('{"type":"everyone"}')`, [], 'aal2'), /Unknown audience/);
  assert.equal((await one('owner', `select public.wa_audience_count($1::jsonb) n`, [JSON.stringify({ type: 'bought_category', category_ids: ['aaaaaaaa-0000-4000-8000-000000000001'] })], 'aal2')).n, 1);
  assert.equal((await one('owner', `select public.wa_audience_count($1::jsonb) n`, [JSON.stringify({ type: 'bought_category', category_ids: ['aaaaaaaa-0000-4000-8000-000000000002'] })], 'aal2')).n, 0);
  const mk = async (name) => (await one('owner', `insert into public.wa_campaigns (name, template, params, audience) values ($1, 'winter_drop', '{"Hi {first_name}","WINTER10"}', '{"type":"all"}') returning id`, [name], 'aal2')).id;
  cmp1 = await mk('Winter drop');
  assert.equal((await one('owner', `select public.wa_enqueue_campaign($1) n`, [cmp1], 'aal2')).n, 1);
  await rejects(as('owner', `select public.wa_enqueue_campaign($1)`, [cmp1], 'aal2'), /already sent/);
  const row = (await db.query(`select params, category from public.wa_outbox where campaign_id = $1`, [cmp1])).rows[0];
  assert.deepEqual(row.params, ['Hi Asha', 'WINTER10']);
  assert.equal(row.category, 'marketing');
  const claimed = (await as('service', `select * from public.wa_claim(10)`)).rows;
  assert.equal(claimed.length, 1);
  assert.equal(claimed[0].status, 'sending');
  await as('service', `select public.wa_mark($1, true, 'wamid.ONE', null)`, [claimed[0].id]);
  await as('service', `select public.wa_status('wamid.ONE', 'delivered')`);
  await as('service', `select public.wa_status('wamid.ONE', 'sent')`);
  assert.equal((await db.query(`select status from public.wa_outbox where wa_message_id = 'wamid.ONE'`)).rows[0].status, 'delivered');
  assert.equal((await one('owner', `select public.wa_enqueue_campaign($1) n`, [await mk('Second')], 'aal2')).n, 1);
  assert.equal((await one('owner', `select public.wa_enqueue_campaign($1) n`, [await mk('Third')], 'aal2')).n, 0); // 2 a week max
});

await test('STOP cancels queued messages and blocks WhatsApp; START re-subscribes; duplicates are ignored', async () => {
  const r = (await one('service', `select public.wa_inbound('wamid.IN1', '919876543210', 'text', ' stop ') r`)).r;
  assert.equal(r.command, 'stop');
  const p = (await db.query(`select whatsapp_blocked, marketing_opt_in from public.profiles where id = $1`, [U.asha])).rows[0];
  assert.deepEqual(p, { whatsapp_blocked: true, marketing_opt_in: false });
  assert.equal((await db.query(`select count(*)::int n from public.wa_outbox where user_id = $1 and status = 'queued'`, [U.asha])).rows[0].n, 0);
  assert.equal((await one('service', `select public.wa_inbound('wamid.IN1', '919876543210', 'text', 'STOP') r`)).r.duplicate, true);
  assert.equal((await one('asha', `select public.request_back_in_stock($1) r`, [JEANS])).r, 'in_stock');
  assert.equal((await one('service', `select public.wa_inbound('wamid.IN2', '919876543210', 'text', 'START') r`)).r.command, 'start');
  assert.equal((await db.query(`select whatsapp_blocked from public.profiles where id = $1`, [U.asha])).rows[0].whatsapp_blocked, false);
  const sources = (await db.query(`select purpose, granted, source from public.consent_events where user_id = $1 and source = 'whatsapp' order by id`, [U.asha])).rows;
  assert.ok(sources.some((x) => x.purpose === 'whatsapp_stop'));
  assert.ok(sources.some((x) => x.purpose === 'marketing' && x.granted));
});

await test('agent: leads need consent, exclude buyers and recently-messaged people; sends go through the same gate', async () => {
  await db.exec(`update public.private_settings set value = value || '{"agent_enabled":true,"marketing_per_week":5}' where key = 'whatsapp';
                 update public.wa_outbox set created_at = now() - interval '10 days'`);
  await as('asha', `update public.profiles set personalise_opt_in = true where id = $1`, [U.asha]);
  await one('asha', `select public.track_event('view_product', $1, null, null, null, false) ok`, [P_JEANS]);
  await one('asha', `select public.track_event('add_to_cart', $1, $2, null, null, false) ok`, [P_JEANS, JEANS]);
  await one('ravi', `select public.track_event('view_product', $1, null, null, null, true) ok`, [P_HOOD]); // no marketing consent
  const leads = (await one('service', `select public.agent_leads(48, 10) l`)).l;
  assert.equal(leads.length, 1);
  assert.equal(leads[0].first_name, 'Asha');
  assert.equal(leads[0].stage, 'cart');
  assert.equal(leads[0].products[0].slug, 'mid-jeans');
  assert.equal(leads[0].products[0].carted, true);
  assert.equal(leads[0].phone, undefined);   // the agent never sees phone numbers
  await rejects(as('asha', `select public.agent_leads(48, 10)`, [], 'aal2'), /permission denied/);
  assert.equal((await one('service', `select public.agent_enqueue($1, 'any_template', 'en', '{}', null, null, 'k1') r`, [U.asha])).r.error, 'template_not_allowed');
  assert.equal((await one('service', `select public.agent_enqueue($1, 'cart_reminder', 'en', '{"Asha"}', null, null, 'k1') r`, [U.ravi])).r.error, 'no_consent');
  const sent = (await one('service', `select public.agent_enqueue($1, 'cart_reminder', 'en', '{"Asha","Mid-Wash Slim Jeans"}', 'mid-jeans', null, 'k1') r`, [U.asha])).r;
  assert.equal(sent.status, 'queued');
  assert.equal((await one('service', `select public.agent_enqueue($1, 'cart_reminder', 'en', '{}', null, null, 'k1') r`, [U.asha])).r.duplicate, true);
  assert.equal((await one('service', `select public.agent_leads(48, 10) l`)).l.length, 0); // just messaged: cooling down
  assert.equal((await one('service', `select public.agent_reply($1, 'Hello!', 'r1') r`, [U.asha])).r.status, 'queued'); // she wrote START today
  assert.equal((await one('service', `select public.agent_reply($1, 'Hello!', 'r2') r`, [U.ravi])).r.error, 'outside_24h_window');
  // Someone without an account writes in: the agent may answer that message without ever seeing the number.
  const stranger = (await one('service', `select public.wa_inbound('wamid.IN3', '919000000009', 'text', 'Do you have XL?') r`)).r;
  assert.equal(stranger.user_id, null);
  assert.ok(stranger.inbox_id > 0);
  assert.equal((await one('service', `select public.agent_reply_to($1, 'Yes, XL is in stock!', 'r3') r`, [stranger.inbox_id])).r.status, 'queued');
  assert.equal((await db.query(`select phone from public.wa_outbox where ref = 'reply:r3'`)).rows[0].phone, '9000000009');
  await db.exec(`update public.wa_inbox set received_at = now() - interval '2 days' where wa_message_id = 'wamid.IN3'`);
  assert.equal((await one('service', `select public.agent_reply_to($1, 'Hello again', 'r4') r`, [stranger.inbox_id])).r.error, 'outside_24h_window');
  assert.equal((await one('service', `select public.agent_coupon($1, 50, 24) r`, [U.asha])).r.error, 'percent_too_high');
  const cp = (await one('service', `select public.agent_coupon($1, 10, 24) r`, [U.asha])).r;
  assert.match(cp.code, /^TA[0-9A-F]{8}$/);
  assert.equal((await one('service', `select public.agent_coupon($1, 10, 24) r`, [U.asha])).r.existing, true);
  const okA = (await one('asha', `select public.quote_cart($1::jsonb, $2, 'card') q`, [cart([HOOD_M, 1]), cp.code])).q;
  assert.equal(okA.coupon.ok, true);
  const noR = (await one('ravi', `select public.quote_cart($1::jsonb, $2, 'card') q`, [cart([HOOD_M, 1]), cp.code])).q;
  assert.match(noR.coupon.error, /not available on your account/);
  await db.exec(`update public.private_settings set value = value || '{"agent_enabled":false}' where key = 'whatsapp'`);
  assert.equal((await one('service', `select public.agent_enqueue($1, 'cart_reminder', 'en', '{}', null, null, 'k9') r`, [U.asha])).r.error, 'agent_disabled');
});

console.log(results.join('\n'));
console.log(`\n${passed}/${results.length} SQL tests passed`);
