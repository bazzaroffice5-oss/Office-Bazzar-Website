import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { checkDistributedRateLimit } from '@/lib/distributed/coordinator';

export async function proxy(request: NextRequest) {
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();

  // 1. Domain Canonicalization:
  // If request arrives at non-WWW apex domain (officebazzar.com), permanently redirect (HTTP 301) to official primary domain (www.officebazzar.com)
  if (host === 'officebazzar.com') {
    const url = request.nextUrl.clone();
    url.protocol = 'https';
    url.host = 'www.officebazzar.com';
    return NextResponse.redirect(url, 301);
  }

  const ip =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    '127.0.0.1';

  const pathname = request.nextUrl.pathname;
  const method = request.method.toUpperCase();

  // 1b. Legacy Google-Indexed Product URLs (e.g. /kent-kl320-lamination-machine/pid-2005016299, /product/<slug>/pid-<id>, or /foo-pid-12345)
  // Permanently redirect (HTTP 301) to /product/<cleanSlug>; leave unknown bare /pid-<id> as 404.
  if (method === 'GET' || method === 'HEAD') {
    const legacyProductPidMatch = pathname.match(/^\/product\/([^/]+)\/pid-([a-zA-Z0-9_-]+)\/?$/i);
    const legacyPidSlashMatch = !legacyProductPidMatch
      ? pathname.match(/^\/([^/]+)\/pid-([a-zA-Z0-9_-]+)\/?$/i)
      : null;
    const legacyPidInlineMatch = !legacyProductPidMatch && !legacyPidSlashMatch
      ? pathname.match(/^\/([^/]+)-pid-([a-zA-Z0-9_-]+)\/?$/i)
      : null;
    const legacyPidOnlyMatch = !legacyProductPidMatch && !legacyPidSlashMatch && !legacyPidInlineMatch
      ? pathname.match(/^\/pid-([a-zA-Z0-9_-]+)\/?$/i)
      : null;

    if (legacyProductPidMatch || legacyPidSlashMatch || legacyPidInlineMatch || legacyPidOnlyMatch) {
      const KNOWN_PID_SLUGS: Record<string, string> = {
        '2005016299': 'kent-ks-12-lamination-machine',
      };
      const rawSlug = (
        legacyProductPidMatch?.[1] ||
        legacyPidSlashMatch?.[1] ||
        legacyPidInlineMatch?.[1] ||
        ''
      )
        .toLowerCase()
        .trim()
        .replace(/(?:\/|-)?pid-[a-z0-9_-]+$/i, '')
        .trim();
      const rawPid = (
        legacyProductPidMatch?.[2] ||
        legacyPidSlashMatch?.[2] ||
        legacyPidInlineMatch?.[2] ||
        legacyPidOnlyMatch?.[1] ||
        ''
      )
        .toLowerCase()
        .trim();
      const targetSlug = KNOWN_PID_SLUGS[rawPid] || rawSlug;

      // Guard: only 301 when a clean target slug exists (never redirect bare unknown /pid-<id>, and never emit /pid- in destination)
      if (targetSlug && !/(?:^|\/)pid-/i.test(targetSlug)) {
        const redirectUrl = request.nextUrl.clone();
        redirectUrl.pathname = `/product/${encodeURIComponent(targetSlug)}`;
        redirectUrl.search = '';
        return NextResponse.redirect(redirectUrl, 301);
      }
    }
  }

  // 2. Cross-Instance Distributed Rate Limiting for Sensitive Endpoints
  if (pathname === '/api/auth/send-otp') {
    const rate = await checkDistributedRateLimit(`otp-send:${ip}`, 3, 300);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many verification code requests. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (pathname === '/api/auth/verify-otp') {
    const rate = await checkDistributedRateLimit(`otp-verify:${ip}`, 10, 300);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many verification attempts. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const rate = await checkDistributedRateLimit(`auth-login:${ip}`, 10, 300);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many login requests. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const rate = await checkDistributedRateLimit(`auth-register:${ip}`, 5, 300);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many registration requests. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (
    method === 'POST' &&
    (pathname === '/api/blog-admin/login' ||
      pathname === '/api/product-admin/login' ||
      pathname === '/api/analytics-admin/login')
  ) {
    const rate = await checkDistributedRateLimit(`admin-login:${pathname}:${ip}`, 8, 300);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many login attempts. Please wait before retrying.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (pathname === '/api/orders/create' && method === 'POST') {
    const rate = await checkDistributedRateLimit(`order-create:${ip}`, 20, 60);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Checkout rate limit exceeded. Please wait a moment before trying again.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  if (pathname === '/api/quotations/create' && method === 'POST') {
    const rate = await checkDistributedRateLimit(`quote-create:${ip}`, 20, 60);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Quotation submission rate limit exceeded. Please wait a moment.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }
  }

  // 3. CSRF / Origin Header Verification on Mutating State Requests (Exempting Webhooks)
  if (
    (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') &&
    pathname.startsWith('/api/') &&
    !pathname.startsWith('/api/webhooks/')
  ) {
    const origin = request.headers.get('origin');

    if (origin && host) {
      try {
        const originUrl = new URL(origin);
        const hostWithoutPort = host.split(':')[0].toLowerCase();
        const originHostname = originUrl.hostname.toLowerCase();

        const isAllowed =
          originHostname === hostWithoutPort ||
          originHostname === 'officebazzar.com' ||
          originHostname.endsWith('.officebazzar.com') ||
          (process.env.NODE_ENV !== 'production' &&
            (originHostname === 'localhost' || originHostname === '127.0.0.1'));

        if (!isAllowed) {
          return NextResponse.json(
            { error: 'Forbidden: Cross-site request rejected.' },
            { status: 403 }
          );
        }
      } catch {
        return NextResponse.json(
          { error: 'Forbidden: Invalid request origin.' },
          { status: 403 }
        );
      }
    }
  }

  // 4. Security Headers Injection
  const response = NextResponse.next();
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(), payment=(self)'
  );

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static assets, fonts, images, and metadata files
     */
    '/((?!_next/static|_next/image|images/|assets/|favicon.ico|robots.txt|sitemap.xml|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|css|js|map)$).*)',
  ],
};
