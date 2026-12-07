import { NextRequest, NextResponse } from 'next/server';
import {
  setSessionCookie,
  SessionUser,
  verifyOtpTicket,
  isValidSameSiteOrigin,
  isValidEmailAddress,
  isAdminEmailAddress,
  getClientIp,
} from '@/lib/auth/service';
import { checkDistributedRateLimit } from '@/lib/distributed/coordinator';
import { syncCustomerToZohoContact } from '@/lib/zoho/contacts';

export const dynamic = 'force-dynamic';

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
};

export async function POST(req: NextRequest) {
  try {
    if (!isValidSameSiteOrigin(req)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Invalid request origin.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    const clientIp = getClientIp(req);
    const ipRate = await checkDistributedRateLimit(`auth-register:ip:${clientIp}`, 3, 3600);
    if (!ipRate.allowed) {
      return NextResponse.json(
        { success: false, error: 'Too many registration attempts. Please try again later.' },
        {
          status: 429,
          headers: { ...NO_STORE_HEADERS, 'Retry-After': String(ipRate.resetSec) },
        }
      );
    }

    const body = await req.json().catch(() => null);
    const name = typeof body?.name === 'string' ? body.name.replace(/[\r\n\0]/g, '').trim().slice(0, 80) : '';
    const rawEmail = body?.email;
    const phone = typeof body?.phone === 'string' ? body.phone.replace(/[\r\n\0]/g, '').trim().slice(0, 20) : undefined;
    const companyName = typeof body?.companyName === 'string' ? body.companyName.replace(/[\r\n\0]/g, '').trim().slice(0, 120) : undefined;
    const gstin = typeof body?.gstin === 'string' ? body.gstin.replace(/[\r\n\0]/g, '').trim().slice(0, 20) : undefined;
    const otp = typeof body?.otp === 'string' ? body.otp.trim() : '';

    if (!name || !isValidEmailAddress(rawEmail)) {
      return NextResponse.json(
        { success: false, error: 'Full name and a valid business email are required.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const email = rawEmail.trim().toLowerCase();

    if (isAdminEmailAddress(email)) {
      return NextResponse.json(
        { success: false, error: 'Unable to register with this email address.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Require verified OTP ticket cookie before creating Zoho CRM contact or issuing a session
    const ticket = req.cookies.get('ob_auth_ticket')?.value;
    if (!ticket || !otp) {
      return NextResponse.json(
        {
          success: false,
          requiresOtp: true,
          error: 'Email verification is required. Please verify your email with the 6-digit code first.',
        },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const verification = verifyOtpTicket(ticket, otp);
    if (!verification.success || verification.email !== email) {
      return NextResponse.json(
        { success: false, error: verification.error || 'Invalid or expired verification code.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // Upsert Customer in Zoho CRM Contacts (and Accounts)
    const websiteCustomerId = `ob_cust_${Buffer.from(email).toString('hex').slice(0, 12)}`;
    const syncRes = await syncCustomerToZohoContact({
      name,
      email,
      phone,
      companyName,
      gstin,
      websiteCustomerId,
    });

    const sessionUser: SessionUser = {
      id: syncRes.contactId || websiteCustomerId,
      email,
      name,
      companyName,
      role: 'customer',
      zohoContactId: syncRes.contactId,
      zohoAccountId: syncRes.accountId,
    };

    const res = NextResponse.json(
      {
        success: true,
        user: sessionUser,
        message: 'Account registered successfully.',
      },
      { headers: NO_STORE_HEADERS }
    );

    setSessionCookie(res, sessionUser);
    return res;
  } catch (err: unknown) {
    console.error('[Register API Error]:', err);
    return NextResponse.json(
      { success: false, error: 'An unexpected error occurred during registration.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

