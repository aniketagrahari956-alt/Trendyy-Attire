'use client';
import { createBrowserClient } from '@supabase/ssr';
import { publicEnv } from '@/lib/public-env';

let client: ReturnType<typeof createBrowserClient> | undefined;

export function supabaseBrowser() {
  client ??= createBrowserClient(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey);
  return client;
}
