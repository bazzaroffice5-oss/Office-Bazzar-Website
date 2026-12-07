import { NextRequest, NextResponse } from 'next/server';
import {
  verifyOtpTicket,
  setSessionCookie,
  SessionUser,
  isValidSameSiteOrigin,
  isAdminEmailAddress,
} from '@/lib/auth/service';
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

    const body = await req.json().catch(() => null);
    const otp = typeof body?.otp === 'string' ? body.otp.trim() : '';
    const name = typeof body?.name === 'string' ? body.name.replace(/[\r\n\0]/g, '').trim().slice(0, 80) : undefined;
    const companyName = typeof body?.companyName === 'string' ? body.companyName.replace(/[\r\n\0]/g, '').trim().slice(0, 120) : undefined;
    const phone = typeof body?.phone === 'string' ? body.phone.replace(/[\r\n\0]/g, '').trim().slice(0, 20) : undefined;
    const gstin = typeof body?.gstin === 'string' ? body.gstin.replace(/[\r\n\0]/g, '').trim().slice(0, 20) : undefined;

    // Strictly read signed ticket from HttpOnly cookie
    const ticket = req.cookies.get('ob_auth_ticket')?.value;

    if (!ticket) {
      return NextResponse.json(
        { success: false, error: 'Verification session expired. Please request a new code.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    if (!otp || !/^\d{6}$/.test(otp)) {
      return NextResponse.json(
        { success: false, error: 'Please enter the 6-digit verification code.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    // 1. Cryptographically verify the OTP ticket (with attempt lockout & single-use replay protection)
    const verification = verifyOtpTicket(ticket, otp);
    if (!verification.success || !verification.email) {
      await new Promise((r) => setTimeout(r, 300));
      return NextResponse.json(
        { success: false, error: verification.error || 'Invalid verification code.' },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const email = verification.email;

    // Never elevate to admin role via OTP alone; admins must sign in with password via /api/auth/login
    if (isAdminEmailAddress(email)) {
      return NextResponse.json(
        { success: false, error: 'Administrative accounts must sign in with password.' },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }

    // 2. Sync / Upsert Customer in Zoho CRM Contacts (and Accounts)
    let contactId: string | undefined = undefined;
    let accountId: string | undefined = undefined;

    try {
      const syncRes = await syncCustomerToZohoContact({
        name: name || verification.name || email.split('@')[0],
        email,
        phone,
        companyName,
        gstin,
        websiteCustomerId: `ob_cust_${Buffer.from(email).toString('hex').slice(0, 12)}`,
      });
      if (syncRes.success) {
        contactId = syncRes.contactId;
        accountId = syncRes.accountId;
      }
    } catch (crmErr) {
      console.warn('[Verify OTP] Non-blocking Zoho CRM sync error:', crmErr);
    }

    const sessionUser: SessionUser = {
      id: contactId || `cust_${Buffer.from(email).toString('hex').slice(0, 16)}`,
      email,
      name: name || verification.name || email.split('@')[0],
      companyName,
      role: 'customer',
      zohoContactId: contactId,
      zohoAccountId: accountId,
    };

    const res = NextResponse.json(
      {
        success: true,
        user: sessionUser,
        message: 'Authentication successful.',
      },
      { headers: NO_STORE_HEADERS }
    );

    // 3. Attach secure HttpOnly session cookie
    setSessionCookie(res, sessionUser);
    return res;
  } catch (err: unknown) {
    console.error('[Verify OTP API Error]:', err);
    return NextResponse.json(
      { success: false, error: 'An unexpected error occurred during verification.' },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}

