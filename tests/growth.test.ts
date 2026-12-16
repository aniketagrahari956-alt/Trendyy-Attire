import { describe, expect, it } from 'vitest';
import { BASE_THEME, PRESETS, checkTheme, contrast, deriveTheme, themeCss, presetById } from '@/lib/themes';

describe('themes', () => {
  it('every ready-made look is readable (WCAG contrast) and light enough for photos', () => {
    for (const p of PRESETS) expect({ id: p.id, ...checkTheme(p.theme) }).toEqual({ id: p.id, ok: true, problems: [] });
  });
  it('the Linen defaults pass the same rules', () => expect(checkTheme(BASE_THEME).ok).toBe(true));
  it('derives readable muted text and button text', () => {
    const t = deriveTheme({ bg: '#ffffff', ink: '#111111', acc: '#0b5d1e' });
    expect(contrast(t.mute, t.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(t.on_acc, t.acc)).toBeGreaterThanOrEqual(4.5);
  });
  it('flags a pale accent and a dark background', () => {
    const t = deriveTheme({ bg: '#fffdf5', ink: '#111111', acc: '#ffd84d' });
    expect(checkTheme(t).ok).toBe(false);
    expect(checkTheme({ ...BASE_THEME, bg: '#202020' }).problems.join(' ')).toMatch(/too dark/);
  });
  it('only #rrggbb values reach the stylesheet', () => {
    const css = themeCss({ bg: '#ffffff', ink: 'red;}body{display:none', acc: '#a3262f' } as never);
    expect(css).toBe(':root{--bg:#ffffff;--acc:#a3262f}');
    expect(themeCss({ on_acc: '#000000' })).toBe(':root{--on-acc:#000000}');
    expect(themeCss(null)).toBe('');
  });
  it('preset ids are unique', () => {
    expect(new Set(PRESETS.map((p) => p.id)).size).toBe(PRESETS.length);
    expect(presetById('diwali')?.motif).toBe('lights');
  });
});

import { beforeAll } from 'vitest';
import { createHmac } from 'node:crypto';
import { amountInWords, buildInvoice, splitTax } from '@/lib/invoice';
import { BusinessSchema, cleanWaParam, stateCode, waParam, PricingSchema, PRICING_DEFAULTS, AudienceSchema } from '@/lib/growth-schemas';
import { fromIstInput, toIstInput } from '@/lib/ist';
import { paramCount, WA_TEMPLATES } from '@/lib/wa-templates';

beforeAll(() => {
  Object.assign(process.env, {
    NEXT_PUBLIC_SITE_URL: 'https://shop.example.in', NEXT_PUBLIC_SUPABASE_URL: 'https://abc.supabase.co',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key-xxxxxxxxxxxxxxxxxxxx', SUPABASE_SERVICE_ROLE_KEY: 'service-key-xxxxxxxxxxxxxxxxxx',
    NEXT_PUBLIC_CASHFREE_MODE: 'sandbox', CASHFREE_CLIENT_ID: 'TEST123456', CASHFREE_CLIENT_SECRET: 'cfsk_test_secret_123',
    LINK_SIGNING_SECRET: 'l'.repeat(64), AGENT_WEBHOOK_SECRET: 'w'.repeat(64),
  });
});

describe('GST bill', () => {
  const item = (line: number, rate = 5) => ({ product_name: 'Hoodie', sku: 'H-1', size: 'M', color_name: 'Sand', qty: 1, gst_rate: rate, line_total_paise: line, hsn_code: '6110' });
  it('works tax backwards from GST-inclusive prices', () => {
    expect(splitTax(105000, 5, true)).toEqual({ taxable: 100000, cgst: 2500, sgst: 2500, igst: 0 });
    expect(splitTax(105000, 5, false)).toEqual({ taxable: 100000, cgst: 0, sgst: 0, igst: 5000 });
    const odd = splitTax(129901, 12, true);
    expect(odd.taxable + odd.cgst + odd.sgst).toBe(129901);
  });
  it('same state → CGST + SGST; other or unknown state → IGST; shipping is taxed like the goods', () => {
    const intra = buildInvoice([item(105000)], 7900, { state: 'Karnataka', gstin: '29ABCDE1234F1Z5' }, 'karnataka');
    expect(intra.intraState).toBe(true);
    expect(intra.lines).toHaveLength(2);
    expect(intra.totals.total).toBe(112900);
    expect(intra.totals.taxable + intra.totals.cgst + intra.totals.sgst).toBe(112900);
    const inter = buildInvoice([item(105000, 12), item(50000, 5)], 0, { state: 'Karnataka', gstin: '29ABCDE1234F1Z5' }, 'Orissa');
    expect(inter.intraState).toBe(false);
    expect(inter.placeOfSupply).toBe('Orissa (21)');
    expect(inter.totals.cgst).toBe(0);
    expect(inter.totals.igst).toBeGreaterThan(0);
  });
  it('not registered for GST → no tax lines', () => {
    const b = buildInvoice([item(105000)], 0, { state: 'Delhi', gstin: '' }, 'Delhi');
    expect(b.registered).toBe(false);
    expect(b.totals.taxable).toBe(105000);
  });
  it('writes amounts in the Indian system', () => {
    expect(amountInWords(12345678950)).toBe('Rupees Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine and Fifty Paise Only');
    expect(amountInWords(129900)).toBe('Rupees One Thousand Two Hundred Ninety Nine Only');
    expect(amountInWords(0)).toBe('Rupees Zero Only');
  });
  it('validates business details: GSTIN must match the state', () => {
    const base = { legal_name: 'Trendyy Attire', address: '12 MG Road, Bengaluru', email: '', phone: '', note: '' };
    expect(BusinessSchema.safeParse({ ...base, state: 'Karnataka', gstin: '29abcde1234f1z5' }).success).toBe(true);
    expect(BusinessSchema.safeParse({ ...base, state: 'Delhi', gstin: '29ABCDE1234F1Z5' }).success).toBe(false);
    expect(BusinessSchema.safeParse({ ...base, state: 'Atlantis', gstin: '' }).success).toBe(false);
    expect(stateCode('New Delhi')).toBe('07');
    expect(stateCode('Tamil Nadu')).toBe('33');
  });
});

describe('WhatsApp', async () => {
  const { buildPayload } = await import('@/lib/whatsapp');
  it('builds template payloads with body, URL button and image header', () => {
    const p = buildPayload({ to: '9876543210', template: 'back_in_stock', params: ['Asha', 'Hoodie\n(size M)'], buttonParam: 'sand-hoodie', headerImage: 'https://x.in/a.jpg' }) as unknown as {
      to: string; template: { name: string; components: { type: string; parameters: { text?: string }[] }[] } };
    expect(p.to).toBe('919876543210');
    expect(p.template.components.map((c) => c.type)).toEqual(['header', 'body', 'button']);
    expect(p.template.components[1]!.parameters[1]!.text).toBe('Hoodie (size M)'); // Meta rejects new lines in parameters
    const t = buildPayload({ to: '9876543210', text: 'Hello' }) as { type: string };
    expect(t.type).toBe('text');
  });
  it('cleans parameters the way Meta requires', () => {
    expect(cleanWaParam('  a\tb    c ')).toBe('a b c');
    expect(cleanWaParam('')).toBe('-');
    expect(waParam.safeParse('two\nlines').success).toBe(false);
  });
  it('every template documents a sample for each {{n}}', () => {
    for (const t of WA_TEMPLATES) expect([t.name, t.sample.length]).toEqual([t.name, paramCount(t.body)]);
  });
});

describe('signed links and agent webhooks', async () => {
  const links = await import('@/lib/links');
  const agent = await import('@/lib/agent');
  it('bill links open only with the right signature', () => {
    const path = links.invoicePath(10001);
    const t = new URL(path, 'https://x.in').searchParams.get('t');
    expect(links.verifyInvoiceToken(10001, t)).toBe(true);
    expect(links.verifyInvoiceToken(10002, t)).toBe(false);
    expect(links.verifyInvoiceToken(10001, 'nope')).toBe(false);
    expect(links.invoiceButtonParam(10001)).toBe(path.replace('/invoice/', ''));
  });
  it('agent webhooks are signed over timestamp + body', () => {
    const body = '{"event":"message.received"}';
    const expected = 'sha256=' + createHmac('sha256', 'w'.repeat(64)).update(`1700000000.${body}`).digest('hex');
    expect(agent.signAgentPayload('w'.repeat(64), 1700000000, body)).toBe(expected);
  });
  it('adds links and prices for the agent, never phone numbers', () => {
    const p = agent.decorateProduct({ slug: 'sand-hoodie', image_path: 'p/1.jpg', price_paise: 129900, mrp_paise: 199900, name: 'Sand Hoodie' });
    expect(p.url).toMatch(/^https?:\/\/[^/]+\/product\/sand-hoodie$/);
    expect(p.price).toBe('₹1,299');
    expect(p.image_url).toMatch(/\/storage\/v1\/object\/public\/product-images\/p\/1\.jpg$/);
    expect(JSON.stringify(p)).not.toMatch(/phone/);
  });
});

describe('forms', () => {
  it('IST date inputs round-trip', () => {
    expect(fromIstInput('2026-12-20T00:00')).toBe('2026-12-20T00:00:00+05:30');
    expect(toIstInput('2026-12-19T18:30:00Z')).toBe('2026-12-20T00:00');
    expect(fromIstInput('20/12/2026')).toBeNull();
  });
  it('pricing defaults are valid and the cap must cover the starting discount', () => {
    expect(PricingSchema.safeParse(PRICING_DEFAULTS).success).toBe(true);
    expect(PricingSchema.safeParse({ ...PRICING_DEFAULTS, slow_discount_pct: 40, slow_max_discount_pct: 20 }).success).toBe(false);
    expect(PricingSchema.safeParse({ ...PRICING_DEFAULTS, hot_markup_pct: 25 }).success).toBe(false);
  });
  it('audiences need their options', () => {
    expect(AudienceSchema.safeParse({ type: 'all' }).success).toBe(true);
    expect(AudienceSchema.safeParse({ type: 'bought_category', category_ids: [] }).success).toBe(false);
    expect(AudienceSchema.safeParse({ type: 'everyone' }).success).toBe(false);
  });
});
