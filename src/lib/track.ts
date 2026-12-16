import 'server-only';
import { cookies } from 'next/headers';
import { supabaseServer } from '@/lib/supabase/server';

export const CONSENT_COOKIE = 'ta_consent';
export const VISITOR_COOKIE = 'ta_vid';
export type TrackKind = 'view_product' | 'add_to_cart' | 'begin_checkout' | 'search' | 'view_collection';

// Records a shopping signal for personalised follow-ups. The database stores it only with consent
// (cookie choice "Allow", or "Suggest products based on what I browse" in the account) and never fails the page.
export async function recordEvent(kind: TrackKind, productId?: string | null, variantId?: string | null, query?: string | null) {
  try {
    const jar = await cookies();
    const cookieOk = jar.get(CONSENT_COOKIE)?.value === 'yes';
    const sb = await supabaseServer();
    const { data: u } = await sb.auth.getUser();
    let visitor = jar.get(VISITOR_COOKIE)?.value ?? null;
    if (visitor && !/^[0-9a-f-]{36}$/.test(visitor)) visitor = null;
    if (!u.user && !cookieOk) return;
    if (u.user && visitor) {
      // Browsing done before signing in on this device now belongs to the account.
      await sb.rpc('claim_visitor_events', { p_visitor: visitor });
      try { jar.delete(VISITOR_COOKIE); } catch { /* read-only in server components */ }
      visitor = null;
    }
    if (!u.user && !visitor) {
      visitor = crypto.randomUUID();
      try {
        jar.set(VISITOR_COOKIE, visitor, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 30 });
      } catch { return; } // cannot set a cookie while rendering a page: skip this one
    }
    await sb.rpc('track_event', { p_kind: kind, p_product: productId ?? null, p_variant: variantId ?? null, p_query: query ?? null, p_visitor: visitor, p_cookie_ok: cookieOk });
  } catch (e) {
    console.error('track failed:', String(e));
  }
}
