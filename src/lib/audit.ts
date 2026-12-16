import 'server-only';
import { supabaseAdmin } from '@/lib/supabase/admin';

// Append-only record of who changed what in the back office. Only the owner can read it; nobody can edit it.
export async function audit(actor: string, action: string, entity: string, entityId: string | null, data: Record<string, unknown> = {}) {
  const { error } = await supabaseAdmin().from('audit_log').insert({ actor, action, entity, entity_id: entityId, data });
  if (error) console.error('audit failed:', error.message);
}
