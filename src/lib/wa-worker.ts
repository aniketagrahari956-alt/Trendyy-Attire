import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { waSend, whatsappEnabled, WaError } from '@/lib/whatsapp';

type OutboxRow = {
  id: number; phone: string; kind: 'template' | 'text'; template: string | null; lang: string; params: string[];
  button_param: string | null; header_image: string | null; body: string | null;
};

// Sends the next batch from the WhatsApp outbox. Called every minute by cron (see docs/GROWTH.md).
// The database decides what may go out (consent, STOP, weekly cap, quiet hours, stock); this only delivers.
export async function processOutbox(limit = 40) {
  if (!whatsappEnabled()) return { skipped: 'WhatsApp is not connected' };
  const db = supabaseAdmin();
  const { data, error } = await db.rpc('wa_claim', { p_limit: limit });
  if (error) throw new Error(`wa_claim failed: ${error.message}`);
  const rows = (data ?? []) as OutboxRow[];
  let sent = 0; let failed = 0;
  const started = Date.now();
  for (const r of rows) {
    // Stay well inside a cron call's time budget; anything left is picked up next minute.
    if (Date.now() - started > 45_000) {
      await db.rpc('wa_mark', { p_id: r.id, p_ok: false, p_wa_id: null, p_error: 'Deferred to next run', p_retry: true });
      continue;
    }
    try {
      const res = r.kind === 'text'
        ? await waSend({ to: r.phone, text: r.body ?? '' })
        : await waSend({ to: r.phone, template: r.template!, lang: r.lang, params: r.params, buttonParam: r.button_param, headerImage: r.header_image });
      await db.rpc('wa_mark', { p_id: r.id, p_ok: true, p_wa_id: res.id, p_error: null, p_retry: false });
      sent++;
    } catch (e) {
      const retry = e instanceof WaError ? e.retryable : true;
      await db.rpc('wa_mark', { p_id: r.id, p_ok: false, p_wa_id: null, p_error: e instanceof Error ? e.message : 'send failed', p_retry: retry });
      failed++;
    }
  }
  return { claimed: rows.length, sent, failed };
}
