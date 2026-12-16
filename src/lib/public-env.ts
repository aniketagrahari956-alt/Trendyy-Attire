// Values that are safe in the browser. Nothing secret may ever be added here.
export const publicEnv = {
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  cashfreeMode: (process.env.NEXT_PUBLIC_CASHFREE_MODE === 'production' ? 'production' : 'sandbox') as 'production' | 'sandbox',
  gaId: process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? '',
};
