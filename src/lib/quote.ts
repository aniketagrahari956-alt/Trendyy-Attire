export type QuoteLine = {
  variant_id: string; product_id: string; product_name: string; sku: string; size: string; color_name: string;
  image_path: string | null; qty: number; unit_price_paise: number; unit_mrp_paise: number; line_paise: number; low_stock: boolean;
};
export type Quote = {
  lines: QuoteLine[]; errors: string[]; items_mrp_paise: number; items_subtotal_paise: number; item_count: number;
  coupon: null | { code: string; ok: boolean; error: string | null; discount_paise: number; free_shipping: boolean; description: string | null };
  coupon_discount_paise: number; upi_discount_pct: number; upi_discount_paise: number; shipping_fee_paise: number;
  free_shipping_min_paise: number; total_paise: number;
};
export const emptyQuote = (): Quote => ({
  lines: [], errors: [], items_mrp_paise: 0, items_subtotal_paise: 0, item_count: 0, coupon: null, coupon_discount_paise: 0,
  upi_discount_pct: 5, upi_discount_paise: 0, shipping_fee_paise: 0, free_shipping_min_paise: 99900, total_paise: 0,
});
