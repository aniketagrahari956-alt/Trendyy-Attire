import 'server-only';
import { env } from '@/lib/env';

const esc = (s: unknown) =>
  String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]!);

export function emailEnabled() {
  return Boolean(env().RESEND_API_KEY);
}

export async function sendEmail(to: string, subject: string, html: string) {
  const e = env();
  if (!e.RESEND_API_KEY || !/^[^@\s<>]+@[^@\s<>]+\.[A-Za-z]{2,}$/.test(to)) return { skipped: true };
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${e.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: e.EMAIL_FROM, to: [to], subject, html, reply_to: e.EMAIL_REPLY_TO }),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Email send failed (${res.status})`);
  return { skipped: false };
}

// Plain, light email layout in the Linen colours. Every value is escaped.
export function emailLayout(title: string, lines: string[], cta?: { label: string; href: string }) {
  const btn = cta && /^https:\/\//.test(cta.href)
    ? `<p style="margin:28px 0"><a href="${esc(cta.href)}" style="background:#1e231c;color:#f9faf6;padding:14px 26px;border-radius:999px;text-decoration:none;font-weight:600">${esc(cta.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;background:#f9faf6;font-family:Arial,sans-serif;color:#1e231c">
  <div style="max-width:560px;margin:0 auto;padding:32px 24px">
    <p style="font-family:Georgia,serif;font-size:24px;margin:0 0 24px">Trendyy <i>Attire</i></p>
    <h1 style="font-family:Georgia,serif;font-weight:500;font-size:28px;margin:0 0 16px">${esc(title)}</h1>
    ${lines.map((l) => `<p style="font-size:15px;line-height:1.6;margin:0 0 10px">${esc(l)}</p>`).join('')}
    ${btn}
    <p style="font-size:12px;color:#6d7569;margin-top:36px">You are receiving this because you placed an order with Trendyy Attire.</p>
  </div></body></html>`;
}
