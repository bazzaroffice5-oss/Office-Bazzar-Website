import { NextRequest, NextResponse } from 'next/server';
import {
  verifyAdminCredentials,
  setSessionCookie,
  createAndSendOtp,
  verifyOtpTicket,
  setOtpTicketCookie,
  SessionUser,
  isValidSameSiteOrigin,
  isValidEmailAddress,
  isAdminEmailAddress,
  getClientIp,
  checkLoginBruteForce,
  recordLoginFailure,
  clearLoginFailures,
} from '@/lib/auth/service';
import { getCustomerProfileFromZoho } from '@/lib/zoho/contacts';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
};

export async function POST(req: NextRequest) {
  try {
    // 1. Require valid same-site Origin/Referer
    if (!isValidSameSiteOrigin(req)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Invalid request origin.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const clientIp = getClientIp(req);
    const body = await req.json().catch(() => null);
    const rawEmail = body?.email;
    const password = typeof body?.password === 'string' ? body.password : undefined;
    const otp = typeof body?.otp === 'string' ? body.otp.trim() : undefined;

    if (!isValidEmailAddress(rawEmail)) {
      return NextResponse.json(
        { success: false, error: 'Please enter a valid email address.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const email = rawEmail.trim().toLowerCase();

    // Flow 1: Password Sign-In (Admin accounts only; customer accounts use passwordless email OTP)
    if (password) {
      if (!isAdminEmailAddress(email)) {
        return NextResponse.json(
          {
            success: false,
            suggestOtp: true,
            error:
              'Customer accounts use a 6-digit email verification code (OTP) instead of a password. Click "Sign in with OTP instead" to continue.',
          },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const ipLock = await checkLoginBruteForce(`auth-login:ip:${clientIp}`);
      const emailLock = await checkLoginBruteForce(`auth-login:email:${email}`);
      if (!ipLock.allowed || !emailLock.allowed) {
        const retrySec = Math.max(ipLock.retryAfterSec, emailLock.retryAfterSec);
        return NextResponse.json(
          { success: false, error: 'Too many failed login attempts. Please try again later.' },
          {
            status: 429,
            headers: { ...NO_STORE_HEADERS, 'Retry-After': String(retrySec) },
          }
        );
      }

      const adminAuth = verifyAdminCredentials(email, password);
      if (!adminAuth.success || !adminAuth.user) {
        recordLoginFailure(`auth-login:ip:${clientIp}`);
        recordLoginFailure(`auth-login:email:${email}`);
        await new Promise((r) => setTimeout(r, 400));
        return NextResponse.json(
          { success: false, error: 'Invalid credentials. Please verify your email and password.' },
          { status: 401, headers: NO_STORE_HEADERS }
        );
      }

      clearLoginFailures(`auth-login:ip:${clientIp}`);
      clearLoginFailures(`auth-login:email:${email}`);

      const res = NextResponse.json(
        {
          success: true,
          user: adminAuth.user,
          message: 'Signed in successfully.',
        },
        { headers: NO_STORE_HEADERS }
      );
      setSessionCookie(res, adminAuth.user);
      return res;
    }

    // Flow 2: Customer OTP Verification Submission
    if (otp) {
      const ticket = req.cookies.get('ob_auth_ticket')?.value;

      if (!ticket) {
        return NextResponse.json(
          { success: false, error: 'Verification session expired. Please request a new code.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      const verification = verifyOtpTicket(ticket, otp);
      if (!verification.success || !verification.email) {
        await new Promise((r) => setTimeout(r, 300));
        return NextResponse.json(
          { success: false, error: verification.error || 'Invalid verification code.' },
          { status: 400, headers: NO_STORE_HEADERS }
        );
      }

      // Never allow admin elevation via OTP
      if (isAdminEmailAddress(verification.email)) {
        return NextResponse.json(
          { success: false, error: 'Invalid verification code.' },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }

      // Load or sync customer in Zoho CRM
      const profile = await getCustomerProfileFromZoho(verification.email);
      const contact = profile?.contact;

      const sessionUser: SessionUser = {
        id: contact?.id || `cust_${Buffer.from(verification.email).toString('hex').slice(0, 16)}`,
        email: verification.email,
        name:
          contact?.Full_Name ||
          `${contact?.First_Name || ''} ${contact?.Last_Name || ''}`.trim() ||
          verification.name ||
          verification.email.split('@')[0],
        companyName: contact?.Account_Name?.name,
        role: 'customer',
        zohoContactId: contact?.id,
      };

      const res = NextResponse.json(
        {
          success: true,
          user: sessionUser,
          message: 'Signed in successfully.',
        },
        { headers: NO_STORE_HEADERS }
      );
      setSessionCookie(res, sessionUser);
      return res;
    }

    // Flow 3: Customer Login via OTP Initiation
    // Strictly rate-limited per-email & per-IP, and never dispatches OTP emails to admin/employee accounts
    const otpResult = await createAndSendOtp(email, undefined, clientIp);
    if (!otpResult.success) {
      const status = otpResult.rateLimited ? 429 : 500;
      const headers: Record<string, string> = { ...NO_STORE_HEADERS };
      if (otpResult.retryAfterSec) {
        headers['Retry-After'] = String(otpResult.retryAfterSec);
      }
      return NextResponse.json(
        { success: false, error: otpResult.error || 'Unable to process verification request.' },
        { status, headers }
      );
    }

    // Generic non-enumerating response (never leaks whether an employee/admin email exists)
    const res = NextResponse.json(
      {
        success: true,
        requiresOtp: true,
        message: 'If this email address is eligible, a 6-digit verification code has been sent.',
        cooldown: otpResult.cooldown,
      },
      { headers: NO_STORE_HEADERS }
    );
    if (otpResult.ticket) {
      setOtpTicketCookie(res, otpResult.ticket);
    }
    return res;
  } catch (err: unknown) {
    console.error('[Login API Error]:', err);
    return NextResponse.json(
      { success: false, error: 'An unexpected authentication error occurred.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

