// GST bill maths. Pure functions (no database) so they can be unit-tested.
// Prices in this shop INCLUDE GST, so tax is worked backwards from each line's final amount.
import { stateCode, type Business } from '@/lib/growth-schemas';

export type InvoiceItem = { product_name: string; sku: string; size: string; color_name: string; qty: number; gst_rate: number; line_total_paise: number; hsn_code: string | null };
export type InvoiceLine = InvoiceItem & { taxable_paise: number; cgst_paise: number; sgst_paise: number; igst_paise: number };
export type InvoiceTotals = { taxable: number; cgst: number; sgst: number; igst: number; total: number };

export function splitTax(amountInclPaise: number, rate: number, intraState: boolean) {
  const taxable = Math.round((amountInclPaise * 100) / (100 + rate));
  const tax = amountInclPaise - taxable;
  if (!intraState) return { taxable, cgst: 0, sgst: 0, igst: tax };
  const cgst = Math.floor(tax / 2);
  return { taxable, cgst, sgst: tax - cgst, igst: 0 };
}

export function buildInvoice(
  items: InvoiceItem[], shippingPaise: number, business: Pick<Business, 'state' | 'gstin'>, shipToState: string,
): { lines: InvoiceLine[]; totals: InvoiceTotals; intraState: boolean; registered: boolean; placeOfSupply: string } {
  const registered = Boolean(business.gstin);
  const from = stateCode(business.state);
  const to = stateCode(shipToState);
  // Same state → CGST + SGST; different (or unknown) state → IGST.
  const intraState = Boolean(from && to && from === to);
  const lines: InvoiceLine[] = items.map((i) => {
    const t = registered ? splitTax(i.line_total_paise, Number(i.gst_rate), intraState) : { taxable: i.line_total_paise, cgst: 0, sgst: 0, igst: 0 };
    return { ...i, taxable_paise: t.taxable, cgst_paise: t.cgst, sgst_paise: t.sgst, igst_paise: t.igst };
  });
  if (shippingPaise > 0) {
    // Delivery is part of supplying the goods, so it takes the main item's rate (highest rate on the bill).
    const rate = Math.max(0, ...items.map((i) => Number(i.gst_rate)));
    const t = registered ? splitTax(shippingPaise, rate, intraState) : { taxable: shippingPaise, cgst: 0, sgst: 0, igst: 0 };
    lines.push({ product_name: 'Shipping & handling', sku: '', size: '', color_name: '', qty: 1, gst_rate: rate, line_total_paise: shippingPaise,
      hsn_code: null, taxable_paise: t.taxable, cgst_paise: t.cgst, sgst_paise: t.sgst, igst_paise: t.igst });
  }
  const sum = (k: keyof InvoiceLine) => lines.reduce((a, l) => a + Number(l[k]), 0);
  return {
    lines, intraState, registered,
    placeOfSupply: to ? `${shipToState} (${to})` : shipToState,
    totals: { taxable: sum('taxable_paise'), cgst: sum('cgst_paise'), sgst: sum('sgst_paise'), igst: sum('igst_paise'), total: sum('line_total_paise') },
  };
}

// 1,23,45,678.50 → "Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight and Fifty Paise Only"
const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function below100(n: number) { return n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`; }
function below1000(n: number) { return n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' + below100(n % 100) : ''}` : below100(n); }
function words(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1e3); n %= 1e3;
  if (crore) parts.push(`${words(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}
export function amountInWords(paise: number): string {
  const p = Math.max(0, Math.round(paise));
  const r = Math.floor(p / 100); const ps = p % 100;
  return `Rupees ${words(r)}${ps ? ` and ${below100(ps)} Paise` : ''} Only`;
}
