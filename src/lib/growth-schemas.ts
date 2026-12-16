// Validation rules and defaults shared by the back-office forms (browser) and the server actions.
import { z } from 'zod';

// ───────── Dynamic pricing ─────────
export const PricingSchema = z.object({
  enabled: z.boolean(),
  mode: z.enum(['suggest', 'auto']),
  window_days: z.number().int().min(7).max(90),
  hot_count: z.number().int().min(0).max(20),
  slow_count: z.number().int().min(0).max(30),
  hot_markup_pct: z.number().int().min(0).max(10),
  slow_discount_pct: z.number().int().min(0).max(50),
  slow_step_pct: z.number().int().min(0).max(20),
  slow_max_discount_pct: z.number().int().min(0).max(60),
  min_markup_over_cost_pct: z.number().int().min(0).max(300),
  min_age_days: z.number().int().min(0).max(180),
  min_stock: z.number().int().min(1).max(1000),
}).refine((p) => p.slow_max_discount_pct >= p.slow_discount_pct, { message: 'The maximum discount must be at least the starting discount', path: ['slow_max_discount_pct'] });
export type PricingSettings = z.infer<typeof PricingSchema>;
// Must match public.pricing_settings() defaults in the database.
export const PRICING_DEFAULTS: PricingSettings = {
  enabled: false, mode: 'suggest', window_days: 30, hot_count: 5, slow_count: 10, hot_markup_pct: 0, slow_discount_pct: 10,
  slow_step_pct: 5, slow_max_discount_pct: 30, min_markup_over_cost_pct: 30, min_age_days: 21, min_stock: 3,
};

// ───────── WhatsApp ─────────
const templateName = z.string().regex(/^[a-z0-9_]{1,100}$/);
export const WaSettingsSchema = z.object({
  marketing_per_week: z.number().int().min(0).max(7),
  quiet_start_hour: z.number().int().min(0).max(23),
  quiet_end_hour: z.number().int().min(0).max(23),
  auto_new_arrivals: z.boolean(),
  agent_enabled: z.boolean(),
  agent_templates: z.array(templateName).max(10),
  agent_cooldown_days: z.number().int().min(1).max(30),
  agent_max_coupon_pct: z.number().int().min(0).max(30),
  agent_max_coupon_paise: z.number().int().min(0).max(500000),
  agent_coupon_hours: z.number().int().min(1).max(168),
});
export type WaSettings = z.infer<typeof WaSettingsSchema>;
// Must match public.wa_settings() defaults in the database.
export const WA_DEFAULTS: WaSettings = {
  marketing_per_week: 2, quiet_start_hour: 21, quiet_end_hour: 9, auto_new_arrivals: false, agent_enabled: false,
  agent_templates: ['cart_reminder', 'browse_followup', 'personal_offer'], agent_cooldown_days: 3, agent_max_coupon_pct: 10,
  agent_max_coupon_paise: 50000, agent_coupon_hours: 48,
};

// Meta rejects template parameters that are empty, contain new lines or tabs, or have 4+ spaces in a row.
export const waParam = z.string().trim().min(1, 'Parameters cannot be empty').max(200)
  .refine((v) => !/[\n\r\t]/.test(v) && !/ {4,}/.test(v), 'No new lines, tabs or long runs of spaces');
export const cleanWaParam = (v: string) => v.replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, 200) || '-';

const ids = z.array(z.uuid()).max(50);
export const AudienceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all') }),
  z.object({ type: z.literal('bought_category'), category_ids: ids.min(1, 'Pick at least one category') }),
  z.object({ type: z.literal('interested_category'), category_ids: ids.min(1, 'Pick at least one category'), days: z.number().int().min(1).max(365) }),
  z.object({ type: z.literal('interested_product'), product_ids: ids.min(1, 'Pick at least one product'), days: z.number().int().min(1).max(365) }),
  z.object({ type: z.literal('inactive'), days: z.number().int().min(7).max(365) }),
  z.object({ type: z.literal('viewed_not_bought'), days: z.number().int().min(1).max(90) }),
]);
export type Audience = z.infer<typeof AudienceSchema>;
export const AUDIENCE_LABEL: Record<Audience['type'], string> = {
  all: 'Everyone who opted in to offers',
  bought_category: 'Bought from these categories before',
  interested_category: 'Bought or browsed these categories recently',
  interested_product: 'Asked about or browsed these products',
  inactive: 'Have not bought for a while',
  viewed_not_bought: 'Browsed recently but did not buy',
};

// ───────── Business details for GST bills ─────────
// State names with their GST state codes (first two digits of a GSTIN).
export const STATES: [string, string][] = [
  ['Andaman and Nicobar Islands', '35'], ['Andhra Pradesh', '37'], ['Arunachal Pradesh', '12'], ['Assam', '18'], ['Bihar', '10'],
  ['Chandigarh', '04'], ['Chhattisgarh', '22'], ['Dadra and Nagar Haveli and Daman and Diu', '26'], ['Delhi', '07'], ['Goa', '30'],
  ['Gujarat', '24'], ['Haryana', '06'], ['Himachal Pradesh', '02'], ['Jammu and Kashmir', '01'], ['Jharkhand', '20'],
  ['Karnataka', '29'], ['Kerala', '32'], ['Ladakh', '38'], ['Lakshadweep', '31'], ['Madhya Pradesh', '23'], ['Maharashtra', '27'],
  ['Manipur', '14'], ['Meghalaya', '17'], ['Mizoram', '15'], ['Nagaland', '13'], ['Odisha', '21'], ['Puducherry', '34'],
  ['Punjab', '03'], ['Rajasthan', '08'], ['Sikkim', '11'], ['Tamil Nadu', '33'], ['Telangana', '36'], ['Tripura', '16'],
  ['Uttar Pradesh', '09'], ['Uttarakhand', '05'], ['West Bengal', '19'],
];
const ALIASES: Record<string, string> = { orissa: 'odisha', pondicherry: 'puducherry', newdelhi: 'delhi', nctofdelhi: 'delhi', uttaranchal: 'uttarakhand', jk: 'jammuandkashmir', tn: 'tamilnadu', up: 'uttarpradesh', mp: 'madhyapradesh', wb: 'westbengal', ap: 'andhrapradesh' };
const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
export function stateCode(name: string | null | undefined): string | null {
  if (!name) return null;
  const n = ALIASES[norm(name)] ?? norm(name);
  return STATES.find(([s]) => norm(s) === n)?.[1] ?? null;
}

export const BusinessSchema = z.object({
  legal_name: z.string().trim().min(2).max(120),
  gstin: z.string().trim().toUpperCase().regex(/^$|^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'GSTIN should look like 29ABCDE1234F1Z5'),
  address: z.string().trim().min(5).max(300),
  state: z.string().refine((s) => stateCode(s) !== null, 'Pick a state from the list'),
  email: z.string().trim().max(254).regex(/^$|^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i, 'Check the email'),
  phone: z.string().trim().max(20).regex(/^$|^[0-9+ -]{8,20}$/, 'Check the phone number'),
  note: z.string().trim().max(300),
}).refine((b) => !b.gstin || b.gstin.slice(0, 2) === stateCode(b.state), { message: 'The first two digits of the GSTIN must match the state', path: ['gstin'] });
export type Business = z.infer<typeof BusinessSchema>;
export const BUSINESS_DEFAULTS: Business = { legal_name: 'Trendyy Attire', gstin: '', address: '', state: '', email: '', phone: '', note: '' };
