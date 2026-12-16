import 'server-only';
import { env } from '@/lib/env';
import { hmacSha256Hex, safeEqual } from '@/lib/security';
import { cleanWaParam } from '@/lib/growth-schemas';

export function whatsappEnabled() {
  const e = env();
  return Boolean(e.WHATSAPP_PHONE_NUMBER_ID && e.WHATSAPP_ACCESS_TOKEN);
}

// Business-initiated WhatsApp messages must use templates approved in Meta Business Manager.
// The exact template texts to submit are listed in docs/GROWTH.md ("WhatsApp templates").
export type WaMessage = {
  to: string;                   // 10-digit Indian mobile
  template?: string;            // approved template name, or…
  text?: string;                // …free text (only inside the 24-hour window after the customer wrote to us)
  lang?: string;
  params?: string[];            // body {{1}}, {{2}}, …
  buttonParam?: string | null;  // suffix for a URL button with a {{1}} in its link
  headerImage?: string | null;  // https link for an image header
};

export class WaError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) { super(message); }
}

export function buildPayload(m: WaMessage) {
  const base = { messaging_product: 'whatsapp', recipient_type: 'individual', to: `91${m.to}` };
  if (!m.template) return { ...base, type: 'text', text: { preview_url: true, body: String(m.text ?? '').slice(0, 4096) } };
  const components: Record<string, unknown>[] = [];
  if (m.headerImage) components.push({ type: 'header', parameters: [{ type: 'image', image: { link: m.headerImage } }] });
  if (m.params?.length) components.push({ type: 'body', parameters: m.params.map((t) => ({ type: 'text', text: cleanWaParam(t) })) });
  if (m.buttonParam) components.push({ type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: m.buttonParam.slice(0, 200) }] });
  return { ...base, type: 'template', template: { name: m.template, language: { code: m.lang ?? 'en' }, components } };
}

// Sends one message. Returns Meta's message id (used to match delivery receipts).
export async function waSend(m: WaMessage): Promise<{ id: string | null; skipped?: boolean }> {
  if (!whatsappEnabled()) return { id: null, skipped: true };
  if (!/^[6-9]\d{9}$/.test(m.to)) throw new WaError('Not a valid Indian mobile number', 400, false);
  const e = env();
  const res = await fetch(`https://graph.facebook.com/${e.WHATSAPP_GRAPH_VERSION}/${e.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${e.WHATSAPP_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(buildPayload(m)),
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json().catch(() => ({}))) as { messages?: { id?: string }[]; error?: { message?: string; code?: number } };
  if (!res.ok) {
    // 429 / 5xx and Meta's throttling codes are worth retrying; template or number problems are not.
    const retry = res.status === 429 || res.status >= 500 || [4, 80007, 130429, 131048, 131056].includes(Number(body.error?.code));
    throw new WaError(`WhatsApp ${res.status}: ${String(body.error?.message ?? 'send failed').slice(0, 200)}`, res.status, retry);
  }
  return { id: body.messages?.[0]?.id ?? null };
}

// Kept for the order notifications.
export async function sendWhatsAppTemplate(toPhone10: string, template: string, params: string[], buttonParam?: string | null) {
  if (!whatsappEnabled() || !/^[6-9]\d{9}$/.test(toPhone10)) return { skipped: true, id: null };
  const r = await waSend({ to: toPhone10, template, params, buttonParam });
  return { skipped: false, id: r.id };
}

// Meta signs every webhook: X-Hub-Signature-256: sha256=<HMAC of raw body with the app secret>
export function verifyWhatsAppSignature(rawBody: string, header: string | null) {
  const secret = env().WHATSAPP_APP_SECRET;
  if (!secret || !header?.startsWith('sha256=')) return false;
  return safeEqual('sha256=' + hmacSha256Hex(secret, rawBody), header);
}
