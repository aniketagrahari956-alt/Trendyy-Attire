import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';

// Runs before every page: refreshes the Supabase session cookie and sets a strict,
// per-request Content-Security-Policy (blocks injected scripts, clickjacking and data leaks).
export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const supabase = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const isDev = process.env.NODE_ENV === 'development';
  const csp = [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://sdk.cashfree.com https://www.googletagmanager.com${isDev ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data: blob: ${supabase} https://*.cashfree.com https://www.googletagmanager.com https://*.google-analytics.com`,
    `font-src 'self' data:`,
    `connect-src 'self' ${supabase} ${supabase.replace('https://', 'wss://')} https://*.cashfree.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com`,
    `frame-src https://*.cashfree.com`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `frame-ancestors 'none'`,
    `upgrade-insecure-requests`,
  ].join('; ');

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);

  let response = NextResponse.next({ request: { headers: requestHeaders } });

  const sb = createServerClient(supabase, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '', {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request: { headers: requestHeaders } });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // Do not put code between createServerClient and getUser: it keeps the session fresh.
  const { data } = await sb.auth.getUser();

  // Quick gate for the back office (the real checks happen again in the page and in the database).
  if (request.nextUrl.pathname.startsWith('/admin') && !data.user) {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '?next=/admin';
    return NextResponse.redirect(url);
  }

  response.headers.set('Content-Security-Policy', csp);
  if (request.nextUrl.pathname.startsWith('/admin') || request.nextUrl.pathname.startsWith('/account')) {
    response.headers.set('Cache-Control', 'private, no-store');
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }
  return response;
}

export const config = {
  matcher: [
    {
      source: '/((?!api/|_next/static|_next/image|img/|favicon.ico|robots.txt|sitemap.xml).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
};
