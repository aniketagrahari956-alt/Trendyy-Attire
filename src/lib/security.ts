import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

export function hmacSha256Hex(secret: string, data: string | Buffer) {
  return createHmac('sha256', secret).update(data).digest('hex');
}

// Constant-time comparison so attackers cannot guess secrets one character at a time.
export function safeEqual(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// Only allow redirects to our own pages (blocks "open redirect" phishing links).
export function safeNext(next: string | null | undefined, fallback = '/account') {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next.slice(0, 200);
}
