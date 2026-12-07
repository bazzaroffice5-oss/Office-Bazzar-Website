import { NextRequest, NextResponse } from 'next/server';
import {
  getAuthConfig,
  verifyPassword,
  createSessionToken,
  ADMIN_COOKIE_NAME,
} from '@/lib/blog-admin/auth';
import { isValidSameSiteOrigin } from '@/lib/auth/service';

// In-memory rate limiting map: IP -> { attempts: number; resetAt: number }
const rateLimitMap = new Map<string, { attempts: number; resetAt: number }>();
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

function getClientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip') || '127.0.0.1';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterMinutes: number } {
  const record = rateLimitMap.get(ip);
  if (!record) return { allowed: true, retryAfterMinutes: 0 };

  if (Date.now() > record.resetAt) {
    rateLimitMap.delete(ip);
    return { allowed: true, retryAfterMinutes: 0 };
  }

  if (record.attempts >= MAX_FAILED_ATTEMPTS) {
    const remainingMs = record.resetAt - Date.now();
    return {
      allowed: false,
      retryAfterMinutes: Math.ceil(remainingMs / 60000),
    };
  }

  return { allowed: true, retryAfterMinutes: 0 };
}

function recordFailedAttempt(ip: string) {
  const record = rateLimitMap.get(ip);
  if (!record || Date.now() > record.resetAt) {
    rateLimitMap.set(ip, { attempts: 1, resetAt: Date.now() + LOCKOUT_WINDOW_MS });
  } else {
    record.attempts += 1;
  }
}

function clearRateLimit(ip: string) {
  rateLimitMap.delete(ip);
}

export async function POST(request: NextRequest) {
  try {
    if (!isValidSameSiteOrigin(request)) {
      return NextResponse.json(
        { error: 'Forbidden: Invalid request origin.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const ip = getClientIp(request);
    const rateLimit = checkRateLimit(ip);

    if (!rateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts. Account temporarily locked for security. Please try again in ${rateLimit.retryAfterMinutes} minute(s).`,
        },
        { status: 429 }
      );
    }

    const config = getAuthConfig();
    const body = await request.json().catch(() => null);

    if (!body || !body.username || !body.password) {
      return NextResponse.json(
        { error: 'Administrator username and password are required.' },
        { status: 400 }
      );
    }

    const { username, password } = body;

    // Verify username match (case-insensitive for email addresses)
    const normalizedInputUser = String(username).trim().toLowerCase();
    const normalizedConfigUser = config.username.trim().toLowerCase();
    const accountKey = `account:${normalizedInputUser}`;

    const accountRateLimit = checkRateLimit(accountKey);
    if (!accountRateLimit.allowed) {
      return NextResponse.json(
        {
          error: `Too many failed login attempts. Account temporarily locked for security. Please try again in ${accountRateLimit.retryAfterMinutes} minute(s).`,
        },
        { status: 429, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (normalizedInputUser !== normalizedConfigUser) {
      recordFailedAttempt(ip);
      recordFailedAttempt(accountKey);
      // Fixed delay to mitigate timing attacks
      await new Promise((r) => setTimeout(r, 400));
      return NextResponse.json(
        { error: 'Invalid username or password.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Verify password against stored scrypt hash
    const isValid = verifyPassword(String(password), config.passwordHash);
    if (!isValid) {
      recordFailedAttempt(ip);
      recordFailedAttempt(accountKey);
      await new Promise((r) => setTimeout(r, 400));
      return NextResponse.json(
        { error: 'Invalid username or password.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Login successful: reset rate-limiting counters for IP and account
    clearRateLimit(ip);
    clearRateLimit(accountKey);

    // Generate secure session token
    const token = createSessionToken(config.username);

    const response = NextResponse.json(
      {
        success: true,
        message: 'Authentication successful. Redirecting to CMS dashboard...',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );

    response.cookies.set(ADMIN_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: '/',
      maxAge: 7 * 24 * 60 * 60, // 7 days
    });

    return response;
  } catch (error) {
    console.error('[Blog Admin Login] Error:', error);
    return NextResponse.json(
      { error: 'An unexpected authentication error occurred.' },
      { status: 500 }
    );
  }
}
