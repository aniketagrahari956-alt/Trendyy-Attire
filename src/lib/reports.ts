import 'server-only';
import { supabaseServer } from '@/lib/supabase/server';

export type ReportRow = {
  period: string; orders: number; units: number; mrp_value: number; selling_value: number; coupon_discounts: number; upi_discounts: number;
  total_discounts: number; shipping_fees: number; gross_receipts: number; refunds: number; gst_in_sales: number; net_sales: number;
  cost_of_goods: number; shipping_costs: number; gateway_fees: number; net_profit: number;
};
export const MONEY_COLS = ['selling_value', 'coupon_discounts', 'upi_discounts', 'shipping_fees', 'gross_receipts', 'refunds', 'gst_in_sales', 'cost_of_goods', 'shipping_costs', 'gateway_fees', 'net_profit'] as const;
export const COL_LABEL: Record<string, string> = {
  selling_value: 'Selling price', coupon_discounts: 'Coupon discounts', upi_discounts: 'UPI discounts', shipping_fees: 'Shipping fees collected',
  gross_receipts: 'Money received', refunds: 'Refunds', gst_in_sales: 'GST in sales', cost_of_goods: 'Cost price of goods',
  shipping_costs: 'Courier cost', gateway_fees: 'Payment gateway fees', net_profit: 'Net profit',
};

export async function salesReport(from: string, to: string, group: 'day' | 'week' | 'month' | 'year') {
  const sb = await supabaseServer();
  const { data, error } = await sb.rpc('sales_report', { p_from: from, p_to: to, p_group: group });
  if (error) throw new Error(error.message);
  // bigint arrives as string from PostgREST in some setups; normalise to numbers (paise fit easily).
  return ((data ?? []) as Record<string, string | number>[]).map((r) => {
    const o: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(r)) o[k] = k === 'period' ? String(v) : Number(v);
    return o as unknown as ReportRow;
  });
}

export function totals(rows: ReportRow[]) {
  const t = { orders: 0, units: 0 } as Record<string, number>;
  for (const r of rows) for (const k of ['orders', 'units', ...MONEY_COLS] as const) t[k] = (t[k] ?? 0) + Number(r[k]);
  return t;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function periodLabel(period: string, group: string) {
  const d = new Date(period + 'T00:00:00');
  if (group === 'year') return String(d.getFullYear());
  if (group === 'month') return d.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' });
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}
