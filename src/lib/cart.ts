import 'server-only';
import { cookies } from 'next/headers';
import { z } from 'zod';

// The bag is a short list of variant ids and quantities in an httpOnly cookie.
// It holds NO prices: the database prices every quote and every order.
const Line = z.object({ v: z.uuid(), q: z.number().int().min(1).max(10) });
const Cart = z.array(Line).max(20);
export type CartLine = z.infer<typeof Line>;
const NAME = 'ta_cart';

export async function readCart(): Promise<CartLine[]> {
  const raw = (await cookies()).get(NAME)?.value;
  if (!raw) return [];
  try {
    const parsed = Cart.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export async function writeCart(lines: CartLine[]) {
  const merged = new Map<string, number>();
  for (const l of lines) merged.set(l.v, Math.min(10, (merged.get(l.v) ?? 0) + l.q));
  const clean = [...merged].map(([v, q]) => ({ v, q })).filter((l) => l.q > 0).slice(0, 20);
  (await cookies()).set(NAME, JSON.stringify(clean), {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 30,
  });
  return clean;
}

export const toRpcItems = (lines: CartLine[]) => lines.map((l) => ({ variant_id: l.v, qty: l.q }));
export const cartCount = (lines: CartLine[]) => lines.reduce((a, l) => a + l.q, 0);
