import 'server-only';
import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { hmacSha256Hex, safeEqual } from '@/lib/security';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { publicEnv } from '@/lib/public-env';
import { productImageUrl } from '@/lib/storage';
import { inr } from '@/lib/money';

// ───────── Calls FROM the agent ─────────
// Every /api/agent/v1 route starts with this: API key check + rate limit. Returns a response to send back on failure.
export async function agentGate(req: NextRequest): Promise<NextResponse | null> {
  const key = env().AGENT_API_KEY;
  if (!key) return NextResponse.json({ error: 'agent_api_not_configured' }, { status: 503 });
  if (!safeEqual(req.headers.get('authorization'), `Bearer ${key}`)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { data: allowed } = await supabaseAdmin().rpc('hit_rate_limit', { p_bucket: 'agent-api', p_max: 300, p_window_seconds: 60 });
  if (allowed === false) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { 'Retry-After': '60' } });
  return null;
}

// Database "policy" answers (no consent, weekly cap…) are not server errors: the agent should just move on.
export function agentResult(r: Record<string, unknown> | null, okStatus = 200) {
  if (!r) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (typeof r.error === 'string') return NextResponse.json(r, { status: r.error === 'agent_disabled' ? 503 : 422 });
  return NextResponse.json(r, { status: okStatus });
}

type RawProduct = { slug: string; image_path: string | null; price_paise: number | null; mrp_paise: number | null; [k: string]: unknown };
// Adds the links and formatted prices the agent will want to put in a message.
export function decorateProduct(p: RawProduct) {
  return {
    ...p,
    url: `${publicEnv.siteUrl}/product/${p.slug}`,
    image_url: p.image_path ? new URL(productImageUrl(p.image_path), publicEnv.siteUrl).toString() : null,
    price: p.price_paise != null ? inr(p.price_paise) : null,
    mrp: p.mrp_paise != null ? inr(p.mrp_paise) : null,
  };
}
export function decorateContext(c: Record<string, unknown> | null) {
  if (!c) return null;
  return { ...c, products: ((c.products as RawProduct[] | undefined) ?? []).map(decorateProduct) };
}

// ───────── Calls TO the agent ─────────
// Signed like Stripe/Meta webhooks: X-Trendyy-Signature = sha256=HMAC(secret, "<timestamp>.<body>").
// The agent must recompute it and reject anything older than 5 minutes.
export function signAgentPayload(secret: string, timestamp: number, body: string) {
  return 'sha256=' + hmacSha256Hex(secret, `${timestamp}.${body}`);
}

export async function forwardToAgent(event: Record<string, unknown>) {
  const e = env();
  if (!e.AGENT_WEBHOOK_URL || !e.AGENT_WEBHOOK_SECRET) return;
  const body = JSON.stringify({ ...event, sent_at: new Date().toISOString() });
  const ts = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(e.AGENT_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Trendyy-Timestamp': String(ts), 'X-Trendyy-Signature': signAgentPayload(e.AGENT_WEBHOOK_SECRET, ts, body) },
      body, cache: 'no-store', signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) console.error(`agent webhook ${res.status}`);
  } catch (err) {
    console.error('agent webhook failed:', String(err));
  }
}
