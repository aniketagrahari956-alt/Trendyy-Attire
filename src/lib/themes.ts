// Storefront colour themes for seasons, festivals and occasions.
// A theme is nine colour tokens that replace the Linen defaults in globals.css, plus a decorative motif.
// Everything here is plain data + maths so it can be unit-tested and used on server and client.

export const TOKENS = ['bg', 'ink', 'mute', 'line', 'surf', 'tint', 'acc', 'on_acc', 'card'] as const;
export type Token = (typeof TOKENS)[number];
export type ThemeTokens = Record<Token, string>;

export const MOTIFS = ['none', 'lights', 'rangoli', 'colours', 'crescent', 'snow', 'sun', 'rain', 'petals', 'leaves', 'stars', 'confetti'] as const;
export type Motif = (typeof MOTIFS)[number];
export const MOTIF_LABEL: Record<Motif, string> = {
  none: 'None', lights: 'Diya lights', rangoli: 'Rangoli', colours: 'Holi colours', crescent: 'Crescent & stars', snow: 'Snowfall',
  sun: 'Summer sun', rain: 'Monsoon rain', petals: 'Petals', leaves: 'Harvest leaves', stars: 'Stars', confetti: 'Confetti',
};

export const KINDS = ['season', 'festival', 'occasion', 'sale'] as const;
export type CampaignKind = (typeof KINDS)[number];

export const BASE_THEME: ThemeTokens = {
  bg: '#f9faf6', ink: '#1e231c', mute: '#6d7569', line: '#e0e5db', surf: '#e9efe3', tint: '#dfe7d9', acc: '#4f6646', on_acc: '#f9faf6', card: '#ffffff',
};

// ───────── Colour maths (WCAG 2.x) ─────────
const HEX = /^#[0-9a-fA-F]{6}$/;
export const isHex = (v: unknown): v is string => typeof v === 'string' && HEX.test(v);

function rgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function toHex([r, g, b]: number[]): string {
  return "#" + [r, g, b].map((c = 0) => Math.round(Math.min(255, Math.max(0, c))).toString(16).padStart(2, "0")).join("");
}
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a); const y = rgb(b);
  return toHex(x.map((c, i) => c + ((y[i] ?? c) - c) * t));
}
export function luminance(hex: string): number {
  const lin = rgb(hex).map((c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}
export function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (l1 + 0.05) / (l2 + 0.05);
}

// The three colours a person picks; the rest are derived so the shop stays readable.
export function deriveTheme(base: { bg: string; ink: string; acc: string }): ThemeTokens {
  const { bg, ink, acc } = base;
  // Muted text: as light as possible while still readable (4.5:1) on the background.
  let t = 0.55; let mute = mix(ink, bg, t);
  while (contrast(mute, bg) < 4.6 && t > 0) { t -= 0.05; mute = mix(ink, bg, t); }
  const onAcc = [bg, '#ffffff', ink].sort((x, y) => contrast(y, acc) - contrast(x, acc))[0]!;
  return {
    bg, ink, acc, mute,
    line: mix(ink, bg, 0.87),
    surf: mix(acc, bg, 0.9),
    tint: mix(acc, bg, 0.82),
    on_acc: onAcc,
    card: luminance(bg) > 0.5 ? '#ffffff' : mix(bg, ink, 0.06),
  };
}

export type ThemeCheck = { ok: boolean; problems: string[] };
// Rules every theme must meet before it can go live.
export function checkTheme(t: ThemeTokens): ThemeCheck {
  const problems: string[] = [];
  for (const k of TOKENS) if (!isHex(t[k])) problems.push(`${k} is not a #rrggbb colour`);
  if (problems.length) return { ok: false, problems };
  if (luminance(t.bg) < 0.6) problems.push('Background is too dark. Pick a light background so text boxes and product photos stay readable.');
  if (contrast(t.ink, t.bg) < 7) problems.push(`Text on background is ${contrast(t.ink, t.bg).toFixed(1)}:1; it needs 7:1 or more.`);
  if (contrast(t.mute, t.bg) < 4.5) problems.push(`Muted text on background is ${contrast(t.mute, t.bg).toFixed(1)}:1; it needs 4.5:1.`);
  if (contrast(t.on_acc, t.acc) < 4.5) problems.push(`Button text on the accent colour is ${contrast(t.on_acc, t.acc).toFixed(1)}:1; it needs 4.5:1. Pick a darker accent.`);
  if (contrast(t.acc, t.bg) < 3) problems.push('Accent colour is too faint against the background for links and badges.');
  return { ok: problems.length === 0, problems };
}

// Only #rrggbb values ever reach the page's <style> tag (the database enforces the same rule).
export function themeCss(t: Partial<ThemeTokens> | null | undefined): string {
  if (!t) return '';
  const vars = TOKENS.filter((k) => isHex(t[k])).map((k) => `--${k === 'on_acc' ? 'on-acc' : k}:${t[k]}`);
  return vars.length ? `:root{${vars.join(';')}}` : '';
}

// ───────── Ready-made looks ─────────
export type Preset = {
  id: string; name: string; kind: CampaignKind; when: string; motif: Motif; theme: ThemeTokens;
  hero: { kicker: string; title: string; text: string; cta: string }; announce: string;
};
const p = (id: string, name: string, kind: CampaignKind, when: string, motif: Motif, colours: { bg: string; ink: string; acc: string },
  hero: Preset['hero'], announce: string): Preset => ({ id, name, kind, when, motif, theme: deriveTheme(colours), hero, announce });

export const PRESETS: Preset[] = [
  p('linen', 'Linen (everyday)', 'season', 'Any time', 'none', { bg: BASE_THEME.bg, ink: BASE_THEME.ink, acc: BASE_THEME.acc },
    { kicker: 'New season', title: 'Everyday menswear, *made easy*', text: 'Shirts, denim and layers, delivered across India.', cta: 'Shop the collection' },
    'Pay with UPI and get an extra *5% off*'),
  p('summer', 'Summer', 'season', 'Apr–Jun', 'sun', { bg: '#fffaf1', ink: '#2a1f14', acc: '#a4431a' },
    { kicker: 'The summer edit', title: 'Light layers for *long days*', text: 'Linen shirts, breathable cottons and easy shorts.', cta: 'Shop summer' },
    'Breathable cottons are here · *Free shipping* over ₹999'),
  p('monsoon', 'Monsoon', 'season', 'Jul–Sep', 'rain', { bg: '#f4f8f9', ink: '#14232a', acc: '#1d5a6e' },
    { kicker: 'Monsoon ready', title: 'Quick-dry, *rain-proof* style', text: 'Layers and fabrics that handle the drizzle.', cta: 'Shop monsoon' },
    'Monsoon picks that dry fast · *Shop now*'),
  p('winter', 'Winter', 'season', 'Nov–Feb', 'snow', { bg: '#f6f7fa', ink: '#1b2130', acc: '#2e4877' },
    { kicker: 'Winter layers', title: 'Built for *city winters*', text: 'Jackets, hoodies and knits that layer well.', cta: 'Shop winter' },
    'Jackets and hoodies restocked · *Free shipping* over ₹999'),
  p('wedding', 'Wedding season', 'occasion', 'Oct–Feb', 'petals', { bg: '#fdf8f2', ink: '#2a1913', acc: '#8a1c2b' },
    { kicker: 'The wedding edit', title: 'Dressed for *every function*', text: 'Kurtas, bandhgalas and sharp shirts from haldi to reception.', cta: 'Shop the edit' },
    'Wedding season is here · Ethnic wear *ships in 24 hours*'),
  p('diwali', 'Diwali', 'festival', 'Oct–Nov (by the calendar)', 'lights', { bg: '#fff8ec', ink: '#2a1507', acc: '#963311' },
    { kicker: 'Festive edit', title: 'Light up *Diwali*', text: 'Festive kurtas and celebration shirts, delivered before the big night.', cta: 'Shop festive' },
    'Order by the *Dhanteras* cut-off for Diwali delivery'),
  p('navratri', 'Navratri & Durga Puja', 'festival', 'Sep–Oct', 'rangoli', { bg: '#fff9f1', ink: '#2a170b', acc: '#a52f18' },
    { kicker: 'Nine nights', title: 'Colour for *every night*', text: 'Kurtas and festive shirts for garba, dandiya and pandal hopping.', cta: 'Shop festive' },
    'Festive kurtas in *nine colours*'),
  p('holi', 'Holi', 'festival', 'Feb–Mar', 'colours', { bg: '#fffafd', ink: '#211a2d', acc: '#a6215f' },
    { kicker: 'Holi hai', title: 'Play in *white*', text: 'Easy white kurtas and tees made for a colourful day.', cta: 'Shop Holi' },
    'Holi whites from *₹499*'),
  p('eid', 'Eid', 'festival', 'By the moon sighting', 'crescent', { bg: '#f7faf6', ink: '#12251a', acc: '#1b5e42' },
    { kicker: 'Eid Mubarak', title: 'Festive and *refined*', text: 'Pathani suits, kurtas and fine shirts for Eid.', cta: 'Shop Eid' },
    'Eid festive wear · *Express delivery* in metro cities'),
  p('christmas', 'Christmas & New Year', 'festival', 'Dec', 'snow', { bg: '#fbf8f3', ink: '#1f2a22', acc: '#a3262f' },
    { kicker: 'The holiday edit', title: 'Dressed up for *the season*', text: 'Party shirts, cosy knits and gifting picks.', cta: 'Shop the edit' },
    'Order by *21 Dec* for Christmas delivery in metro cities'),
  p('rakhi', 'Raksha Bandhan', 'festival', 'Aug', 'stars', { bg: '#fff8f6', ink: '#2a1614', acc: '#9f2d43' },
    { kicker: 'Rakhi gifting', title: 'Gifts he’ll *actually wear*', text: 'Shirts and tees that make easy, thoughtful gifts.', cta: 'Shop gifts' },
    'Rakhi gifting · *Gift wrap* on request'),
  p('harvest', 'Pongal, Onam, Lohri, Baisakhi', 'festival', 'Jan / Apr / Aug–Sep', 'leaves', { bg: '#fbfaf2', ink: '#1e2311', acc: '#56661a' },
    { kicker: 'Harvest festival', title: 'Celebrate the *harvest*', text: 'Veshtis, kurtas and crisp cotton shirts.', cta: 'Shop festive' },
    'Harvest festival picks · *Free shipping* over ₹999'),
  p('independence', 'Independence & Republic Day', 'occasion', '15 Aug / 26 Jan', 'confetti', { bg: '#fbfbf7', ink: '#1a2333', acc: '#1d5c39' },
    { kicker: 'Made in India', title: 'Proudly *made in India*', text: 'Homegrown fabrics, cut and stitched here.', cta: 'Shop the sale' },
    'Freedom sale · *Extra 10%* on Indian cottons'),
  p('new-year', 'New Year', 'occasion', '31 Dec–1 Jan', 'stars', { bg: '#f7f6f4', ink: '#17161c', acc: '#5a3d9e' },
    { kicker: 'New year, new fits', title: 'Start the year *sharp*', text: 'Party shirts and fresh basics for the new year.', cta: 'Shop new in' },
    'New year, new wardrobe · *Shop new in*'),
  p('valentines', 'Valentine’s Day', 'occasion', '14 Feb', 'petals', { bg: '#fff7f7', ink: '#2a1418', acc: '#a8243b' },
    { kicker: 'Date-night edit', title: 'Look good, *feel good*', text: 'Shirts and knits for dinner dates and gifting.', cta: 'Shop the edit' },
    'Date-night picks · *Delivered in time*'),
  p('end-of-season', 'End of season sale', 'sale', 'Jan / Jul', 'none', { bg: '#fbfbf8', ink: '#151515', acc: '#a41f16' },
    { kicker: 'Sale', title: 'End of season *sale*', text: 'Up to 40% off last season’s favourites while sizes last.', cta: 'Shop the sale' },
    'End of season sale · *Up to 40% off*'),
];

export const presetById = (id: string | null | undefined) => PRESETS.find((x) => x.id === id) ?? null;
