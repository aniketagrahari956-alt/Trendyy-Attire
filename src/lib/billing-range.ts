import { isoDate } from '@/lib/reports';

export type Group = 'day' | 'week' | 'month' | 'year';

// Turns ?preset=…&from=…&to=…&group=… into a safe date range.
export function readRange(sp: Record<string, string | undefined>) {
  const today = new Date();
  const y = today.getFullYear();
  // Indian financial year runs April → March.
  const fyStart = today.getMonth() >= 3 ? y : y - 1;
  const presets: Record<string, [string, string, Group]> = {
    '30d': [isoDate(new Date(Date.now() - 29 * 864e5)), isoDate(today), 'day'],
    month: [`${y}-${String(today.getMonth() + 1).padStart(2, '0')}-01`, isoDate(today), 'day'],
    fy: [`${fyStart}-04-01`, `${fyStart + 1}-03-31`, 'month'],
    lastfy: [`${fyStart - 1}-04-01`, `${fyStart}-03-31`, 'month'],
    year: [`${y}-01-01`, `${y}-12-31`, 'month'],
    all: [`${y - 5}-01-01`, isoDate(today), 'year'],
  };
  const preset = sp.preset && sp.preset in presets ? sp.preset : sp.from ? 'custom' : 'fy';
  const ok = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
  const [pf, pt, pg] = presets[preset] ?? presets.fy!;
  const from = preset === 'custom' ? ok(sp.from) ?? pf : pf;
  const to = preset === 'custom' ? ok(sp.to) ?? pt : pt;
  const group = (['day', 'week', 'month', 'year'] as const).find((g) => g === sp.group) ?? pg;
  return { preset, from, to, group };
}
