import { NextRequest, NextResponse } from 'next/server';
import {
  createAndSendOtp,
  setOtpTicketCookie,
  isValidSameSiteOrigin,
  isValidEmailAddress,
  getClientIp,
} from '@/lib/auth/service';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
};

export async function POST(req: NextRequest) {
  try {
    // 1. Require valid same-site Origin/Referer (blocks cross-site & direct bot/script spam)
    if (!isValidSameSiteOrigin(req)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Invalid request origin.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const body = await req.json().catch(() => null);
    const rawEmail = body?.email;
    const rawName = typeof body?.name === 'string' ? body.name.replace(/[\r\n\0]/g, '').trim().slice(0, 80) : undefined;

    if (!isValidEmailAddress(rawEmail)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid email address.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const email = rawEmail.trim().toLowerCase();
    const clientIp = getClientIp(req);

    const result = await createAndSendOtp(email, rawName, clientIp);
    if (!result.success) {
      const status = result.rateLimited ? 429 : 500;
      const headers: Record<string, string> = { ...NO_STORE_HEADERS };
      if (result.retryAfterSec) {
        headers['Retry-After'] = String(result.retryAfterSec);
      }
      return NextResponse.json(
        { success: false, error: result.error || 'Unable to process verification request.' },
        { status, headers }
      );
    }

    // Generic non-enumerating response (never reveals whether email is an employee/admin account)
    const res = NextResponse.json(
      {
        success: true,
        message: 'If this email address is eligible, a 6-digit verification code has been sent.',
        cooldown: result.cooldown,
      },
      { headers: NO_STORE_HEADERS }
    );

    if (result.ticket) {
      setOtpTicketCookie(res, result.ticket);
    }
    return res;
  } catch (err: unknown) {
    console.error('[Send OTP API Error]:', err);
    return NextResponse.json(
      { success: false, error: 'An unexpected error occurred. Please try again.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

