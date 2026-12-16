// All money is handled as integer paise. Formatting happens only at the edge.
const fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });

export function inr(paise: number | null | undefined) {
  const p = Number(paise ?? 0);
  return fmt.format(Math.round(p) / 100).replace(/\.00$/, '');
}

// "1,299.50" → 129950. Returns null for anything that is not a clean rupee amount.
export function rupeesToPaise(input: string | null | undefined): number | null {
  const s = String(input ?? '').replace(/[,\s₹]/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(s)) return null;
  const [r, d = ''] = s.split('.');
  return Number(r) * 100 + Number(d.padEnd(2, '0'));
}

export function percentOff(price: number, mrp: number) {
  return mrp > price ? Math.round((1 - price / mrp) * 100) : 0;
}
