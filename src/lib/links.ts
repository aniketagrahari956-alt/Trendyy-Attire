import 'server-only';
import { env } from '@/lib/env';
import { hmacSha256Hex, safeEqual } from '@/lib/security';

// Bill links carry a signature so customers can open their own bill from WhatsApp without signing in,
// while nobody can open someone else's bill by changing the number. Rotate LINK_SIGNING_SECRET to revoke all links.
export function invoiceToken(orderNumber: number | string): string | null {
  const s = env().LINK_SIGNING_SECRET;
  return s ? hmacSha256Hex(s, `invoice:${orderNumber}`).slice(0, 32) : null;
}

export function verifyInvoiceToken(orderNumber: number | string, token: string | null | undefined): boolean {
  const expected = invoiceToken(orderNumber);
  return Boolean(expected && token && /^[0-9a-f]{32}$/.test(token) && safeEqual(expected, token));
}

export function invoicePath(orderNumber: number | string): string {
  const t = invoiceToken(orderNumber);
  return `/invoice/${orderNumber}${t ? `?t=${t}` : ''}`;
}

// WhatsApp URL buttons use a fixed base set in Meta ("https://your-domain/invoice/{{1}}") plus this suffix.
export const invoiceButtonParam = (orderNumber: number | string) => invoicePath(orderNumber).slice('/invoice/'.length);
