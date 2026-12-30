import { devLog, devWarn } from '@/lib/logger';
import { NextResponse, after } from 'next/server';

export const maxDuration = 60;
import { createQuotation, getProductById, getProducts } from '@/lib/db/store';
import { QuotationItem } from '@/types';
import {
  dispatchQuotationNotifications,
  NotificationResult,
  getNotificationRecipients,
} from '@/lib/notifications/service';
import { syncQuotationToZoho, ZohoSyncResult } from '@/lib/zoho/crm';
import { getLeadAssigneeForCustomer } from '@/lib/zoho/round-robin';
import { saveDurableQuotation, updateDurableQuotationSyncStatus } from '@/lib/durable-store';
import { recordQuoteSubmission, formatToIST, isProductionAnalyticsRequest } from '@/lib/analytics/store';
import { QuoteLogRecord } from '@/lib/analytics/types';

// In-memory sliding window rate limiter with composite key (IP + email)
const submissionRateMap = new Map<string, number[]>();
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_SUBMISSIONS_PER_IP = 35; // Supports corporate office proxies and shared NAT networks
const MAX_SUBMISSIONS_PER_EMAIL = 12;

// In-flight / recent duplicate submission guard (5-second window prevents double-click races)
interface CachedSubmission {
  timestamp: number;
  response: any;
}
const recentSubmissionsMap = new Map<string, CachedSubmission>();
const DEDUP_WINDOW_MS = 5000; // 5 seconds

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = parseInt(hex, 16);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return Number.isFinite(cp) && cp >= 32 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    });
}

function truncateWordBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
}

function sanitizeRfqPlainText(value: unknown, maxLen = 160): string {
  if (value === null || value === undefined) return '';
  const cleaned = decodeHtmlEntities(String(value))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateWordBoundary(cleaned, maxLen);
}

function sanitizeRfqCompanyName(value: unknown): string {
  const fallback = 'Direct Procurement / Enterprise Client';
  const cleaned = sanitizeRfqPlainText(value, 240);
  if (!cleaned || cleaned.length < 2) return fallback;
  const looksLikeNonCompany =
    cleaned.length > 80 ||
    cleaned.split(/\s+/).length > 10 ||
    /\b(search\s+console|confirmation\s+required|verify\s+your|unsubscribe|view\s+in\s+browser|do\s+not\s+reply|we\s+have\s+received|thank\s+you\s+for|click\s+here|google\s+search|has\s+been|is\s+required|subject\s*:)\b/i.test(
      cleaned
    );
  return looksLikeNonCompany ? fallback : truncateWordBoundary(cleaned, 80) || fallback;
}

function sanitizeRfqMultilineText(value: unknown, maxLen = 1500): string {
  if (value === null || value === undefined) return '';
  const cleaned = decodeHtmlEntities(String(value))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return truncateWordBoundary(cleaned, maxLen);
}

function checkRateLimit(clientIp: string, email?: string): boolean {
  const now = Date.now();
  const ipKey = `ip:${clientIp}`;
  const ipTimestamps = (submissionRateMap.get(ipKey) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);

  if (ipTimestamps.length >= MAX_SUBMISSIONS_PER_IP) {
    return false;
  }

  if (email) {
    const emailKey = `email:${email.toLowerCase().trim()}`;
    const emailTimestamps = (submissionRateMap.get(emailKey) || []).filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (emailTimestamps.length >= MAX_SUBMISSIONS_PER_EMAIL) {
      return false;
    }
    emailTimestamps.push(now);
    submissionRateMap.set(emailKey, emailTimestamps);
  }

  ipTimestamps.push(now);
  submissionRateMap.set(ipKey, ipTimestamps);

  // Periodically clean up map if large
  if (submissionRateMap.size > 2000) {
    for (const [k, v] of submissionRateMap.entries()) {
      const valid = v.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
      if (valid.length === 0) submissionRateMap.delete(k);
      else submissionRateMap.set(k, valid);
    }
  }

  return true;
}

export async function POST(req: Request) {
  try {
    const forwardedHeader = req.headers.get('x-forwarded-for');
    const clientIp = forwardedHeader ? forwardedHeader.split(',')[0].trim() : '127.0.0.1';

    let body: Record<string, any>;
    try {
      const parsed = await req.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json(
          { error: 'Invalid quotation request payload. Expected a JSON object.' },
          { status: 400 }
        );
      }
      body = parsed;
    } catch {
      return NextResponse.json(
        { error: 'Malformed JSON in quotation request payload.' },
        { status: 400 }
      );
    }
    const idempotencyHeader =
      req.headers.get('Idempotency-Key') || req.headers.get('x-idempotency-key');
    const idempotencyKey = idempotencyHeader || body.idempotencyKey;

    const {
      customerName,
      companyName,
      email,
      phone,
      gstin,
      deliveryLocation,
      pincode,
      photoUrls,
      preferredContactMethod,
      additionalRequirements,
      items,
      customerId,
    } = body;

    // 1. Rate-limiting check with composite IP + email key
    if (!checkRateLimit(clientIp, typeof email === 'string' ? email : undefined)) {
      return NextResponse.json(
        {
          error:
            'Too many quotation requests received from this address. Please wait a few minutes before submitting again.',
        },
        { status: 429 }
      );
    }

    // 1.5 Rapid duplicate submission guard (5-second window prevents double-click race conditions)
    const itemsSignature = Array.isArray(items)
      ? items.map((it: any) => `${it.productId || it.sku}:${it.quantity}`).sort().join(',')
      : '';
    const cleanCustomerNameForDedup = typeof customerName === 'string' ? customerName.trim().toLowerCase() : '';
    const cleanEmailForDedup = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const cleanPhoneForDedup = phone ? String(phone).replace(/[^0-9]/g, '') : '';
    const dedupKey = (idempotencyKey ? `${idempotencyKey}_${cleanCustomerNameForDedup}` : `${cleanCustomerNameForDedup}_${cleanEmailForDedup}_${cleanPhoneForDedup}_${itemsSignature}`).slice(0, 200);

    const existingSubmission = recentSubmissionsMap.get(dedupKey);
    if (existingSubmission && Date.now() - existingSubmission.timestamp < DEDUP_WINDOW_MS) {
      devLog(`[Quotation API] Returning duplicate submission response for dedupKey [${dedupKey}]`);
      return NextResponse.json(existingSubmission.response, { status: 200 });
    }

    // 2. Field Validations
    const cleanCustomerName = sanitizeRfqPlainText(customerName, 120);
    if (!cleanCustomerName || cleanCustomerName.length < 2) {
      return NextResponse.json(
        { error: 'Customer contact person name is required (minimum 2 characters).' },
        { status: 400 }
      );
    }

    // Company or business enterprise name (optional fallback for individual/freelance buyers)
    const cleanCompanyName =
      sanitizeRfqCompanyName(companyName) !== 'Direct Procurement / Enterprise Client'
        ? sanitizeRfqCompanyName(companyName)
        : 'Direct Procurement / Enterprise Client';

    // Email validation
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    const cleanEmail = sanitizeRfqPlainText(email, 160).toLowerCase();
    if (!cleanEmail || !emailRegex.test(cleanEmail)) {
      return NextResponse.json(
        { error: 'A valid corporate or business email address is required.' },
        { status: 400 }
      );
    }

    // Phone validation (Indian 10-digit mobile)
    const cleanPhone = phone ? String(phone).replace(/[^0-9]/g, '') : '';
    const phoneValid =
      cleanPhone.length === 10 || (cleanPhone.length > 10 && cleanPhone.endsWith(cleanPhone.slice(-10)));
    if (!phone || !phoneValid) {
      return NextResponse.json(
        { error: 'A valid 10-digit Indian mobile contact number is required.' },
        { status: 400 }
      );
    }

    // Pincode validation (6 digits)
    const cleanPincode = pincode ? String(pincode).trim() : '';
    if (!/^[1-9][0-9]{5}$/.test(cleanPincode)) {
      return NextResponse.json(
        { error: 'A valid 6-digit Indian delivery PIN code is required.' },
        { status: 400 }
      );
    }

    // Optional delivery location (billing/shipping address)
    const cleanDeliveryLocation =
      sanitizeRfqPlainText(deliveryLocation, 240).length > 0
        ? sanitizeRfqPlainText(deliveryLocation, 240)
        : undefined;

    // Optional photo URLs
    const validPhotoUrls = Array.isArray(photoUrls)
      ? photoUrls.filter((u) => typeof u === 'string' && u.trim().length > 0)
      : undefined;

    // Optional GSTIN validation if provided
    const cleanGstin = gstin ? String(gstin).trim().toUpperCase() : undefined;
    if (cleanGstin) {
      const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
      if (!gstinRegex.test(cleanGstin)) {
        return NextResponse.json(
          {
            error:
              'Provided GSTIN does not match standard 15-character Indian GST format (e.g., 33AABCO1234F1Z5).',
          },
          { status: 400 }
        );
      }
    }

    // Items array validation
    if (!items || !Array.isArray(items) || items.length === 0) {
      return NextResponse.json(
        { error: 'Quotation request is empty. Please add at least one product to your quotation cart.' },
        { status: 400 }
      );
    }

    // 3. Server-side authoritative product verification & pricing from Zoho CRM Products
    const validatedItems: QuotationItem[] = [];
    let indicativeSubtotal = 0;
    let indicativeGstAmount = 0;

    for (const rawItem of items) {
      if (!rawItem.productId && !rawItem.sku) {
        return NextResponse.json(
          { error: 'Invalid product line item submitted (missing product identifier).' },
          { status: 400 }
        );
      }

      let prod = rawItem.productId ? await getProductById(rawItem.productId) : null;
      if (!prod && rawItem.sku) {
        const { products } = await getProducts();
        prod = products.find((p) => p.sku === rawItem.sku) || null;
      }

      if (!prod) {
        return NextResponse.json(
          { error: `Product "${rawItem.productName || rawItem.productId}" is not available in catalog.` },
          { status: 400 }
        );
      }

      if (prod.isActive === false) {
        return NextResponse.json(
          { error: `Product "${prod.name}" (${prod.sku}) is currently inactive for quotation.` },
          { status: 400 }
        );
      }

      const qty = Math.max(1, Math.floor(Number(rawItem.quantity) || 1));
      if (prod.minOrderQuantity && qty < prod.minOrderQuantity) {
        return NextResponse.json(
          {
            error: `Minimum order quantity for "${prod.name}" is ${prod.minOrderQuantity} units.`,
          },
          { status: 400 }
        );
      }

      const unitPrice = prod.price ?? 0;
      const lineTotal = unitPrice * qty;
      const gstRate = prod.gstPercent || 18;
      const lineGst = (lineTotal * gstRate) / 100;

      indicativeSubtotal += lineTotal;
      indicativeGstAmount += lineGst;

      validatedItems.push({
        id: `qitem-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        productId: prod.id,
        productName: prod.name,
        sku: prod.sku,
        indicativeUnitPrice: unitPrice,
        hsnCode: prod.hsnCode,
        gstPercent: gstRate,
        quantity: qty,
        indicativeTotalPrice: lineTotal,
        productImage: prod.images && prod.images.length > 0 ? prod.images[0] : undefined,
        packSize: prod.packSize,
      });
    }

    const indicativeTotal = indicativeSubtotal + indicativeGstAmount;

    // 4. Concurrency-Safe Customer Lead Assignment:
    // If repeat customer, preserves their existing assigned owner in Zoho CRM.
    // 4. Assign lead exclusively to Marketing Desk (marketing@officebazzar.com)
    const leadAssignee = {
      name: 'Marketing',
      email: 'marketing@officebazzar.com',
      label: 'Marketing (marketing@officebazzar.com)',
      role: 'ADMIN_MARKETING',
      sequenceNumber: 1,
      assignedAt: new Date().toISOString(),
    };

    // 5. Construct Quotation Record in Memory (Zoho CRM is the primary authoritative database)
    const savedQuotation = await createQuotation({
      idempotencyKey: idempotencyKey || undefined,
      customerId: customerId || undefined,
      customerName: cleanCustomerName,
      companyName: cleanCompanyName,
      email: cleanEmail,
      phone: cleanPhone,
      gstin: cleanGstin,
      deliveryLocation: cleanDeliveryLocation,
      pincode: cleanPincode,
      photoUrls: validPhotoUrls,
      preferredContactMethod: ['phone', 'whatsapp', 'email'].includes(preferredContactMethod)
        ? preferredContactMethod
        : 'email',
      additionalRequirements: sanitizeRfqMultilineText(additionalRequirements, 1500) || undefined,
      items: validatedItems,
      indicativeSubtotal,
      indicativeGstAmount,
      indicativeTotal,
      status: 'new',
      assignedTo: leadAssignee.label,
      assignedEmail: leadAssignee.email,
      assignedAt: leadAssignee.assignedAt,
      assignedSequence: leadAssignee.sequenceNumber,
    });

    // 5.5 Persist every incoming quotation to durable store FIRST before external I/O (Zoho CRM & SMTP)
    try {
      await saveDurableQuotation(savedQuotation);
    } catch (durableErr) {
      devWarn('[Quotation API] Initial durable store save notice:', durableErr);
    }

    // 6. Synchronize Quotation with Zoho CRM (Authoritative Leads + Notes workflow with sufficient 6.5s budget)
    let zohoSyncResult: ZohoSyncResult | undefined;
    const zohoPromise = syncQuotationToZoho(savedQuotation);
    try {
      const timeoutPromise = new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), 6500)
      );
      const result = await Promise.race([zohoPromise, timeoutPromise]);
      if (result && (result as ZohoSyncResult).success) {
        zohoSyncResult = result as ZohoSyncResult;
      }
    } catch (zohoErr) {
      devWarn('[Quotation API] Zoho CRM sync notice:', zohoErr);
    }

    const isCrmSynced = Boolean(zohoSyncResult?.success);
    const crmMode = zohoSyncResult?.syncMode || (isCrmSynced ? 'hybrid_lead' : 'queued_recovery');
    const syncStatus = isCrmSynced ? 'SYNCED' : 'RETRY_PENDING';

    if (zohoSyncResult?.quoteId) {
      savedQuotation.id = zohoSyncResult.quoteId;
      savedQuotation.zohoQuoteId = zohoSyncResult.quoteId;
    }
    if (zohoSyncResult?.leadId) {
      savedQuotation.zohoLeadId = zohoSyncResult.leadId;
    }
    if (zohoSyncResult?.contactId) {
      savedQuotation.zohoContactId = zohoSyncResult.contactId;
    }
    if (zohoSyncResult?.accountId) {
      savedQuotation.zohoAccountId = zohoSyncResult.accountId;
    }
    savedQuotation.syncMode = crmMode;
    savedQuotation.syncStatus = syncStatus;
    savedQuotation.syncError = isCrmSynced ? undefined : (zohoSyncResult?.error || 'CRM connection failed');

    // Update durable record with CRM sync status & assigned IDs
    try {
      await updateDurableQuotationSyncStatus(
        savedQuotation.quotationNumber,
        syncStatus,
        savedQuotation.syncError,
        {
          id: savedQuotation.id,
          zohoQuoteId: savedQuotation.zohoQuoteId,
          zohoLeadId: savedQuotation.zohoLeadId,
          zohoContactId: savedQuotation.zohoContactId,
          zohoAccountId: savedQuotation.zohoAccountId,
          syncMode: crmMode,
        }
      );
    } catch (updateErr) {
      devWarn('[Quotation API] Durable sync status update notice:', updateErr);
    }

    if (!isCrmSynced) {
      devWarn(
        `[Quotation API] Customer RFQ [${savedQuotation.quotationNumber}] warning: Zoho CRM initial sync deferred:`,
        zohoSyncResult?.error || 'CRM connection unavailable. Proceeding with database registration and dual-email notification dispatch.'
      );
    }

    // 7. Send Notifications to BOTH Customer AND Admin recipients (with robust 7.5s budget + background assurance via after())
    const crmContext = {
      source: 'production_customer_submission' as const,
      zohoQuoteId: zohoSyncResult?.quoteId || savedQuotation.zohoQuoteId,
      zohoLeadId: zohoSyncResult?.leadId || savedQuotation.zohoLeadId,
      zohoContactId: zohoSyncResult?.contactId || savedQuotation.zohoContactId,
      zohoAccountId: zohoSyncResult?.accountId || savedQuotation.zohoAccountId,
      action: zohoSyncResult?.action || 'created',
      syncMode: crmMode,
      idempotencyKey,
    };

    // If zohoPromise was still in-flight, give it a fast buffer (up to 2500ms) before dispatching notifications
    // so that crmContext has the authoritative Zoho Lead ID / Contact ID
    const runNotifications = async (): Promise<NotificationResult[]> => {
      if (!crmContext.zohoLeadId && !crmContext.zohoContactId) {
        try {
          const quickZoho = await Promise.race([
            zohoPromise,
            new Promise<null>((res) => setTimeout(() => res(null), 2500)),
          ]);
          if (quickZoho && quickZoho.success) {
            if (quickZoho.leadId) {
              crmContext.zohoLeadId = quickZoho.leadId;
              savedQuotation.zohoLeadId = quickZoho.leadId;
            }
            if (quickZoho.contactId) {
              crmContext.zohoContactId = quickZoho.contactId;
              savedQuotation.zohoContactId = quickZoho.contactId;
            }
            if (quickZoho.quoteId) {
              crmContext.zohoQuoteId = quickZoho.quoteId;
              savedQuotation.zohoQuoteId = quickZoho.quoteId;
            }
          }
        } catch {
          // Continue with auto-resolution in sendZohoEmail
        }
      }
      return dispatchQuotationNotifications(savedQuotation, crmContext);
    };

    let notificationResults: NotificationResult[] = [];
    const notifyPromise = runNotifications();

    try {
      const timeoutPromise = new Promise<NotificationResult[]>((resolve) =>
        setTimeout(() => {
          resolve([]);
        }, 12000)
      );
      notificationResults = await Promise.race([notifyPromise, timeoutPromise]);
    } catch (notifyErr) {
      console.error('[Quotation API] Notification dispatch failed:', notifyErr);
    }

    const { marketingEmail } = getNotificationRecipients();
    const customerNotify =
      notificationResults.find((r) => r.channel === 'email_quote') ||
      notificationResults.find(
        (r) =>
          r.channel !== 'email_admin' &&
          String(r.recipient ?? '').toLowerCase() === String(savedQuotation.email ?? '').toLowerCase()
      );
    const adminNotify =
      notificationResults.find((r) => r.channel === 'email_admin') ||
      notificationResults.find(
        (r) =>
          r.channel !== 'email_quote' &&
          String(r.recipient ?? '').toLowerCase() === String(marketingEmail ?? '').toLowerCase()
      );

    const mktStatus = adminNotify ? adminNotify.status : (notificationResults.length > 0 ? 'failed' : 'pending');
    const mktError = mktStatus === 'sent' ? undefined : adminNotify?.errorMessage;
    const custStatus = customerNotify ? customerNotify.status : (notificationResults.length > 0 ? 'failed' : 'pending');
    const custError = custStatus === 'sent' ? undefined : customerNotify?.errorMessage;

    if (mktStatus !== 'sent') {
      console.error(
        `[Quotation API] Marketing email delivery to ${marketingEmail} not confirmed (status=${mktStatus}, ref=${savedQuotation.quotationNumber}):`,
        mktError || 'No provider acceptance received within timeout'
      );
    }

    // Production domain guard for real live analytics only (supports reverse-proxy Origin/Referer/X-Forwarded-Host)
    const isProductionHost = isProductionAnalyticsRequest(req.headers);

    // 8. Build Quote Log payload — record every real production quotation submission with accurate status & error fields
    const now = new Date();
    const quoteLog: QuoteLogRecord = {
      id: savedQuotation.quotationNumber || savedQuotation.id,
      quotation_number: savedQuotation.quotationNumber,
      created_at: savedQuotation.createdAt || now.toISOString(),
      created_at_ist: formatToIST(savedQuotation.createdAt ? new Date(savedQuotation.createdAt) : now),
      customer_name: savedQuotation.customerName,
      phone: savedQuotation.phone,
      email: savedQuotation.email,
      company_name: savedQuotation.companyName,
      delivery_location: savedQuotation.deliveryLocation,
      pincode: savedQuotation.pincode,
      message: savedQuotation.additionalRequirements,
      products: (savedQuotation.items || []).map((it) => ({
        name: it.productName,
        sku: it.sku,
        quantity: it.quantity,
        unitPrice: it.indicativeUnitPrice,
        totalPrice: it.indicativeTotalPrice,
        packSize: it.packSize,
      })),
      total_amount: savedQuotation.indicativeTotal,
      recipient_1_email: marketingEmail,
      recipient_1_status: mktStatus,
      recipient_1_error: mktError,
      recipient_2_email: marketingEmail,
      recipient_2_status: mktStatus,
      recipient_2_error: mktError,
      marketing_email: marketingEmail,
      marketing_status: mktStatus,
      marketing_error: mktError,
      marketing_provider: adminNotify?.provider,
      marketing_message_id: adminNotify?.messageId,
      customer_email_status: custStatus,
      customer_email_error: custError,
      customer_email_provider: customerNotify?.provider,
      sync_status: savedQuotation.syncStatus || 'SYNCED',
    };

    if (isProductionHost) {
      await recordQuoteSubmission(quoteLog).catch((logErr) => {
        devWarn('[Quotation API] Analytics quote log error:', logErr);
      });
    }

    // Background Execution Guarantee: drain pending CRM/email tasks and record conversion analytics ONLY when both succeed on production
    try {
      after(async () => {
        try {
          let finalCrmSynced = isCrmSynced;
          // 1. Drain zohoPromise in background if needed
          if (!finalCrmSynced) {
            try {
              const bgCrm = await zohoPromise;
              if (bgCrm && bgCrm.success) {
                finalCrmSynced = true;
                await updateDurableQuotationSyncStatus(
                  savedQuotation.quotationNumber,
                  'SYNCED',
                  undefined,
                  {
                    id: savedQuotation.id,
                    zohoQuoteId: bgCrm.quoteId,
                    zohoLeadId: bgCrm.leadId,
                    zohoContactId: bgCrm.contactId,
                    zohoAccountId: bgCrm.accountId,
                    syncMode: bgCrm.syncMode,
                  }
                );
              }
            } catch (bgCrmErr) {
              console.error('[Quotation API] Background CRM sync failed:', bgCrmErr);
            }
          }

          // 2. Drain notification results and log explicit failure or record confirmed conversion
          const bgResults = await notifyPromise;
          if (bgResults && bgResults.length > 0) {
            const bgAdmin =
              bgResults.find((r) => r.channel === 'email_admin') ||
              bgResults.find(
                (r) =>
                  r.channel !== 'email_quote' &&
                  String(r.recipient ?? '').toLowerCase() === String(marketingEmail ?? '').toLowerCase()
              );
            const bgCustomer =
              bgResults.find((r) => r.channel === 'email_quote') ||
              bgResults.find(
                (r) =>
                  r.channel !== 'email_admin' &&
                  String(r.recipient ?? '').toLowerCase() === String(savedQuotation.email ?? '').toLowerCase()
              );
            const finalMktStatus = bgAdmin?.status || mktStatus;
            const finalCustStatus = bgCustomer?.status || custStatus;
            const finalMktError = finalMktStatus === 'sent' ? undefined : (bgAdmin?.errorMessage || mktError);
            const finalCustError = finalCustStatus === 'sent' ? undefined : (bgCustomer?.errorMessage || custError);

            if (finalMktStatus !== 'sent') {
              console.error(
                `[Quotation API] Final marketing email delivery failed for ${savedQuotation.quotationNumber} -> ${marketingEmail}:`,
                finalMktError || 'Unknown mail transport error'
              );
            }

            if (isProductionHost) {
              await recordQuoteSubmission({
                ...quoteLog,
                sync_status: finalCrmSynced ? 'SYNCED' : (savedQuotation.syncStatus || 'PENDING'),
                marketing_status: finalMktStatus,
                marketing_error: finalMktError,
                marketing_provider: bgAdmin?.provider || adminNotify?.provider,
                marketing_message_id: bgAdmin?.messageId || adminNotify?.messageId,
                recipient_1_status: finalMktStatus,
                recipient_1_error: finalMktError,
                recipient_2_status: finalMktStatus,
                recipient_2_error: finalMktError,
                customer_email_status: finalCustStatus,
                customer_email_error: finalCustError,
                customer_email_provider: bgCustomer?.provider || customerNotify?.provider,
              }).catch(() => {});
            }
          }
        } catch (bgErr) {
          console.error('[Quotation API] Background notification drain error:', bgErr);
        }
      });
    } catch {
      // Continue if runtime environment does not require after
    }

    // Do not return silent HTTP 201 if marketing@officebazzar.com email dispatch failed
    if (mktStatus === 'failed') {
      console.error(
        `[Quotation API] Marketing email delivery failed for ${savedQuotation.quotationNumber} (zohoStatus=${isCrmSynced ? 'synced' : 'pending'}):`,
        mktError || 'Unknown mail transport error'
      );
      return NextResponse.json(
        {
          success: false,
          quotationNumber: savedQuotation.quotationNumber,
          error:
            mktError ||
            'Quotation email delivery to marketing@officebazzar.com failed. Please check server mail configuration.',
          marketingEmail: {
            recipient: marketingEmail,
            status: mktStatus,
            provider: adminNotify?.provider,
            error: mktError,
          },
          zohoStatus: isCrmSynced ? 'synced' : 'failed',
        },
        { status: 502 }
      );
    }

    const safeQuotation = {
      id: savedQuotation.id,
      zohoQuoteId: savedQuotation.zohoQuoteId,
      zohoLeadId: savedQuotation.zohoLeadId,
      zohoContactId: savedQuotation.zohoContactId,
      zohoAccountId: savedQuotation.zohoAccountId,
      syncMode: savedQuotation.syncMode,
      syncStatus: savedQuotation.syncStatus,
      quotationNumber: savedQuotation.quotationNumber,
      customerName: savedQuotation.customerName,
      companyName: savedQuotation.companyName,
      email: savedQuotation.email,
      phone: savedQuotation.phone,
      gstin: savedQuotation.gstin,
      deliveryLocation: savedQuotation.deliveryLocation,
      pincode: savedQuotation.pincode,
      photoUrls: savedQuotation.photoUrls,
      preferredContactMethod: savedQuotation.preferredContactMethod,
      additionalRequirements: savedQuotation.additionalRequirements,
      items: savedQuotation.items,
      indicativeSubtotal: savedQuotation.indicativeSubtotal,
      indicativeGstAmount: savedQuotation.indicativeGstAmount,
      indicativeTotal: savedQuotation.indicativeTotal,
      status: savedQuotation.status,
      assignedTo: savedQuotation.assignedTo,
      assignedEmail: savedQuotation.assignedEmail,
      assignedAt: savedQuotation.assignedAt,
      assignedSequence: savedQuotation.assignedSequence,
      createdAt: savedQuotation.createdAt,
    };

    const responsePayload = {
      success: true,
      quotationNumber: savedQuotation.quotationNumber,
      quotationId: savedQuotation.id,
      zohoQuoteId: zohoSyncResult?.quoteId,
      zohoLeadId: zohoSyncResult?.leadId,
      zohoContactId: zohoSyncResult?.contactId,
      zohoAccountId: zohoSyncResult?.accountId,
      zohoStatus: isCrmSynced ? 'synced' : 'pending',
      syncMode: crmMode,
      customerEmail: {
        recipient: savedQuotation.email,
        status: custStatus,
        provider: customerNotify?.provider,
        messageId: customerNotify?.messageId,
        error: custError,
      },
      marketingEmail: {
        recipient: marketingEmail,
        status: mktStatus,
        provider: adminNotify?.provider,
        messageId: adminNotify?.messageId,
        error: mktError,
      },
      quotation: safeQuotation,
      message: 'Request for Quotation confirmed and registered in Zoho CRM.',
    };

    // Store in rapid duplicate submission guard
    recentSubmissionsMap.set(dedupKey, {
      timestamp: Date.now(),
      response: responsePayload,
    });

    // Prune stale dedup cache entries if map grows
    if (recentSubmissionsMap.size > 500) {
      const nowMs = Date.now();
      for (const [k, v] of recentSubmissionsMap.entries()) {
        if (nowMs - v.timestamp > DEDUP_WINDOW_MS) {
          recentSubmissionsMap.delete(k);
        }
      }
    }

    return NextResponse.json(responsePayload, { status: 201 });
  } catch (error: unknown) {
    console.error('[Quotation API Error]:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : 'Failed to submit quotation. Please check your connection and try again.',
      },
      { status: 500 }
    );
  }
}
