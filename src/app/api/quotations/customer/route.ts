import { NextRequest, NextResponse } from 'next/server';
import { getCustomerQuotationsFromZoho } from '@/lib/zoho/quotes';
import { getQuotationsByCustomer } from '@/lib/db/store';
import { getSessionFromRequest } from '@/lib/auth/service';
import { Quotation } from '@/types';

export const dynamic = 'force-dynamic';

const PRIVATE_NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
};

export async function GET(req: NextRequest) {
  try {
    const sessionUser = getSessionFromRequest(req);
    const { searchParams } = new URL(req.url);
    const queryEmail = searchParams.get('email')?.trim()?.toLowerCase();
    const queryCustomerId = searchParams.get('customerId')?.trim();

    // Data Isolation Enforcement:
    // Only authenticated sessions can retrieve quotation lists.
    // Unauthenticated requests must not leak customer quotation histories.
    if (!sessionUser) {
      return NextResponse.json(
        { error: 'Unauthorized: Authentication required to view quotation history. Please sign in.' },
        { status: 401, headers: PRIVATE_NO_STORE_HEADERS }
      );
    }

    let targetEmail: string;
    let targetCustomerId: string | undefined = undefined;

    if (sessionUser.role === 'admin') {
      // Admin can inspect any customer's quotations
      targetEmail = queryEmail || sessionUser.email;
      targetCustomerId = queryCustomerId;
    } else {
      // Regular customer: strictly bound to authenticated session identity
      targetEmail = sessionUser.email;
      targetCustomerId = sessionUser.id;
    }

    const primaryIdentifier = targetEmail || targetCustomerId || '';

    // 1. Primary: Read quotation history directly from Zoho CRM Quotes
    let quotations: Quotation[] = [];
    try {
      quotations = await getCustomerQuotationsFromZoho(primaryIdentifier);
    } catch (crmErr) {
      console.warn('[Customer Quotes API] Zoho CRM query error, falling back to local database:', crmErr);
    }

    // 2. Secondary / Fallback: If no records in Zoho CRM, query runtime store
    if (quotations.length === 0) {
      try {
        const fallbackQuotes = await getQuotationsByCustomer(primaryIdentifier);
        if (fallbackQuotes && fallbackQuotes.length > 0) {
          quotations = fallbackQuotes;
        }
      } catch (dbErr) {
        console.warn('[Customer Quotes API] Database fallback error:', dbErr);
      }
    }

    const limitParam = Math.max(1, Math.min(50, parseInt(searchParams.get('limit') || '50', 10)));

    // Filter out internal notes from customer-facing payload and apply safe limit
    const safeQuotations = quotations.slice(0, limitParam).map((q) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { internalNotes, ...safe } = q;
      return safe;
    });

    return NextResponse.json(
      {
        success: true,
        quotations: safeQuotations,
        count: safeQuotations.length,
        limit: limitParam,
      },
      { headers: PRIVATE_NO_STORE_HEADERS }
    );
  } catch (err: unknown) {
    console.error('[Customer Quotations API Error]:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to retrieve quotation history.' },
      { status: 500, headers: PRIVATE_NO_STORE_HEADERS }
    );
  }
}
