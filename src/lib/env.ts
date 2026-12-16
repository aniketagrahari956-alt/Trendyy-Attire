import 'server-only';
import { z } from 'zod';

// Fail fast with a clear message when a required setting is missing.
// Optional integrations (WhatsApp, Shiprocket, GA) simply switch off when their keys are absent.
const opt = z.string().trim().min(1).optional().or(z.literal('').transform(() => undefined));
// Long random secrets (generate with: openssl rand -hex 32).
const secret = z.string().trim().min(32, 'must be at least 32 characters').optional().or(z.literal('').transform(() => undefined));

const schema = z.object({
  NEXT_PUBLIC_SITE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  NEXT_PUBLIC_CASHFREE_MODE: z.enum(['sandbox', 'production']),
  CASHFREE_CLIENT_ID: z.string().min(6),
  CASHFREE_CLIENT_SECRET: z.string().min(10),
  CASHFREE_API_VERSION: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default('2025-01-01'),
  SHIPROCKET_EMAIL: opt,
  SHIPROCKET_PASSWORD: opt,
  SHIPROCKET_PICKUP_LOCATION: z.string().default('Primary'),
  SHIPROCKET_WEBHOOK_TOKEN: opt,
  WHATSAPP_PHONE_NUMBER_ID: opt,
  WHATSAPP_ACCESS_TOKEN: opt,
  WHATSAPP_APP_SECRET: opt,
  WHATSAPP_VERIFY_TOKEN: opt,
  WHATSAPP_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default('v23.0'),
  RESEND_API_KEY: opt,
  EMAIL_FROM: z.string().default('Trendyy Attire <orders@example.com>'),
  EMAIL_REPLY_TO: opt,
  NEXT_PUBLIC_GA_MEASUREMENT_ID: opt,
  GA_API_SECRET: opt,
  CRON_SECRET: opt,
  // Signs the bill links sent on WhatsApp/email so customers can open them without signing in.
  LINK_SIGNING_SECRET: secret,
  // The separately-built WhatsApp agent: its API key, and where we forward incoming WhatsApp messages.
  AGENT_API_KEY: secret,
  AGENT_WEBHOOK_URL: z.url({ protocol: /^https$/ }).optional().or(z.literal('').transform(() => undefined)),
  AGENT_WEBHOOK_SECRET: secret,
});

let cached: z.infer<typeof schema> | undefined;

export function env() {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const names = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
      throw new Error(`Missing or invalid environment settings: ${names}. See .env.example.`);
    }
    cached = parsed.data;
  }
  return cached;
}
