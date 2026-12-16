import { z } from 'zod';

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const AddressSchema = z.object({
  name: text(2, 80),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a 10-digit mobile number'),
  line1: text(3, 120),
  line2: z.string().trim().max(120).optional().default(''),
  city: text(2, 60),
  state: text(2, 60),
  pincode: z.string().trim().regex(/^[1-9]\d{5}$/, 'Enter a 6-digit pincode'),
});

export const PayMethod = z.enum(['upi', 'card']);
export const CouponCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{3,20}$/, 'Codes are 3–20 letters or numbers');

export const ReviewSchema = z.object({
  orderItemId: z.uuid(),
  rating: z.coerce.number().int().min(1).max(5),
  title: text(2, 80),
  body: text(10, 2000),
  fit: z.enum(['small', 'true', 'large', '']).optional().default(''),
  photos: z.array(z.string().max(120)).max(4).default([]),
});

export const CouponSchema = z.object({
  code: CouponCode,
  description: z.string().trim().max(200).default(''),
  kind: z.enum(['percent', 'fixed', 'free_shipping']),
  value: z.coerce.number().int().min(0).max(10000000),
  max_discount_paise: z.coerce.number().int().positive().nullable(),
  min_order_paise: z.coerce.number().int().min(0).default(0),
  min_items: z.coerce.number().int().min(1).max(50).default(1),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable(),
  usage_limit: z.coerce.number().int().positive().nullable(),
  per_customer_limit: z.coerce.number().int().min(1).max(100).default(1),
  first_order_only: z.boolean(),
  payment_method: z.enum(['upi', 'card']).nullable(),
  category_ids: z.array(z.uuid()).max(50),
  product_ids: z.array(z.uuid()).max(200),
  allowed_phones: z.array(z.string().regex(/^[6-9]\d{9}$/)).max(500),
  combine_with_upi: z.boolean(),
  active: z.boolean(),
}).refine((c) => c.kind !== 'percent' || (c.value >= 1 && c.value <= 90), { message: 'Percent must be 1–90', path: ['value'] })
  .refine((c) => c.kind !== 'fixed' || c.value >= 100, { message: 'Amount must be at least ₹1', path: ['value'] })
  .refine((c) => !c.ends_at || c.ends_at > c.starts_at, { message: 'End must be after start', path: ['ends_at'] });

export const ProductSchema = z.object({
  name: text(2, 120),
  slug: z.string().trim().regex(/^[a-z0-9-]{2,80}$/, 'Use lowercase letters, numbers and dashes'),
  description: z.string().trim().max(4000).default(''),
  category_id: z.uuid(),
  tag: z.enum(['new', 'best', 'soon', '']).default(''),
  gst_rate: z.coerce.number().refine((n) => [0, 5, 12, 18].includes(n), 'GST must be 0, 5, 12 or 18'),
  hsn_code: z.string().trim().regex(/^(\d{4,8})?$/, 'HSN is 4–8 digits').default(''),
  active: z.boolean(),
});

export const VariantSchema = z.object({
  id: z.uuid().optional(),
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{3,40}$/, 'SKU: capitals, numbers, dashes'),
  size: z.string().trim().regex(/^[A-Za-z0-9]{1,5}$/),
  color_name: text(1, 20),
  color_hex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  price_paise: z.number().int().min(100).max(10000000),
  mrp_paise: z.number().int().min(100).max(10000000),
  cost_paise: z.number().int().min(0).max(10000000),
  stock: z.number().int().min(0).max(100000),
  weight_g: z.number().int().min(10).max(30000),
  active: z.boolean(),
}).refine((v) => v.mrp_paise >= v.price_paise, { message: 'MRP must be at least the selling price', path: ['mrp_paise'] });
