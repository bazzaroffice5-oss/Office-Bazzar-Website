import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { drainZohoDowntimeOutbox, readOutboxRecords } from '@/lib/zoho/downtime-recovery';
import { getSessionFromRequest } from '@/lib/auth/service';
import { getProductAdminSession } from '@/lib/product-admin/auth';

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

async function isAuthorized(req: NextRequest): Promise<boolean> {
  // 1. Verified Vercel Cron Bearer token (never trust spoofable x-vercel-cron header alone)
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = req.headers.get('authorization') || '';
  if (cronSecret && authHeader.startsWith('Bearer ') && timingSafeMatch(authHeader.slice(7).trim(), cronSecret)) {
    return true;
  }

  // 2. Verified Admin Secret Key header or Bearer token
  const adminSecret = process.env.ADMIN_SECRET_KEY?.trim();
  const customHeader = req.headers.get('x-admin-secret') || '';
  if (adminSecret) {
    if (timingSafeMatch(customHeader, adminSecret)) return true;
    if (authHeader.startsWith('Bearer ') && timingSafeMatch(authHeader.slice(7).trim(), adminSecret)) {
      return true;
    }
  }

  // 3. Verified signed admin session cookie
  const sessionUser = getSessionFromRequest(req);
  if (sessionUser && (sessionUser.role === 'admin' || sessionUser.role === 'staff')) {
    return true;
  }

  const productAdmin = await getProductAdminSession();
  if (productAdmin.authenticated) {
    return true;
  }

  return false;
}

export async function GET(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json(
      { error: 'Unauthorized. Valid admin session or cron secret required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const url = new URL(req.url);
    const force = url.searchParams.get('drain') === 'true';

    let drainResult = null;
    if (force) {
      drainResult = await drainZohoDowntimeOutbox(true);
    }

    const records = readOutboxRecords();

    return NextResponse.json({
      success: true,
      pendingCount: records.filter((r) => r.syncState !== 'synced').length,
      totalCount: records.length,
      records,
      drainResult,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to inspect downtime outbox.';
    return NextResponse.json(
      { error: msg },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  if (!(await isAuthorized(req))) {
    return NextResponse.json(
      { error: 'Unauthorized. Valid admin session or cron secret required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  try {
    const drainResult = await drainZohoDowntimeOutbox(true);
    return NextResponse.json({
      success: true,
      message: 'Zoho CRM downtime outbox drain executed.',
      drainResult,
    });
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : 'Failed to drain downtime outbox.';
    return NextResponse.json(
      { error: msg },
      { status: 500 }
    );
  }
}

