import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getQuoteByReferenceFromZoho } from '@/lib/zoho/quotes';
import { getDurableQuotationById } from '@/lib/durable-store';
import { getQuotationById, getQuotationByNumber } from '@/lib/db/store';
import { getSessionFromRequest, getClientIp } from '@/lib/auth/service';
import { checkDistributedRateLimit } from '@/lib/distributed/coordinator';
import { Quotation } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

function maskEmail(email?: string): string {
  if (!email || !email.includes('@')) return '***';
  const [local, domain] = email.split('@');
  const visible = local.slice(0, 2);
  return `${visible}***@${domain}`;
}

function maskPhone(phone?: string): string {
  if (!phone) return '***';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // 0. Rate-limit quotation lookups per IP to prevent reference enumeration
    const clientIp = getClientIp(req);
    const rate = await checkDistributedRateLimit(`quote-lookup:${clientIp}`, 15, 60);
    if (!rate.allowed) {
      return NextResponse.json(
        { error: 'Too many requests. Please try again shortly.' },
        { status: 429, headers: { 'Retry-After': String(rate.resetSec) } }
      );
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: 'Quotation reference is required' }, { status: 400 });
    }

    const cleanId = decodeURIComponent(id).trim();
    if (cleanId.length > 80) {
      return NextResponse.json({ error: 'Invalid quotation reference' }, { status: 400 });
    }

    // Check staff/admin or signed-in customer session
    const sessionUser = getSessionFromRequest(req);
    const authHeader = req.headers.get('Authorization') || '';
    const adminKey = process.env.ADMIN_SECRET_KEY?.trim() || '';
    const isBearerStaff =
      Boolean(adminKey) &&
      authHeader.startsWith('Bearer ') &&
      timingSafeMatch(authHeader.slice(7).trim(), adminKey);
    const isStaff =
      isBearerStaff ||
      Boolean(sessionUser && (sessionUser.role === 'admin' || sessionUser.role === 'staff'));

    // 1. Primary: Lookup directly from authoritative Durable Store (KV / Cloudinary)
    let quotation: Quotation | null = await getDurableQuotationById(cleanId, true);

    // 2. Secondary: Fallback to in-memory store
    if (!quotation) {
      quotation = await getQuotationById(cleanId);
    }
    if (!quotation) {
      quotation = await getQuotationByNumber(cleanId);
    }

    // 3. Fallback to Zoho CRM ONLY for authenticated staff/signed-in users (prevents unauthenticated Zoho reads)
    if ((isStaff || Boolean(sessionUser)) && (!quotation || !quotation.items || quotation.items.length === 0)) {
      try {
        const crmQuote = await getQuoteByReferenceFromZoho(cleanId);
        if (crmQuote) {
          if (!quotation) {
            quotation = crmQuote;
          } else if (crmQuote.items && crmQuote.items.length > 0) {
            quotation.items = crmQuote.items;
          }
        }
      } catch (crmErr) {
        console.warn('[Quotation API] Zoho CRM lookup error:', crmErr);
      }
    }

    if (!quotation) {
      return NextResponse.json({ error: 'Quotation not found' }, { status: 404 });
    }

    const isOwnerCustomer = Boolean(
      sessionUser &&
        sessionUser.role === 'customer' &&
        quotation.email &&
        sessionUser.email.toLowerCase() === quotation.email.toLowerCase()
    );

    if (isStaff) {
      return NextResponse.json(
        { quotation },
        {
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
          },
        }
      );
    }

    // Strip internal notes and Zoho CRM internal IDs for non-staff callers
    const {
      internalNotes: _internalNotes,
      zohoLeadId: _zohoLeadId,
      zohoQuoteId: _zohoQuoteId,
      zohoContactId: _zohoContactId,
      zohoAccountId: _zohoAccountId,
      syncError: _syncError,
      assignedTo: _assignedTo,
      ...safeQuotation
    } = quotation;

    // Mask customer PII when viewed unauthenticated (e.g., immediate /quotation-success/[id] receipt)
    const responseQuotation = isOwnerCustomer
      ? safeQuotation
      : {
          ...safeQuotation,
          email: maskEmail(safeQuotation.email),
          phone: maskPhone(safeQuotation.phone),
        };

    return NextResponse.json(
      { quotation: responseQuotation },
      {
        headers: {
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      }
    );
  } catch (err: unknown) {
    console.error('[Quotation Lookup API Error]:', err);
    return NextResponse.json(
      { error: 'Error retrieving quotation.' },
      { status: 500 }
    );
  }
}
