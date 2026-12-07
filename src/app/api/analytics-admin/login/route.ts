import { NextRequest, NextResponse } from 'next/server';
import {
  verifyAnalyticsCredentials,
  createAnalyticsSessionToken,
  ANALYTICS_COOKIE_NAME,
} from '@/lib/analytics/auth';
import {
  isValidSameSiteOrigin,
  getClientIp,
  checkLoginBruteForce,
  recordLoginFailure,
  clearLoginFailures,
} from '@/lib/auth/service';

export const dynamic = 'force-dynamic';

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  Pragma: 'no-cache',
};

export async function POST(req: NextRequest) {
  try {
    if (!isValidSameSiteOrigin(req)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Invalid request origin.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    const ip = getClientIp(req);
    const lock = await checkLoginBruteForce(`analytics-admin-login:ip:${ip}`);
    if (!lock.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many failed login attempts. Temporarily locked for security. Please try again in ${Math.ceil(lock.retryAfterSec / 60)} minute(s).`,
        },
        {
          status: 429,
          headers: { ...NO_CACHE_HEADERS, 'Retry-After': String(lock.retryAfterSec) },
        }
      );
    }

    const body = await req.json().catch(() => ({}));
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json(
        { success: false, error: 'Administrator email and password are required.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const accountLock = await checkLoginBruteForce(`analytics-admin-login:account:${normalizedEmail}`);
    if (!accountLock.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: `Too many failed login attempts. Temporarily locked for security. Please try again in ${Math.ceil(accountLock.retryAfterSec / 60)} minute(s).`,
        },
        {
          status: 429,
          headers: { ...NO_CACHE_HEADERS, 'Retry-After': String(accountLock.retryAfterSec) },
        }
      );
    }

    const authResult = verifyAnalyticsCredentials(email, password);

    if (!authResult.success) {
      recordLoginFailure(`analytics-admin-login:ip:${ip}`);
      recordLoginFailure(`analytics-admin-login:account:${normalizedEmail}`);
      await new Promise((r) => setTimeout(r, 400));
      return NextResponse.json(
        { success: false, error: authResult.error || 'Invalid administrator credentials. Access denied.' },
        { status: 401, headers: NO_CACHE_HEADERS }
      );
    }

    clearLoginFailures(`analytics-admin-login:ip:${ip}`);
    clearLoginFailures(`analytics-admin-login:account:${normalizedEmail}`);

    const userEmail = authResult.email || normalizedEmail;
    const sessionToken = createAnalyticsSessionToken(userEmail);
    const isProduction = process.env.NODE_ENV === 'production';
    const SEVEN_DAYS_SECONDS = 7 * 24 * 60 * 60;

    const response = NextResponse.json(
      {
        success: true,
        message: 'Authentication successful. Redirecting to Analytics Portal...',
        user: { email: userEmail },
      },
      { status: 200, headers: NO_CACHE_HEADERS }
    );

    response.cookies.set(ANALYTICS_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'strict',
      path: '/',
      maxAge: SEVEN_DAYS_SECONDS,
    });

    return response;
  } catch (err) {
    console.error('[AnalyticsAdmin Login Error]:', err);
    return NextResponse.json(
      { success: false, error: 'Internal server error during authentication.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
