import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { buildZohoAuthorizationUrl } from '@/lib/zoho/client';
import { getSessionFromRequest } from '@/lib/auth/service';
import { getProductAdminSession } from '@/lib/product-admin/auth';

export const dynamic = 'force-dynamic';

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

async function isZohoAdminAuthorized(req: NextRequest): Promise<boolean> {
  const sessionUser = getSessionFromRequest(req);
  if (sessionUser && (sessionUser.role === 'admin' || sessionUser.role === 'staff')) {
    return true;
  }

  const productAdmin = await getProductAdminSession();
  if (productAdmin.authenticated) {
    return true;
  }

  const adminSecret = process.env.ADMIN_SECRET_KEY?.trim();
  if (adminSecret) {
    const authHeader = req.headers.get('authorization') || '';
    const customHeader = req.headers.get('x-admin-secret') || '';
    if (timingSafeMatch(customHeader, adminSecret)) return true;
    if (authHeader.startsWith('Bearer ') && timingSafeMatch(authHeader.slice(7).trim(), adminSecret)) {
      return true;
    }
  }

  return false;
}

/**
 * Initiates the Zoho OAuth 2.0 authorization flow (Admin-only).
 */
export async function GET(req: NextRequest) {
  try {
    if (!(await isZohoAdminAuthorized(req))) {
      return NextResponse.json(
        { error: 'Unauthorized. Administrative session required.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const clientId = process.env.ZOHO_CLIENT_ID?.trim();
    if (!clientId) {
      return NextResponse.json(
        { error: 'Zoho CRM integration is not configured.' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const host = req.headers.get('host') || '';
    let redirectUri: string | undefined = undefined;
    if (host.includes('localhost') || host.includes('127.0.0.1')) {
      redirectUri = `http://${host}/api/zoho/callback`;
    }

    const authUrl = buildZohoAuthorizationUrl(redirectUri);
    return NextResponse.redirect(authUrl, { status: 302 });
  } catch (error) {
    console.error('[Zoho Authorize] Error creating authorization URL:', error);
    return NextResponse.json(
      { error: 'Failed to initialize Zoho authorization.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

