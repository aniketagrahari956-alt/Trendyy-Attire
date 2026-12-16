import 'server-only';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';

// Generate exact types once the project exists: npx supabase gen types typescript --project-id <id> > src/lib/supabase/types.ts
type Database = any;

// Service-role client: BYPASSES row-level security. Use only in webhooks, cron jobs and
// server actions AFTER the caller has been checked. Never import this from client code.
let admin: SupabaseClient<Database> | undefined;

export function supabaseAdmin(): SupabaseClient<Database> {
  const e = env();
  admin ??= createClient<Database>(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return admin;
}
