import { describe, expect, it, beforeAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { inr, rupeesToPaise, percentOff } from '@/lib/money';
import { toCsv, csvCell } from '@/lib/csv';
import { safeEqual, safeNext } from '@/lib/security';
import { mapCourierStatus } from '@/lib/shiprocket';
import { AddressSchema, CouponSchema, VariantSchema } from '@/lib/validation';
import { readRange } from '@/lib/billing-range';

beforeAll(() => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SITE_URL: 'https://shop.example.in', NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxxxxxx', SUPABASE_SERVICE_ROLE_KEY: 'service-key-xxxxxxxxxxxxxxxxxx',
    NEXT_PUBLIC_CASHFREE_MODE: 'sandbox', CASHFREE_CLIENT_ID: 'TEST123456', CASHFREE_CLIENT_SECRET: 'cfsk_test_secret_123',
  });
});

describe('money', () => {
  it('formats paise as rupees', () => {
    expect(inr(129900)).toBe('₹1,299');
    expect(inr(6495)).toBe('₹64.95');
    expect(inr(1234567800)).toBe('₹1,23,45,678');
  });
  it('parses rupee input safely', () => {
    expect(rupeesToPaise('1,299.5')).toBe(129950);
    expect(rupeesToPaise('₹ 79')).toBe(7900);
    expect(rupeesToPaise('-5')).toBeNull();
    expect(rupeesToPaise('1e3')).toBeNull();
    expect(rupeesToPaise('12.345')).toBeNull();
  });
  it('percent off', () => expect(percentOff(129900, 199900)).toBe(35));
});

describe('csv', () => {
  it('neutralises spreadsheet formulas and quotes', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+91 98')).toBe("'+91 98");
    expect(toCsv(['a', 'b'], [[1, 'x,y']])).toBe('a,b\r\n1,"x,y"\r\n');
  });
});

describe('security helpers', () => {
  it('only redirects inside the site', () => {
    expect(safeNext('/checkout')).toBe('/checkout');
    expect(safeNext('//evil.com')).toBe('/account');
    expect(safeNext('https://evil.com')).toBe('/account');
    expect(safeNext('/\\evil.com')).toBe('/account');
    expect(safeNext(null)).toBe('/account');
  });
  it('compares secrets safely', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(safeEqual(null, 'x')).toBe(false);
  });
});

describe('cashfree webhook signatures', () => {
  it('accepts a genuine signature, rejects forged, altered and replayed ones', async () => {
    const { verifyCashfreeWebhook } = await import('@/lib/cashfree');
    const now = 1_765_000_000_000;
    const ts = String(now);
    const body = '{"type":"PAYMENT_SUCCESS_WEBHOOK","data":{"order":{"order_id":"TA-10001"}}}';
    const sig = createHmac('sha256', 'cfsk_test_secret_123').update(ts + body).digest('base64');
    expect(verifyCashfreeWebhook(body, sig, ts, now)).toBe(true);
    expect(verifyCashfreeWebhook(body + ' ', sig, ts, now)).toBe(false);
    expect(verifyCashfreeWebhook(body, sig, String(now + 1), now)).toBe(false);
    expect(verifyCashfreeWebhook(body, 'forged', ts, now)).toBe(false);
    expect(verifyCashfreeWebhook(body, sig, null, now)).toBe(false);
    expect(verifyCashfreeWebhook(body, sig, ts, now + 60 * 60_000)).toBe(false); // an hour later: replay refused
  });
  it('uses our order number as the Cashfree order id', async () => {
    const { gatewayOrderId } = await import('@/lib/cashfree');
    expect(gatewayOrderId(10023)).toBe('TA-10023');
  });
});

describe('courier status mapping', () => {
  it('maps Shiprocket labels', () => {
    expect(mapCourierStatus('PICKED UP')).toBe('dispatched');
    expect(mapCourierStatus('IN TRANSIT')).toBe('dispatched');
    expect(mapCourierStatus('OUT FOR DELIVERY')).toBe('out_for_delivery');
    expect(mapCourierStatus('DELIVERED')).toBe('delivered');
    expect(mapCourierStatus('RTO DELIVERED')).toBe('returned');
    expect(mapCourierStatus('MANIFEST GENERATED')).toBeNull();
  });
});

describe('validation', () => {
  it('checks Indian address fields', () => {
    expect(AddressSchema.safeParse({ name: 'Asha', phone: '9876543210', line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '411001' }).success).toBe(true);
    expect(AddressSchema.safeParse({ name: 'Asha', phone: '1234567890', line1: '12 MG Road', city: 'Pune', state: 'MH', pincode: '011001' }).success).toBe(false);
  });
  it('rejects bad coupons', () => {
    const base = { code: 'SAVE10', description: '', kind: 'percent', value: 10, max_discount_paise: null, min_order_paise: 0, min_items: 1,
      starts_at: '2026-12-01T00:00:00+05:30', ends_at: null, usage_limit: null, per_customer_limit: 1, first_order_only: false, payment_method: null,
      category_ids: [], product_ids: [], allowed_phones: [], combine_with_upi: true, active: true };
    expect(CouponSchema.safeParse(base).success).toBe(true);
    expect(CouponSchema.safeParse({ ...base, value: 95 }).success).toBe(false);
    expect(CouponSchema.safeParse({ ...base, code: 'bad code!' }).success).toBe(false);
    expect(CouponSchema.safeParse({ ...base, ends_at: '2026-11-01T00:00:00+05:30' }).success).toBe(false);
  });
  it('MRP must not be below price', () => {
    const v = { sku: 'TEE-M', size: 'M', color_name: 'Black', color_hex: '#000000', price_paise: 50000, mrp_paise: 40000, cost_paise: 20000, stock: 3, weight_g: 300, active: true };
    expect(VariantSchema.safeParse(v).success).toBe(false);
    expect(VariantSchema.safeParse({ ...v, mrp_paise: 60000 }).success).toBe(true);
  });
});

describe('billing date ranges', () => {
  it('uses the Indian financial year by default', () => {
    const r = readRange({});
    expect(r.from.endsWith('-04-01')).toBe(true);
    expect(r.to.endsWith('-03-31')).toBe(true);
    expect(r.group).toBe('month');
  });
  it('ignores malformed custom dates', () => {
    const r = readRange({ preset: 'custom', from: "2026-01-01' or 1=1", to: '2026-02-01', group: 'drop table' });
    expect(r.from).not.toContain("'");
    expect(r.group).toBe('month');
  });
});
