import { Quotation, NotificationLog } from '@/types';
import { BUSINESS_CONFIG } from '@/lib/config/business';
import {
  createNotificationLog,
  updateNotificationLog,
  getNotificationLogs,
  getQuotationById,
} from '@/lib/db/store';
import { sendZohoEmail, ZohoEmailDispatchResult } from '@/lib/zoho/email';

export interface NotificationResult {
  channel: NotificationLog['channel'];
  recipient: string;
  status: 'sent' | 'failed' | 'skipped';
  provider?: string;
  messageId?: string;
  errorMessage?: string;
  reason?: string;
  missingScopes?: string[];
}

export interface AdminRecipientStatus {
  recipient: string;
  role: 'ADMIN 1 (Sales)' | 'ADMIN 2 (Marketing)' | 'Marketing Lead Desk';
  success: boolean;
  status: 'sent' | 'failed' | 'skipped';
  provider?: string;
  messageId?: string;
  error?: string;
  reason?: string;
  missingScopes?: string[];
}

export interface QuoteEmailNotificationResult {
  success: boolean;
  messageId?: string;
  provider: 'zoho_crm_send_mail' | 'zoho_mail_api' | 'smtp' | 'resend' | 'zoho_unconfigured' | 'simulated' | 'unconfigured';
  isDuplicate?: boolean;
  admin1: AdminRecipientStatus;
  admin2: AdminRecipientStatus;
  to: string;
  cc: string;
  error?: string;
}

export interface ContactUsSubmission {
  id?: string;
  referenceNumber: string;
  name: string;
  companyName?: string;
  email: string;
  phone: string;
  message: string;
  submittedAt: string;
}

export interface ContactEmailNotificationResult {
  success: boolean;
  messageId?: string;
  provider: 'zoho_crm_send_mail' | 'zoho_mail_api' | 'smtp' | 'resend' | 'zoho_unconfigured' | 'simulated' | 'unconfigured';
  to: string;
  cc: string;
  error?: string;
}

/**
 * Resolve verified Zoho sender address for administrative alerts
 */
export function getEmailFromAddress(): string {
  const configuredFrom = (
    process.env.EMAIL_FROM_ADDRESS ||
    process.env.SMTP_FROM ||
    process.env.MAIL_FROM_ADDRESS ||
    process.env.QUOTE_MARKETING_EMAIL ||
    ''
  )
    .replace(/[\r\n]/g, '')
    .trim();
  if (configuredFrom) {
    const bare = configuredFrom.replace(/.*<([^>]+)>.*/, '$1').trim();
    return bare.includes('@') ? `Office Bazzar <${bare}>` : configuredFrom;
  }
  return 'Office Bazzar <marketing@officebazzar.com>';
}

/**
 * Resolve authorized recipient mailboxes for internal company alerts
 * ADMIN 1: sales4@officebazzar.com
 * ADMIN 2: marketing@officebazzar.com
 */
function decodeEmailEntities(input: string): string {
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

function truncateEmailWordBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
}

function stripMarkupToPlainText(value: unknown, maxLen = 500): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const cleaned = decodeEmailEntities(raw)
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateEmailWordBoundary(cleaned, maxLen);
}

function sanitizeEmailCompanyName(value: unknown): string {
  const fallback = 'Direct Procurement / Enterprise Client';
  const cleaned = stripMarkupToPlainText(value, 240);
  if (!cleaned || cleaned.length < 2) return fallback;
  const looksLikeNonCompany =
    cleaned.length > 80 ||
    cleaned.split(/\s+/).length > 10 ||
    /\b(search\s+console|confirmation\s+required|verify\s+your|unsubscribe|view\s+in\s+browser|do\s+not\s+reply|we\s+have\s+received|thank\s+you\s+for|click\s+here|google\s+search|has\s+been|is\s+required|subject\s*:)\b/i.test(
      cleaned
    );
  return looksLikeNonCompany ? fallback : truncateEmailWordBoundary(cleaned, 80) || fallback;
}

function escapeEmailHtml(value: unknown): string {
  const str = stripMarkupToPlainText(value, 1500);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeEmailSubjectPart(value: unknown): string {
  return stripMarkupToPlainText(value, 120)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getNotificationRecipients(): { salesEmail: string; marketingEmail: string } {
  const configured = (
    process.env.QUOTE_MARKETING_EMAIL ||
    BUSINESS_CONFIG.contact.marketingEmail ||
    'marketing@officebazzar.com'
  )
    .replace(/[\r\n]/g, '')
    .trim();

  const marketingEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(configured)
    ? configured
    : 'marketing@officebazzar.com';

  // Internal quote notifications route exclusively to marketing@officebazzar.com
  return { salesEmail: marketingEmail, marketingEmail };
}

// Track sent keys per recipient so retrying only retries failed recipients without duplicating sent ones
const sentQuoteRecipientKeys = new Set<string>();

export function clearSentQuoteEmailKeys(): void {
  sentQuoteRecipientKeys.clear();
}

/**
 * Format plain-text email message for administrative, sales, and marketing staff
 */
export function buildQuotationEmailText(
  quotation: Quotation,
  recipientEmail: string = 'sales4@officebazzar.com',
  _partnerEmail: string = 'marketing@officebazzar.com'
): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const adminUrl = `${siteUrl}/admin?tab=quotations&quote=${encodeURIComponent(quotation.quotationNumber)}`;

  const itemsText = quotation.items
    .map((item, idx) => {
      const productUrl = `${siteUrl}/product/${item.productId || item.sku}`;
      const originalQty = item.originalQuantity ?? item.quantity;
      return `${idx + 1}. [${item.sku}] ${item.productName}
   Product Link: ${productUrl}
   Original Requested Quantity: ${originalQty} ${item.packSize || 'Units'}
   Indicative Unit: ₹${item.indicativeUnitPrice.toLocaleString('en-IN')} | Indicative Total: ₹${item.indicativeTotalPrice.toLocaleString('en-IN')}`;
    })
    .join('\n\n');

  return `OFFICEBAZZAR REQUEST FOR QUOTATION (RFQ)
==================================================
RFQ Reference       : ${quotation.quotationNumber}
Submission Date     : ${new Date(quotation.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
Assigned Lead Owner : ${quotation.assignedTo || recipientEmail}
Admin Recipient     : ${recipientEmail}
Zoho CRM Status     : Registered in Zoho CRM (Quotes, Contacts & Accounts)

CUSTOMER & BUSINESS DETAILS:
--------------------------------------------------
Customer Name       : ${quotation.customerName || 'Not Provided'}
Company Name        : ${quotation.companyName || 'Not Provided'}
Email Address       : ${quotation.email || 'Not Provided'}
Phone Number        : ${quotation.phone || 'Not Provided'}
GSTIN               : ${quotation.gstin || 'Not Provided'}
Delivery Address    : ${quotation.deliveryLocation || 'Not Provided'}
PIN Code            : ${quotation.pincode || 'Not Provided'}
Preferred Contact   : ${(quotation.preferredContactMethod || 'email').toUpperCase()}

CUSTOMER MESSAGE / REQUIREMENTS:
--------------------------------------------------
${quotation.additionalRequirements || 'Not Provided'}

REQUESTED PRODUCTS (${quotation.items.length} Line Items):
--------------------------------------------------
${itemsText}

INDICATIVE ESTIMATE:
--------------------------------------------------
Subtotal (Excl. Tax) : ₹${quotation.indicativeSubtotal.toLocaleString('en-IN')}
Estimated GST (18%)  : ₹${quotation.indicativeGstAmount.toLocaleString('en-IN')}
Estimated Total      : ₹${quotation.indicativeTotal.toLocaleString('en-IN')}

ADMIN DASHBOARD REVIEW:
--------------------------------------------------
${adminUrl}
`;
}

/**
 * Format HTML email message for administrative, sales, and marketing staff
 */
export function buildQuotationEmailHtml(
  quotation: Quotation,
  recipientEmail: string = 'marketing@officebazzar.com',
  _partnerEmail: string = 'sales4@officebazzar.com'
): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const adminUrl = `${siteUrl}/admin?tab=quotations&quote=${encodeURIComponent(quotation.quotationNumber)}`;
  const pdfUrl = `${siteUrl}/api/admin/quotations/${encodeURIComponent(quotation.quotationNumber)}/pdf`;

  const itemsRows = quotation.items
    .map((item) => {
      const productUrl = `${siteUrl}/product/${encodeURIComponent(item.productId || item.sku)}`;
      const originalQty = item.originalQuantity ?? item.quantity;
      const itemNotes = item.packSize ? `Pack: ${item.packSize}` : 'Standard Pack';
      return `
      <tr style="border-bottom: 1px solid #e2e8f0;">
        <td style="padding: 10px; font-size: 12px; color: #334155; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; white-space: nowrap;">
          ${escapeEmailHtml(item.sku || '—')}
        </td>
        <td style="padding: 10px; font-size: 13px; color: #0f172a;">
          <a href="${escapeEmailHtml(productUrl)}" target="_blank" style="color: #004b87; text-decoration: none; font-weight: 700;">${escapeEmailHtml(item.productName)}</a>
        </td>
        <td style="padding: 10px; font-size: 13px; text-align: center; color: #0f172a; font-weight: 700;">
          ${escapeEmailHtml(originalQty)}
        </td>
        <td style="padding: 10px; font-size: 12px; color: #475569;">
          ${escapeEmailHtml(itemNotes)}
        </td>
      </tr>
    `;
    })
    .join('');

  const safeCompanyDisplay = sanitizeEmailCompanyName(quotation.companyName);
  const cityBranch = [quotation.deliveryLocation, quotation.pincode ? `PIN ${quotation.pincode}` : '']
    .filter(Boolean)
    .join(' — ') || 'Not Provided';
  const customerIdRef = quotation.customerId || quotation.zohoContactId || quotation.zohoLeadId || 'Guest RFQ';
  const submittedIst = new Date(quotation.createdAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
  });

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>New Quotation Request #${escapeEmailHtml(quotation.quotationNumber)} | Office Bazzar</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 20px 12px; color: #0f172a;">
  <div style="max-width: 660px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #cbd5e1;">
    <!-- Navy Office Bazzar Header -->
    <div style="background-color: #003366; padding: 20px 24px; color: #ffffff;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="vertical-align: middle;">
            <div style="font-size: 20px; font-weight: 800; letter-spacing: -0.3px; color: #ffffff;">Office Bazzar</div>
            <div style="font-size: 12px; color: #cbd5e1; margin-top: 3px;">New B2B Quotation Alert</div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span style="display: inline-block; background-color: rgba(255,255,255,0.14); color: #ffffff; border: 1px solid rgba(255,255,255,0.28); border-radius: 6px; padding: 4px 10px; font-size: 12px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
              #${escapeEmailHtml(quotation.quotationNumber)}
            </span>
          </td>
        </tr>
      </table>
    </div>

    <div style="padding: 22px 24px;">
      <!-- Lead / Lookup Block -->
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; margin-bottom: 10px;">
        Lead &amp; Lookup Details
      </div>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-size: 13px; border: 1px solid #e2e8f0;">
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; width: 34%; background-color: #f8fafc;">Reference ID</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">${escapeEmailHtml(quotation.quotationNumber)}</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Timestamp</td>
          <td style="padding: 8px 12px; color: #0f172a;">${escapeEmailHtml(submittedIst)} IST</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Company</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 600;">${escapeEmailHtml(safeCompanyDisplay)}</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Contact</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 600;">${escapeEmailHtml(quotation.customerName || 'Not Provided')}</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Customer Email / ID</td>
          <td style="padding: 8px 12px; color: #0f172a;">
            <a href="mailto:${escapeEmailHtml(quotation.email)}" style="color: #004b87; text-decoration: none; font-weight: 600;">${escapeEmailHtml(quotation.email || 'Not Provided')}</a>
            <span style="color: #64748b; font-size: 11px;"> (${escapeEmailHtml(customerIdRef)})</span>
          </td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Phone</td>
          <td style="padding: 8px 12px; color: #0f172a;"><a href="tel:${escapeEmailHtml(quotation.phone)}" style="color: #004b87; text-decoration: none; font-weight: 500;">${escapeEmailHtml(quotation.phone || 'Not Provided')}</a></td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">City / Branch</td>
          <td style="padding: 8px 12px; color: #0f172a;">${escapeEmailHtml(cityBranch)}</td>
        </tr>
        ${
          quotation.gstin
            ? `<tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">GSTIN</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 600;">${escapeEmailHtml(quotation.gstin)}</td>
        </tr>`
            : ''
        }
        <tr>
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Assigned Desk</td>
          <td style="padding: 8px 12px; color: #0f172a;">${escapeEmailHtml(quotation.assignedTo || recipientEmail)}</td>
        </tr>
      </table>

      ${
        quotation.additionalRequirements
          ? `<div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; margin-bottom: 20px;">
        <div style="font-size: 11px; color: #64748b; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px;">Customer Notes</div>
        <div style="font-size: 13px; color: #1e293b; margin-top: 4px; white-space: pre-wrap; line-height: 1.5;">${escapeEmailHtml(quotation.additionalRequirements)}</div>
      </div>`
          : ''
      }

      <!-- Items Table -->
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; margin-bottom: 10px;">
        Requested Items (${quotation.items.length})
      </div>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px; border: 1px solid #e2e8f0;">
        <thead>
          <tr style="background-color: #f8fafc; border-bottom: 1px solid #e2e8f0;">
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">SKU</th>
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Product</th>
            <th style="padding: 9px 10px; text-align: center; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Qty</th>
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Notes</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>

      <!-- Action Links -->
      <div style="text-align: center; padding-top: 4px;">
        <a href="${escapeEmailHtml(adminUrl)}" style="background-color: #003366; color: #ffffff; text-decoration: none; padding: 11px 20px; font-size: 13px; font-weight: 700; border-radius: 8px; display: inline-block; margin: 4px;">
          Review in Admin Dashboard &rarr;
        </a>
        <a href="${escapeEmailHtml(pdfUrl)}" style="background-color: #ffffff; color: #003366; text-decoration: none; padding: 10px 18px; font-size: 13px; font-weight: 700; border-radius: 8px; border: 1px solid #003366; display: inline-block; margin: 4px;">
          View Quotation PDF
        </a>
      </div>
    </div>

    <div style="padding: 12px 24px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; text-align: center;">
      Automated routing from officebazzar.com
    </div>
  </div>
</body>
</html>`;
}

export interface QuotationNotificationContext {
  source: 'production_customer_submission' | 'admin_manual_retry' | 'outbox_drain';
  zohoQuoteId?: string;
  zohoLeadId?: string;
  zohoContactId?: string;
  zohoAccountId?: string;
  action?: 'created' | 'skipped' | 'updated' | 'failed';
  idempotencyKey?: string;
  syncMode?: 'native_quote' | 'hybrid_lead' | 'queued_recovery';
}

/**
 * Format plain-text confirmation email message for the requesting customer
 */
export function buildCustomerQuotationEmailText(quotation: Quotation): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const pdfUrl = `${siteUrl}/api/admin/quotations/${encodeURIComponent(quotation.quotationNumber)}/pdf`;
  const safeCompany = sanitizeEmailCompanyName(quotation.companyName);
  const customerRef = quotation.customerId || quotation.email || 'Not Provided';
  const submittedIst = new Date(quotation.createdAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

  const itemsText = quotation.items
    .map((item, idx) => {
      const originalQty = item.originalQuantity ?? item.quantity;
      return `${idx + 1}. [${item.sku}] ${item.productName} | Qty: ${originalQty} | Unit/Spec: ${item.packSize || 'Standard Pack'}`;
    })
    .join('\n');

  return `OFFICE BAZZAR — QUOTATION CONFIRMATION
==================================================
Dear ${quotation.customerName || 'Valued Customer'},

Thank you for contacting Office Bazzar. Your quotation request has been received and is currently under review by our commercial sales desk.

Reference ID        : ${quotation.quotationNumber}
Date                : ${submittedIst} IST
Status              : Received - Under Review
Company             : ${safeCompany}
Customer Ref / Email: ${quotation.email} (${customerRef})

REQUESTED ITEMS (${quotation.items.length}):
--------------------------------------------------
${itemsText}

VIEW / DOWNLOAD QUOTATION PDF:
${pdfUrl}

For assistance, reply to sales4@officebazzar.com
Branches: Chennai (Royapettah) | Bangalore | Mumbai | Hyderabad
Website: ${siteUrl}`;
}

/**
 * Format rich HTML confirmation email message for the requesting customer
 */
export function buildCustomerQuotationEmailHtml(quotation: Quotation): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const pdfUrl = `${siteUrl}/api/admin/quotations/${encodeURIComponent(quotation.quotationNumber)}/pdf`;
  const safeCompany = sanitizeEmailCompanyName(quotation.companyName);
  const customerRef = quotation.customerId || quotation.zohoContactId || 'Registered RFQ';
  const submittedIst = new Date(quotation.createdAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
  });

  const itemsRows = quotation.items
    .map((item) => {
      const originalQty = item.originalQuantity ?? item.quantity;
      return `
    <tr style="border-bottom: 1px solid #e2e8f0;">
      <td style="padding: 10px; font-size: 12px; color: #334155; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; white-space: nowrap;">${escapeEmailHtml(item.sku || '—')}</td>
      <td style="padding: 10px; font-size: 13px; color: #0f172a; font-weight: 600;">${escapeEmailHtml(item.productName)}</td>
      <td style="padding: 10px; text-align: center; font-size: 13px; color: #0f172a; font-weight: 700;">${escapeEmailHtml(originalQty)}</td>
      <td style="padding: 10px; font-size: 12px; color: #475569;">${escapeEmailHtml(item.packSize || 'Standard Pack')}</td>
      <td style="padding: 10px; font-size: 12px; color: #64748b;">${escapeEmailHtml(quotation.additionalRequirements ? 'See notes' : '—')}</td>
    </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Office Bazzar Quotation Request #${escapeEmailHtml(quotation.quotationNumber)}</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 20px 12px; color: #0f172a;">
  <div style="max-width: 660px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #cbd5e1;">
    <!-- Navy Office Bazzar Header -->
    <div style="background-color: #003366; padding: 22px 24px; color: #ffffff;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td style="vertical-align: middle;">
            <div style="font-size: 20px; font-weight: 800; letter-spacing: -0.3px; color: #ffffff;">Office Bazzar</div>
            <div style="font-size: 12px; color: #cbd5e1; margin-top: 3px;">Quotation Confirmation</div>
          </td>
          <td style="text-align: right; vertical-align: middle;">
            <span style="display: inline-block; background-color: rgba(255,255,255,0.14); color: #ffffff; border: 1px solid rgba(255,255,255,0.28); border-radius: 6px; padding: 4px 10px; font-size: 12px; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">
              #${escapeEmailHtml(quotation.quotationNumber)}
            </span>
          </td>
        </tr>
      </table>
    </div>

    <div style="padding: 24px;">
      <!-- Greeting -->
      <p style="margin: 0 0 16px 0; font-size: 14px; color: #0f172a; line-height: 1.6;">
        Dear <strong>${escapeEmailHtml(quotation.customerName || 'Valued Customer')}</strong>,
      </p>
      <p style="margin: 0 0 20px 0; font-size: 13px; color: #334155; line-height: 1.6;">
        Thank you for submitting your corporate quotation request with Office Bazzar. Our B2B commercial desk has received your enquiry and will respond with a formal quotation shortly.
      </p>

      <!-- Summary Block -->
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; margin-bottom: 10px;">
        Quotation Summary
      </div>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px; font-size: 13px; border: 1px solid #e2e8f0;">
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; width: 36%; background-color: #f8fafc;">Reference ID</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 700; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;">${escapeEmailHtml(quotation.quotationNumber)}</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Date</td>
          <td style="padding: 8px 12px; color: #0f172a;">${escapeEmailHtml(submittedIst)} IST</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Status</td>
          <td style="padding: 8px 12px; color: #0f766e; font-weight: 700;">Received - Under Review</td>
        </tr>
        <tr style="border-bottom: 1px solid #f1f5f9;">
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Company</td>
          <td style="padding: 8px 12px; color: #0f172a; font-weight: 600;">${escapeEmailHtml(safeCompany)}</td>
        </tr>
        <tr>
          <td style="padding: 8px 12px; color: #64748b; background-color: #f8fafc;">Customer ID / Email Ref</td>
          <td style="padding: 8px 12px; color: #0f172a;">${escapeEmailHtml(quotation.email)} <span style="color: #64748b; font-size: 11px;">(${escapeEmailHtml(customerRef)})</span></td>
        </tr>
      </table>

      <!-- Items Table -->
      <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; color: #64748b; margin-bottom: 10px;">
        Requested Items (${quotation.items.length})
      </div>
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 22px; border: 1px solid #e2e8f0;">
        <thead>
          <tr style="background-color: #f8fafc; border-bottom: 1px solid #e2e8f0;">
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">SKU</th>
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Item Name</th>
            <th style="padding: 9px 10px; text-align: center; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Qty</th>
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Unit / Spec</th>
            <th style="padding: 9px 10px; text-align: left; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase;">Remarks</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>

      <!-- PDF / View CTA -->
      <div style="text-align: center; margin: 22px 0 8px 0;">
        <a href="${escapeEmailHtml(pdfUrl)}" style="background-color: #003366; color: #ffffff; text-decoration: none; padding: 11px 24px; font-size: 13px; font-weight: 700; border-radius: 8px; display: inline-block;">
          View / Download Quotation PDF &rarr;
        </a>
      </div>
    </div>

    <!-- Branded Branch Footer -->
    <div style="padding: 16px 24px; background-color: #f8fafc; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; text-align: center; line-height: 1.65;">
      <strong style="color: #0f172a;">Office Bazzar</strong> &bull; Sales Desk: <a href="mailto:sales4@officebazzar.com" style="color: #004b87; text-decoration: none; font-weight: 600;">sales4@officebazzar.com</a><br />
      Branches: Chennai (Royapettah) &bull; Bangalore &bull; Mumbai &bull; Hyderabad<br />
      <a href="${escapeEmailHtml(siteUrl)}" style="color: #004b87; text-decoration: none;">officebazzar.com</a>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Send quotation acknowledgement email to the requesting customer via Zoho CRM Send Mail API
 * Logs outgoing message directly in the customer's Lead timeline in Zoho CRM
 */
export async function sendCustomerQuotationEmail(
  quotation: Quotation,
  crmContext?: { zohoLeadId?: string; zohoQuoteId?: string; zohoContactId?: string }
): Promise<NotificationResult> {
  const customerEmail = quotation.email.trim().toLowerCase();
  const dedupKey = `cust_${quotation.idempotencyKey || quotation.quotationNumber || quotation.id}`;

  if (sentQuoteRecipientKeys.has(dedupKey)) {
    return {
      channel: 'email_quote',
      recipient: customerEmail,
      status: 'sent',
      provider: 'zoho_crm_send_mail',
      messageId: 'already_sent_dedup',
    };
  }

  try {
    const existingLogs = await getNotificationLogs(quotation.id);
    const alreadySent = existingLogs.some(
      (l) => l.recipient.trim().toLowerCase() === customerEmail && l.status === 'sent'
    );
    if (alreadySent) {
      sentQuoteRecipientKeys.add(dedupKey);
      return {
        channel: 'email_quote',
        recipient: customerEmail,
        status: 'sent',
        provider: 'zoho_crm_send_mail',
        messageId: 'already_sent_persistent_dedup',
      };
    }
  } catch {
    // Continue if log check fails
  }

  const safeCustomerCompany = sanitizeEmailSubjectPart(sanitizeEmailCompanyName(quotation.companyName)) || 'Corporate Buyer';
  const subject = `Office Bazzar Quotation Request #${sanitizeEmailSubjectPart(quotation.quotationNumber)} — ${safeCustomerCompany}`;
  const html = buildCustomerQuotationEmailHtml(quotation);
  const text = buildCustomerQuotationEmailText(quotation);
  const { salesEmail } = getNotificationRecipients();

  // Prefer verified direct domain SMTP/Resend/Zoho Mail first so From is strictly "Office Bazzar" without CRM relay tags
  const zohoResult: ZohoEmailDispatchResult = await sendZohoEmail({
    toEmail: customerEmail,
    toName: quotation.customerName || safeCustomerCompany,
    replyTo: salesEmail || 'sales4@officebazzar.com',
    subject,
    html,
    text,
    leadId: crmContext?.zohoLeadId || quotation.zohoLeadId,
    quoteId: crmContext?.zohoQuoteId || quotation.zohoQuoteId,
    contactId: crmContext?.zohoContactId || quotation.zohoContactId,
    attachInventoryPdf: false,
    isInternalNotification: true,
  });

  if (zohoResult.success) {
    sentQuoteRecipientKeys.add(dedupKey);
  }

  await createNotificationLog({
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    channel: 'email_quote',
    recipient: customerEmail,
    status: zohoResult.success ? 'sent' : 'failed',
    errorMessage: zohoResult.error,
    metadata: {
      role: 'CUSTOMER_ACKNOWLEDGEMENT',
      provider: zohoResult.provider,
      messageId: zohoResult.messageId,
      zohoLeadId: crmContext?.zohoLeadId || quotation.zohoLeadId,
      missingScopes: zohoResult.missingScopes,
    },
  });

  return {
    channel: 'email_quote',
    recipient: customerEmail,
    status: zohoResult.success ? 'sent' : 'failed',
    provider: zohoResult.provider,
    messageId: zohoResult.messageId,
    errorMessage: zohoResult.error,
    missingScopes: zohoResult.missingScopes,
  };
}

/**
 * Send official quote notification to a single Admin recipient via Zoho Mail / Zoho CRM Send Mail API
 * Strictly omits any PDF or inventory template attachments (ZERO attachments on initial notification)
 */
export async function sendAdminQuotationEmail(
  quotation: Quotation,
  recipientEmail: string,
  partnerEmail: string,
  roleLabel: 'ADMIN 1 (Sales)' | 'ADMIN 2 (Marketing)' | 'Marketing Lead Desk',
  crmContext?: { zohoQuoteId?: string; zohoLeadId?: string; zohoContactId?: string }
): Promise<AdminRecipientStatus> {
  const cleanRecipient = recipientEmail.trim().toLowerCase();
  const dedupKey = `${quotation.idempotencyKey || quotation.quotationNumber || quotation.id}:${cleanRecipient}`;

  // 1. In-memory deduplication check
  if (sentQuoteRecipientKeys.has(dedupKey)) {
    return {
      recipient: cleanRecipient,
      role: roleLabel,
      success: true,
      status: 'sent',
      provider: 'zoho_crm_send_mail',
      messageId: 'already_sent_dedup',
    };
  }

  // 2. Persistent log check to prevent duplicate notifications across server restarts
  try {
    const existingLogs = await getNotificationLogs(quotation.id);
    const alreadySent = existingLogs.some(
      (l) => l.recipient.trim().toLowerCase() === cleanRecipient && l.status === 'sent'
    );
    if (alreadySent) {
      sentQuoteRecipientKeys.add(dedupKey);
      return {
        recipient: cleanRecipient,
        role: roleLabel,
        success: true,
        status: 'sent',
        provider: 'zoho_crm_send_mail',
        messageId: 'already_sent_persistent_dedup',
      };
    }
  } catch {
    // Continue if log check fails
  }

  const safeSubjectEntity = sanitizeEmailSubjectPart(sanitizeEmailCompanyName(quotation.companyName)) || 'Corporate Buyer';
  const safeSubjectCity = sanitizeEmailSubjectPart(quotation.deliveryLocation || quotation.pincode || 'India') || 'India';
  const subject = `New Quotation Request #${sanitizeEmailSubjectPart(quotation.quotationNumber)} — ${safeSubjectEntity} (${safeSubjectCity})`;
  const html = buildQuotationEmailHtml(quotation, cleanRecipient, partnerEmail);
  const text = buildQuotationEmailText(quotation, cleanRecipient, partnerEmail);

  // Dispatch internal alert to marketing@officebazzar.com: tries verified direct SMTP/Resend first,
  // then Zoho Mail REST API, then falls back to Zoho CRM Send Mail API with CRM record context.
  const zohoResult: ZohoEmailDispatchResult = await sendZohoEmail({
    toEmail: cleanRecipient,
    toName: 'Office Bazzar',
    replyTo: quotation.email,
    subject,
    html,
    text,
    quoteId: crmContext?.zohoQuoteId,
    leadId: crmContext?.zohoLeadId,
    contactId: crmContext?.zohoContactId,
    attachInventoryPdf: false,
    isInternalNotification: true,
  });

  if (zohoResult.success) {
    sentQuoteRecipientKeys.add(dedupKey);
    return {
      recipient: cleanRecipient,
      role: roleLabel,
      success: true,
      status: 'sent',
      provider: zohoResult.provider,
      messageId: zohoResult.messageId,
    };
  }

  return {
    recipient: cleanRecipient,
    role: roleLabel,
    success: false,
    status: 'failed',
    provider: zohoResult.provider,
    error: zohoResult.error,
    missingScopes: zohoResult.missingScopes,
  };
}

/**
 * Send internal admin email notification exclusively to marketing@officebazzar.com
 */
export async function sendQuoteEmailNotification(
  quotation: Quotation,
  crmContext?: { zohoQuoteId?: string; zohoContactId?: string }
): Promise<QuoteEmailNotificationResult> {
  const { marketingEmail } = getNotificationRecipients();

  const adminResult = await sendAdminQuotationEmail(
    quotation,
    marketingEmail,
    marketingEmail,
    'Marketing Lead Desk',
    crmContext
  );

  return {
    success: adminResult.success,
    provider: (adminResult.provider as QuoteEmailNotificationResult['provider']) || 'zoho_crm_send_mail',
    admin1: adminResult,
    admin2: adminResult,
    to: marketingEmail,
    cc: '',
    error: adminResult.error,
  };
}

/**
 * Dispatch notification exclusively to:
 * 1. Customer Confirmation Email (the requesting buyer)
 * 2. Dedicated Internal Notification: marketing@officebazzar.com ONLY
 * (Never routes to sales4@officebazzar.com or dm@officebazzar.com)
 */
export async function dispatchQuotationNotifications(
  quotation: Quotation,
  crmContext: QuotationNotificationContext
): Promise<NotificationResult[]> {
  const results: NotificationResult[] = [];
  const { marketingEmail } = getNotificationRecipients();

  // 1. Production submission source validation
  if (!crmContext || (crmContext.source !== 'production_customer_submission' && crmContext.source !== 'admin_manual_retry' && crmContext.source !== 'outbox_drain')) {
    console.warn(
      `[NotificationService] Notification rejected: Invalid or non-production submission source.`
    );
    return [];
  }

  // 2. Authoritative record validation: Must be a newly created submission (native Quote, hybrid Lead, or DB persisted)
  if (crmContext.action !== 'created' && crmContext.action !== 'updated' && !crmContext.zohoQuoteId && !crmContext.zohoLeadId) {
    console.log(
      `[NotificationService] Notification skipped: Quotation [${quotation.quotationNumber}] action is "${crmContext?.action}" (not a recognized submission event).`
    );
    return [];
  }

  // 3. Dispatch Customer Confirmation Email AND the exclusive Marketing Alert Email concurrently
  const [customerRes, adminRes] = await Promise.all([
    sendCustomerQuotationEmail(quotation, crmContext).catch((err) => ({
      channel: 'email_quote' as const,
      recipient: quotation.email,
      status: 'failed' as const,
      provider: 'zoho_crm_send_mail',
      errorMessage: err instanceof Error ? err.message : String(err),
    })),
    sendAdminQuotationEmail(
      quotation,
      marketingEmail,
      marketingEmail,
      'Marketing Lead Desk',
      crmContext
    ).catch((err): AdminRecipientStatus => ({
      recipient: marketingEmail,
      role: 'Marketing Lead Desk',
      success: false,
      status: 'failed',
      provider: 'zoho_crm_send_mail',
      messageId: undefined,
      missingScopes: undefined,
      error: err instanceof Error ? err.message : String(err),
    })),
  ]);

  // 1. Customer Confirmation Email Result
  results.push(customerRes);

  // 2. Exclusive Marketing Alert Email Result
  await createNotificationLog({
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    channel: 'email_admin',
    recipient: marketingEmail,
    status: adminRes.status === 'sent' ? 'sent' : 'failed',
    errorMessage: adminRes.error,
    metadata: {
      role: 'MARKETING_LEAD',
      assignedTo: 'Marketing',
      provider: adminRes.provider,
      messageId: adminRes.messageId,
      zohoQuoteId: crmContext?.zohoQuoteId,
      zohoLeadId: crmContext?.zohoLeadId,
      syncMode: crmContext?.syncMode,
      missingScopes: adminRes.missingScopes,
    },
  });

  results.push({
    channel: 'email_admin',
    recipient: marketingEmail,
    status: adminRes.status,
    provider: adminRes.provider,
    messageId: adminRes.messageId,
    errorMessage: adminRes.error,
    missingScopes: adminRes.missingScopes,
  });

  return results;
}

/**
 * Retry a previously logged admin notification without recreating or duplicating the Zoho CRM quotation
 */
export async function retryNotification(logId: string): Promise<{ success: boolean; message: string }> {
  const logs = await getNotificationLogs();
  const log = logs.find((l) => l.id === logId);

  if (!log) {
    return { success: false, message: 'Notification log entry not found' };
  }

  const quotation = await getQuotationById(log.quotationId);
  if (!quotation) {
    return { success: false, message: 'Associated quotation could not be found in Zoho CRM' };
  }

  const { salesEmail, marketingEmail } = getNotificationRecipients();
  const targetRecipient = log.recipient.trim().toLowerCase();
  const partnerEmail = targetRecipient === salesEmail.toLowerCase() ? marketingEmail : salesEmail;
  const roleLabel =
    targetRecipient === salesEmail.toLowerCase() ? 'ADMIN 1 (Sales)' : 'ADMIN 2 (Marketing)';

  // Clear dedup key for this specific recipient so manual retry executes
  const dedupKey = `${quotation.idempotencyKey || quotation.quotationNumber || quotation.id}:${targetRecipient}`;
  sentQuoteRecipientKeys.delete(dedupKey);

  const zohoQuoteId =
    typeof log.metadata?.zohoQuoteId === 'string' ? log.metadata.zohoQuoteId : quotation.id;

  const retryRes = await sendAdminQuotationEmail(
    quotation,
    targetRecipient,
    partnerEmail,
    roleLabel,
    { zohoQuoteId }
  );

  await updateNotificationLog(log.id, {
    status: retryRes.status === 'sent' ? 'sent' : 'failed',
    attempts: (log.attempts || 1) + 1,
    lastAttemptAt: new Date().toISOString(),
    errorMessage: retryRes.error || undefined,
  });

  return {
    success: retryRes.success,
    message: retryRes.success
      ? `Notification delivered to ${targetRecipient} via ${retryRes.provider}`
      : `Retry failed for ${targetRecipient}: ${retryRes.error || 'Unknown error'}`,
  };
}

/**
 * Format plain-text email message for Contact Us customer enquiry
 */
export function buildContactUsEmailText(
  submission: ContactUsSubmission,
  salesEmail: string = 'sales4@officebazzar.com',
  marketingEmail: string = 'marketing@officebazzar.com'
): string {
  return `OFFICEBAZZAR CUSTOMER CONTACT ENQUIRY
==================================================
Reference Number : ${submission.referenceNumber}
Submission Time  : ${submission.submittedAt}
Notification To  : ${salesEmail} & ${marketingEmail}

CUSTOMER & BUSINESS DETAILS:
--------------------------------------------------
Customer Name    : ${submission.name}
Company Name     : ${submission.companyName || 'Not Provided'}
Customer Email   : ${submission.email}
Phone Number     : ${submission.phone}

CUSTOMER MESSAGE:
--------------------------------------------------
${submission.message}
`;
}

/**
 * Format rich HTML email message for Contact Us customer enquiry
 */
export function buildContactUsEmailHtml(
  submission: ContactUsSubmission,
  salesEmail: string = 'sales4@officebazzar.com',
  marketingEmail: string = 'marketing@officebazzar.com'
): string {
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>New Customer Contact Message</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f3f4f6; margin: 0; padding: 20px;">
  <div style="max-width: 600px; margin: 0 auto; background: #ffffff; border-radius: 8px; overflow: hidden; border: 1px solid #e5e7eb;">
    <div style="background-color: #004b87; padding: 20px 24px; color: #ffffff;">
      <h1 style="margin: 0; font-size: 20px; font-weight: 700;">OfficeBazzar &bull; Contact Us Message</h1>
      <p style="margin: 4px 0 0 0; font-size: 13px; opacity: 0.9;">Reference: ${submission.referenceNumber} (${submission.submittedAt})</p>
    </div>
    <div style="padding: 24px; font-size: 13px; color: #0f172a;">
      <p><strong>Customer Name:</strong> ${submission.name}</p>
      <p><strong>Company Name:</strong> ${submission.companyName || 'Not Provided'}</p>
      <p><strong>Email:</strong> ${submission.email}</p>
      <p><strong>Phone:</strong> ${submission.phone}</p>
      <p><strong>Message:</strong><br/>${submission.message}</p>
      <p style="font-size: 11px; color: #64748b;">Recipients: ${salesEmail}, ${marketingEmail}</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Dispatch official Contact Us email alert to Sales and Marketing via Zoho Email API
 */
export async function sendContactUsEmailNotification(
  submission: ContactUsSubmission
): Promise<ContactEmailNotificationResult> {
  const { salesEmail, marketingEmail } = getNotificationRecipients();
  const subject = `New Contact Enquiry — Office Bazzar [Ref: ${submission.referenceNumber}]`;
  const html = buildContactUsEmailHtml(submission, salesEmail, marketingEmail);
  const text = buildContactUsEmailText(submission, salesEmail, marketingEmail);

  const [admin1, admin2] = await Promise.all([
    sendZohoEmail({
      toEmail: salesEmail,
      toName: 'Sales Desk',
      replyTo: submission.email,
      subject,
      html,
      text,
    }),
    sendZohoEmail({
      toEmail: marketingEmail,
      toName: 'Marketing Desk',
      replyTo: submission.email,
      subject,
      html,
      text,
    }),
  ]);

  const success = admin1.success && admin2.success;
  const error = [admin1.error, admin2.error].filter(Boolean).join(' | ');

  return {
    success,
    messageId: admin1.messageId || admin2.messageId,
    provider: admin1.provider,
    to: salesEmail,
    cc: marketingEmail,
    error: error || undefined,
  };
}

/**
 * Build plain-text Final Quotation email for Customer (dispatched ONLY after Admin approval)
 */
export function buildCustomerFinalQuotationEmailText(quotation: Quotation): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const pdfUrl = `${siteUrl}/api/admin/quotations/${encodeURIComponent(quotation.quotationNumber)}/pdf`;

  const subtotal = quotation.subtotal ?? quotation.indicativeSubtotal ?? 0;
  const discountAmount = quotation.discountAmount ?? 0;
  const discountPercent = quotation.discountPercent ?? 0;
  const gstPercent = quotation.gstPercent ?? 18;
  const gstAmount = quotation.gstAmount ?? quotation.indicativeGstAmount ?? 0;
  const deliveryCharges = quotation.deliveryCharges ?? 0;
  const additionalCharges = quotation.additionalCharges ?? 0;
  const grandTotal = quotation.grandTotal ?? quotation.quotedAmount ?? quotation.indicativeTotal ?? 0;

  const itemsText = quotation.items
    .map((item, idx) => {
      const lineTotal = item.lineSubtotal ?? item.quantity * item.indicativeUnitPrice;
      return `${idx + 1}. ${item.productName} (SKU: ${item.sku}${item.packSize ? ` | ${item.packSize}` : ''})
   Quantity: ${item.quantity} | Unit Price: ₹${item.indicativeUnitPrice.toLocaleString('en-IN')} | Line Total: ₹${lineTotal.toLocaleString('en-IN')}`;
    })
    .join('\n\n');

  return `OFFICIAL COMMERCIAL QUOTATION — ${BUSINESS_CONFIG.legalEntityName.toUpperCase()}
======================================================================
Quotation Reference : ${quotation.quotationNumber} (Rev v${quotation.version || 1})
Quotation Date      : ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
Valid Until         : ${quotation.validUntil || '30 Days from Issue'}

PREPARED FOR:
----------------------------------------------------------------------
Customer Name       : ${quotation.customerName}
Company Name        : ${quotation.companyName}
Email               : ${quotation.email}
Phone               : ${quotation.phone}
Customer GSTIN      : ${quotation.gstin || 'Not Provided'}
Delivery Address    : ${quotation.deliveryLocation ? `${quotation.deliveryLocation} - ` : ''}PIN ${quotation.pincode}

QUOTED LINE ITEMS (${quotation.items.length} Items):
----------------------------------------------------------------------
${itemsText}

COMMERCIAL SUMMARY:
----------------------------------------------------------------------
Subtotal (Excl. Tax)          : ₹${subtotal.toLocaleString('en-IN')}
Discount (${discountPercent}%)              : -₹${discountAmount.toLocaleString('en-IN')}
Taxable Amount                : ₹${Math.max(0, subtotal - discountAmount).toLocaleString('en-IN')}
GST (${gstPercent}%)                    : +₹${gstAmount.toLocaleString('en-IN')}
Delivery & Transport Charges  : +₹${deliveryCharges.toLocaleString('en-IN')}
Additional Charges            : +₹${additionalCharges.toLocaleString('en-IN')}
----------------------------------------------------------------------
FINAL GRAND TOTAL (INR)       : ₹${grandTotal.toLocaleString('en-IN')}
======================================================================

PAYMENT TERMS:
${quotation.paymentTerms || '100% Advance against Proforma Invoice or as mutually agreed.'}

TERMS & CONDITIONS:
${quotation.termsAndConditions || 'Standard Office Bazzar B2B commercial terms apply.'}

PRINT / DOWNLOAD OFFICIAL QUOTATION PDF:
${pdfUrl}

For order confirmation or queries, contact:
${BUSINESS_CONFIG.legalEntityName}
${BUSINESS_CONFIG.headquarters.address}, ${BUSINESS_CONFIG.headquarters.city} - ${BUSINESS_CONFIG.headquarters.pincode}
Phone: ${BUSINESS_CONFIG.contact.salesPhone} | Email: ${BUSINESS_CONFIG.contact.salesEmail}
`;
}

/**
 * Build rich Office Bazzar Branded HTML Final Quotation email for Customer
 */
export function buildCustomerFinalQuotationEmailHtml(quotation: Quotation): string {
  const siteUrl = BUSINESS_CONFIG.websiteUrl;
  const pdfUrl = `${siteUrl}/api/admin/quotations/${encodeURIComponent(quotation.quotationNumber)}/pdf`;

  const subtotal = quotation.subtotal ?? quotation.indicativeSubtotal ?? 0;
  const discountAmount = quotation.discountAmount ?? 0;
  const discountPercent = quotation.discountPercent ?? 0;
  const taxableSubtotal = Math.max(0, subtotal - discountAmount);
  const gstPercent = quotation.gstPercent ?? 18;
  const gstAmount = quotation.gstAmount ?? quotation.indicativeGstAmount ?? 0;
  const deliveryCharges = quotation.deliveryCharges ?? 0;
  const additionalCharges = quotation.additionalCharges ?? 0;
  const grandTotal = quotation.grandTotal ?? quotation.quotedAmount ?? quotation.indicativeTotal ?? 0;

  const itemsRows = quotation.items
    .map((item, idx) => {
      const lineSub = item.lineSubtotal ?? item.quantity * item.indicativeUnitPrice;
      return `
      <tr style="border-bottom: 1px solid #e2e8f0;">
        <td style="padding: 10px 8px; font-size: 12px; color: #64748b; text-align: center;">${idx + 1}</td>
        <td style="padding: 10px 8px; font-size: 13px; color: #0f172a;">
          <div style="font-weight: 700;">${item.productName}</div>
          <div style="font-size: 11px; color: #64748b;">SKU: ${item.sku} &bull; Pack: ${item.packSize || 'Standard'}${item.hsnCode ? ` &bull; HSN: ${item.hsnCode}` : ''}</div>
        </td>
        <td style="padding: 10px 8px; font-size: 13px; text-align: center; color: #0f172a; font-weight: 700;">${item.quantity}</td>
        <td style="padding: 10px 8px; font-size: 13px; text-align: right; color: #0f172a;">₹${item.indicativeUnitPrice.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
        <td style="padding: 10px 8px; font-size: 13px; text-align: right; color: #0f172a; font-weight: 700;">₹${lineSub.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Final Quotation ${quotation.quotationNumber} | Office Bazzar</title>
</head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background-color: #f1f5f9; margin: 0; padding: 24px;">
  <div style="max-width: 720px; margin: 0 auto; background: #ffffff; border-radius: 12px; overflow: hidden; border: 1px solid #cbd5e1; box-shadow: 0 4px 12px rgba(15,23,42,0.06);">
    <!-- Branded Header -->
    <div style="background: linear-gradient(135deg, #0f172a 0%, #1e3a8a 100%); padding: 24px 28px; color: #ffffff;">
      <table style="width: 100%; border-collapse: collapse;">
        <tr>
          <td>
            <div style="font-size: 22px; font-weight: 800; letter-spacing: -0.5px;">OFFICE BAZZAR</div>
            <div style="font-size: 12px; color: #cbd5e1; margin-top: 2px;">${BUSINESS_CONFIG.legalEntityName}</div>
            <div style="font-size: 11px; color: #94a3b8; margin-top: 4px;">
              ${BUSINESS_CONFIG.headquarters.address}, ${BUSINESS_CONFIG.headquarters.city} – ${BUSINESS_CONFIG.headquarters.pincode}
            </div>
          </td>
          <td style="text-align: right; vertical-align: top;">
            <span style="background-color: #dc2626; color: #ffffff; font-size: 11px; font-weight: 800; padding: 5px 10px; border-radius: 4px; text-transform: uppercase; letter-spacing: 0.5px;">
              OFFICIAL QUOTATION
            </span>
            <div style="font-size: 16px; font-weight: 800; color: #ffffff; margin-top: 8px;">${quotation.quotationNumber}</div>
            <div style="font-size: 11px; color: #cbd5e1;">Valid Till: <strong>${quotation.validUntil || '30 Days'}</strong></div>
          </td>
        </tr>
      </table>
    </div>

    <div style="padding: 28px;">
      <!-- Customer & Quotation Metadata -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;">
        <tr>
          <td style="padding: 16px; width: 55%; vertical-align: top; border-right: 1px solid #e2e8f0;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 6px;">Quotation Prepared For</div>
            <div style="font-size: 15px; font-weight: 800; color: #0f172a;">${quotation.companyName}</div>
            <div style="font-size: 13px; color: #334155; margin-top: 2px;">Attn: <strong>${quotation.customerName}</strong></div>
            <div style="font-size: 12px; color: #475569; margin-top: 4px;">Email: ${quotation.email} &bull; Phone: ${quotation.phone}</div>
            ${quotation.gstin ? `<div style="font-size: 12px; color: #0f172a; margin-top: 4px;"><strong>Customer GSTIN:</strong> ${quotation.gstin}</div>` : ''}
            <div style="font-size: 12px; color: #475569; margin-top: 4px;">
              <strong>Delivery Address:</strong> ${quotation.deliveryLocation ? `${quotation.deliveryLocation}, ` : ''}PIN: ${quotation.pincode}
            </div>
          </td>
          <td style="padding: 16px; width: 45%; vertical-align: top; font-size: 12px; color: #334155;">
            <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; color: #64748b; margin-bottom: 6px;">Quotation Details</div>
            <div style="margin-bottom: 4px;"><strong>Original RFQ Ref:</strong> ${quotation.quotationNumber}</div>
            <div style="margin-bottom: 4px;"><strong>Revision:</strong> Version ${quotation.version || 1}</div>
            <div style="margin-bottom: 4px;"><strong>Issue Date:</strong> ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</div>
            <div style="margin-bottom: 4px;"><strong>Valid Until:</strong> <span style="color: #dc2626; font-weight: 700;">${quotation.validUntil || '30 Days'}</span></div>
            <div><strong>Sales Desk:</strong> ${BUSINESS_CONFIG.contact.salesPhone}</div>
          </td>
        </tr>
      </table>

      <!-- Line Items Table -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px;">
        <thead>
          <tr style="background-color: #0f172a; color: #ffffff;">
            <th style="padding: 10px 8px; font-size: 11px; text-transform: uppercase; text-align: center; width: 40px;">#</th>
            <th style="padding: 10px 8px; font-size: 11px; text-transform: uppercase; text-align: left;">Product Description &amp; SKU</th>
            <th style="padding: 10px 8px; font-size: 11px; text-transform: uppercase; text-align: center; width: 70px;">Qty</th>
            <th style="padding: 10px 8px; font-size: 11px; text-transform: uppercase; text-align: right; width: 110px;">Unit Price (₹)</th>
            <th style="padding: 10px 8px; font-size: 11px; text-transform: uppercase; text-align: right; width: 120px;">Amount (₹)</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRows}
        </tbody>
      </table>

      <!-- Totals Breakdown -->
      <table style="width: 100%; border-collapse: collapse; margin-bottom: 24px;">
        <tr>
          <td style="width: 50%; vertical-align: top; padding-right: 16px;">
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; font-size: 12px; color: #334155;">
              <div style="font-weight: 700; color: #0f172a; text-transform: uppercase; font-size: 11px; margin-bottom: 4px;">Payment Terms</div>
              <div style="white-space: pre-wrap;">${quotation.paymentTerms || '100% Advance against Proforma Invoice or as mutually agreed.'}</div>
            </div>
          </td>
          <td style="width: 50%; vertical-align: top;">
            <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
              <tr>
                <td style="padding: 5px 8px; text-align: right; color: #475569;">Subtotal:</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #0f172a;">₹${subtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
              ${discountAmount > 0
      ? `<tr>
                <td style="padding: 5px 8px; text-align: right; color: #16a34a;">Discount (${discountPercent}%):</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #16a34a;">-₹${discountAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
              <tr>
                <td style="padding: 5px 8px; text-align: right; color: #475569;">Taxable Subtotal:</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #0f172a;">₹${taxableSubtotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`
      : ''
    }
              <tr>
                <td style="padding: 5px 8px; text-align: right; color: #475569;">GST (${gstPercent}%):</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #0f172a;">+₹${gstAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
              ${deliveryCharges > 0
      ? `<tr>
                <td style="padding: 5px 8px; text-align: right; color: #475569;">Delivery &amp; Transport Charges:</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #0f172a;">+₹${deliveryCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`
      : ''
    }
              ${additionalCharges > 0
      ? `<tr>
                <td style="padding: 5px 8px; text-align: right; color: #475569;">Additional Charges:</td>
                <td style="padding: 5px 8px; text-align: right; font-weight: 600; color: #0f172a;">+₹${additionalCharges.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`
      : ''
    }
              <tr style="border-top: 2px solid #0f172a; background-color: #fef2f2;">
                <td style="padding: 10px 8px; text-align: right; font-size: 14px; font-weight: 800; color: #0f172a;">Grand Total (INR):</td>
                <td style="padding: 10px 8px; text-align: right; font-size: 16px; font-weight: 800; color: #dc2626;">₹${grandTotal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>
            </table>
          </td>
        </tr>
      </table>

      <!-- Terms & Conditions -->
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px; font-size: 11px; color: #475569; margin-bottom: 24px;">
        <div style="font-weight: 700; color: #0f172a; text-transform: uppercase; margin-bottom: 6px;">Terms &amp; Conditions</div>
        <div style="white-space: pre-wrap; line-height: 1.5;">${quotation.termsAndConditions || 'Standard Office Bazzar commercial terms apply.'}</div>
      </div>

      <!-- View / Print PDF Button -->
      <div style="text-align: center; margin: 20px 0;">
        <a href="${pdfUrl}" target="_blank" style="background-color: #1e3a8a; color: #ffffff; text-decoration: none; padding: 12px 28px; font-size: 13px; font-weight: 700; border-radius: 6px; display: inline-block;">
          View &amp; Download Official Quotation PDF &rarr;
        </a>
      </div>
    </div>

    <div style="background: #f8fafc; border-top: 1px solid #e2e8f0; padding: 14px 28px; text-align: center; font-size: 11px; color: #64748b;">
      ${BUSINESS_CONFIG.legalEntityName} &bull; ${BUSINESS_CONFIG.contact.salesEmail} &bull; ${BUSINESS_CONFIG.contact.salesPhone} &bull; <a href="${siteUrl}" style="color: #1e3a8a;">www.officebazzar.com</a>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Send the approved Final Quotation to the Customer via Zoho CRM Send Mail API
 */
export async function sendFinalQuotationToCustomer(
  quotation: Quotation
): Promise<{
  success: boolean;
  recipient: string;
  provider: string;
  messageId?: string;
  error?: string;
}> {
  const customerEmail = (quotation.email || '').trim().toLowerCase();
  if (!customerEmail || !customerEmail.includes('@')) {
    return {
      success: false,
      recipient: customerEmail,
      provider: 'zoho_crm_send_mail',
      error: 'Customer email address is missing or invalid on this quotation.',
    };
  }

  const { salesEmail } = getNotificationRecipients();
  const subject = `Official Quotation ${quotation.quotationNumber} from Office Bazzar (${quotation.companyName || quotation.customerName})`;
  const html = buildCustomerFinalQuotationEmailHtml(quotation);
  const text = buildCustomerFinalQuotationEmailText(quotation);
  const zohoQuoteId = quotation.zohoQuoteId || (/^\d+$/.test(quotation.id) ? quotation.id : undefined);

  const zohoRes = await sendZohoEmail({
    toEmail: customerEmail,
    toName: quotation.customerName || quotation.companyName,
    replyTo: salesEmail,
    subject,
    html,
    text,
    quoteId: zohoQuoteId,
    contactId: quotation.zohoContactId,
    attachInventoryPdf: true, // Preserve approved quotation PDF attachment for customer email
  });

  await createNotificationLog({
    quotationId: quotation.id,
    quotationNumber: quotation.quotationNumber,
    channel: 'email_quote',
    recipient: customerEmail,
    status: zohoRes.success ? 'sent' : 'failed',
    errorMessage: zohoRes.error,
    metadata: {
      role: 'CUSTOMER_FINAL_QUOTATION',
      provider: zohoRes.provider,
      messageId: zohoRes.messageId,
      zohoQuoteId,
      version: quotation.version || 1,
      grandTotal: quotation.grandTotal ?? quotation.quotedAmount,
    },
  });

  return {
    success: zohoRes.success,
    recipient: customerEmail,
    provider: zohoRes.provider,
    messageId: zohoRes.messageId,
    error: zohoRes.error,
  };
}
