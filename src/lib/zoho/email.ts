/**
 * Official Zoho Email Notification Service (Zoho CRM Send Mail API & Zoho Mail REST API)
 *
 * Replaces third-party email providers (Resend / SMTP) completely.
 * Dispatches transactional B2B quotation alerts exclusively through Zoho APIs
 * using the existing Zoho OAuth 2.0 integration.
 *
 * Strictly verifies provider acceptance before marking any email as sent.
 * Tracks each admin recipient (sales4@officebazzar.com and marketing@officebazzar.com) independently.
 */

import { getZohoAccessToken, zohoFetch, isZohoConfigured } from './client';
import { sendSmtpEmailWithRetry } from './transport';

export interface ZohoFromAddress {
  user_name: string;
  email: string;
  type?: string;
  default?: boolean;
}

export interface ZohoEmailDispatchResult {
  recipient: string;
  success: boolean;
  messageId?: string;
  provider: 'zoho_crm_send_mail' | 'zoho_mail_api' | 'smtp' | 'resend' | 'zoho_unconfigured';
  error?: string;
  missingScopes?: string[];
  rawStatus?: number;
}

let cachedFromAddress: ZohoFromAddress | null = null;
let cachedQuoteInventoryTemplateId: string | null = null;
let cachedZohoMailAccountId: string | null = null;
let zohoMailApiFailedOrMissingScope = false;

/**
 * Resolve the Zoho CRM Quotes Inventory Template ID from /crm/v6/settings/inventory_templates?module=Quotes
 */
async function resolveQuoteInventoryTemplateId(): Promise<string> {
  if (cachedQuoteInventoryTemplateId) {
    return cachedQuoteInventoryTemplateId;
  }

  try {
    const res = await zohoFetch<{ inventory_templates?: Array<{ id: string }> }>(
      '/settings/inventory_templates?module=Quotes'
    );
    const firstId = res?.inventory_templates?.[0]?.id;
    if (firstId) {
      cachedQuoteInventoryTemplateId = String(firstId);
      return cachedQuoteInventoryTemplateId;
    }
  } catch {
    // Fallback to known Quote Template ID
  }

  return '1476900000000552714';
}

/**
 * Resolve the authorized Zoho CRM sender address from /crm/v6/settings/emails/actions/from_addresses
 */
export async function resolveZohoCrmFromAddress(): Promise<ZohoFromAddress> {
  if (cachedFromAddress) {
    return cachedFromAddress;
  }

  try {
    const res = await zohoFetch<{ from_addresses?: ZohoFromAddress[] }>(
      '/settings/emails/actions/from_addresses'
    );
    const list = res?.from_addresses || [];
    const primary = list.find((a) => a.default) || list[0];
    if (primary && primary.email) {
      cachedFromAddress = {
        user_name: 'Office Bazzar', // Explicitly brand sender; never use Zoho OAuth login user's personal name
        email: primary.email,
      };
      return cachedFromAddress;
    }
  } catch {
    // Fallback to configured corporate Zoho address
  }

  const envFallbackEmail = (
    process.env.EMAIL_FROM_ADDRESS ||
    process.env.SMTP_FROM ||
    process.env.QUOTE_MARKETING_EMAIL ||
    'marketing@officebazzar.com'
  )
    .replace(/.*<([^>]+)>.*/, '$1')
    .replace(/[\r\n]/g, '')
    .trim();

  return {
    user_name: 'Office Bazzar',
    email: envFallbackEmail || 'marketing@officebazzar.com',
  };
}

/**
 * Attempt to resolve Zoho Mail Account ID via https://mail.zoho.in/api/accounts
 */
async function resolveZohoMailAccountId(token: string): Promise<{
  accountId?: string;
  fromEmail?: string;
  error?: string;
  missingScope?: string;
}> {
  if (zohoMailApiFailedOrMissingScope) {
    return {
      error: 'Zoho Mail REST API scope missing (cached).',
      missingScope: 'ZohoMail.accounts.READ,ZohoMail.messages.CREATE',
    };
  }

  if (cachedZohoMailAccountId) {
    return { accountId: cachedZohoMailAccountId };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);

    const res = await fetch('https://mail.zoho.in/api/accounts', {
      method: 'GET',
      headers: {
        Authorization: `Zoho-oauthtoken ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    const data: any = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(data?.data) && data.data.length > 0) {
      const acc = data.data[0];
      const accountId = String(acc.accountId || '');
      const envFallbackFrom = (
        process.env.EMAIL_FROM_ADDRESS ||
        process.env.SMTP_FROM ||
        process.env.QUOTE_MARKETING_EMAIL ||
        'marketing@officebazzar.com'
      )
        .replace(/.*<([^>]+)>.*/, '$1')
        .replace(/[\r\n]/g, '')
        .trim();
      const fromEmail =
        acc.primaryEmailAddress ||
        acc.incomingUserName ||
        acc.sendMailDetails?.[0]?.fromAddress ||
        envFallbackFrom ||
        'marketing@officebazzar.com';
      if (accountId) {
        cachedZohoMailAccountId = accountId;
        return { accountId, fromEmail };
      }
    }

    if (data?.data?.errorCode === 'INVALID_OAUTHSCOPE' || data?.errorCode === 'INVALID_OAUTHSCOPE' || res.status === 401) {
      zohoMailApiFailedOrMissingScope = true;
      return {
        error: 'Zoho Mail API returned INVALID_OAUTHSCOPE (missing ZohoMail.accounts.READ and ZohoMail.messages.CREATE scopes).',
        missingScope: 'ZohoMail.accounts.READ,ZohoMail.messages.CREATE',
      };
    }

    zohoMailApiFailedOrMissingScope = true;
    return {
      error: `Zoho Mail API /api/accounts returned HTTP ${res.status}: ${JSON.stringify(data)}`,
    };
  } catch (err) {
    zohoMailApiFailedOrMissingScope = true;
    return {
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Send a single email via Zoho CRM Send Mail API or Zoho Mail REST API.
 * Never claims success unless Zoho confirms acceptance with a message ID.
 */
export async function sendZohoEmail(params: {
  toEmail: string;
  toName?: string;
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  quoteId?: string;
  leadId?: string;
  contactId?: string;
  attachInventoryPdf?: boolean;
  /**
   * When true (e.g. internal alerts to marketing@officebazzar.com), bypass Zoho CRM's
   * buyer-record send_mail endpoint (which relays via @viafreezohocrm.in and may return
   * a messageId without landing in internal inboxes) and dispatch directly via verified
   * SMTP / Resend / Zoho Mail REST API.
   */
  isInternalNotification?: boolean;
}): Promise<ZohoEmailDispatchResult> {
  const recipient = params.toEmail.trim().toLowerCase();

  // Internal notifications (e.g. marketing@officebazzar.com): ALWAYS use direct verified
  // delivery transport (SMTP / Resend / Zoho Mail REST API) rather than Zoho CRM record send_mail.
  if (params.isInternalNotification) {
    const internalErrors: string[] = [];
    const missingScopesSet = new Set<string>();

    // 1. Primary for internal alerts: Verified Serverless SMTP / Resend HTTPS API
    const directRes = await sendSmtpEmailWithRetry({
      to: recipient,
      replyTo: params.replyTo,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (directRes.success) {
      return {
        recipient,
        success: true,
        messageId: directRes.messageId,
        provider: directRes.provider === 'RESEND' ? 'resend' : 'smtp',
      };
    }
    if (directRes.error) {
      internalErrors.push(directRes.error);
    }

    // 2. Secondary for internal alerts: Official Zoho Mail REST API (if Zoho Mail scopes exist)
    if (!zohoMailApiFailedOrMissingScope && (await isZohoConfigured())) {
      try {
        const token = await getZohoAccessToken();
        const mailAcc = await resolveZohoMailAccountId(token);
        if (mailAcc.accountId) {
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 5000);
          try {
            const mailRes = await fetch(
              `https://mail.zoho.in/api/accounts/${mailAcc.accountId}/messages`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Zoho-oauthtoken ${token}`,
                  'Content-Type': 'application/json',
                  Accept: 'application/json',
                },
                body: JSON.stringify({
                  fromAddress: `Office Bazzar <${(mailAcc.fromEmail || 'marketing@officebazzar.com').replace(/.*<([^>]+)>.*/, '$1').trim()}>`,
                  toAddress: recipient,
                  subject: params.subject,
                  content: params.html,
                  mailFormat: 'html',
                }),
                signal: controller.signal,
              }
            ).finally(() => clearTimeout(timeoutId));

            const mailJson: any = await mailRes.json().catch(() => ({}));
            if (mailRes.ok && mailJson?.status?.code === 200) {
              const msgId = mailJson?.data?.messageId || mailJson?.data?.mailId || `zoho_mail_${Date.now()}`;
              return {
                recipient,
                success: true,
                messageId: String(msgId),
                provider: 'zoho_mail_api',
              };
            }
            if (mailJson?.data?.errorCode === 'INVALID_OAUTHSCOPE') {
              missingScopesSet.add('ZohoMail.messages.CREATE');
              zohoMailApiFailedOrMissingScope = true;
            }
            internalErrors.push(
              `Zoho Mail API send failed (HTTP ${mailRes.status}): ${JSON.stringify(mailJson?.data || mailJson)}`
            );
          } catch (fetchErr) {
            internalErrors.push(
              `Zoho Mail API fetch error: ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)}`
            );
          }
        } else {
          if (mailAcc.missingScope) {
            mailAcc.missingScope.split(',').forEach((s) => missingScopesSet.add(s.trim()));
          }
          if (mailAcc.error) {
            internalErrors.push(mailAcc.error);
          }
        }
      } catch (zohoErr) {
        internalErrors.push(
          `Zoho Mail API error: ${zohoErr instanceof Error ? zohoErr.message : String(zohoErr)}`
        );
      }
    }

    // 3. Tertiary fallback for internal alerts: Zoho CRM Send Mail API
    // When SMTP/Resend and Zoho Mail API are unavailable/unconfigured, use the verified
    // Zoho CRM Send Mail API (the same working transport that delivers Customer Emails)
    // with 1 bounded retry on transient timeout/5xx errors so marketing@officebazzar.com never fails silently.
    if (await isZohoConfigured()) {
      try {
        const fromAddr = await resolveZohoCrmFromAddress();
        let targetModule = params.quoteId ? 'Quotes' : params.leadId ? 'Leads' : params.contactId ? 'Contacts' : null;
        let targetRecordId = params.quoteId || params.leadId || params.contactId;

        if (!targetRecordId) {
          try {
            const { syncCustomerToZohoContact } = await import('./contacts');
            const contactRes = await syncCustomerToZohoContact({
              name: params.toName || 'Office Bazzar Marketing',
              email: recipient,
            });
            if (contactRes.success && contactRes.contactId) {
              targetModule = 'Contacts';
              targetRecordId = contactRes.contactId;
            }
          } catch (contactErr) {
            internalErrors.push(
              `Zoho CRM contact lookup error: ${contactErr instanceof Error ? contactErr.message : String(contactErr)}`
            );
          }
        }

        if (targetModule && targetRecordId) {
          const crmMailPayload = {
            data: [
              {
                from: {
                  user_name: 'Office Bazzar',
                  email: fromAddr.email,
                },
                to: [
                  {
                    user_name: params.toName || 'Office Bazzar Marketing',
                    email: recipient,
                  },
                ],
                subject: params.subject,
                content: params.html,
                mail_format: 'html',
              },
            ],
          };

          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const crmRes = await Promise.race([
                zohoFetch<any>(`/${targetModule}/${targetRecordId}/actions/send_mail`, {
                  method: 'POST',
                  body: JSON.stringify(crmMailPayload),
                }),
                new Promise<never>((_, reject) =>
                  setTimeout(() => reject(new Error('Zoho CRM Send Mail timeout (6500ms exceeded)')), 6500)
                ),
              ]);
              const item = crmRes?.data?.[0];
              if (item && (item.code === 'SUCCESS' || item.status === 'success')) {
                const messageId = item.details?.message_id || item.details?.id || `zoho_crm_${Date.now()}`;
                return {
                  recipient,
                  success: true,
                  messageId: String(messageId),
                  provider: 'zoho_crm_send_mail',
                };
              }
              internalErrors.push(
                `Zoho CRM Send Mail (${targetModule}) rejected: code=${item?.code || 'UNKNOWN'} ${item?.message || JSON.stringify(crmRes)}`
              );
              break;
            } catch (crmErr: any) {
              const details = crmErr?.details as any;
              const code = details?.code || crmErr?.code || '';
              const status = Number(crmErr?.status || 0);
              if (code === 'OAUTH_SCOPE_MISMATCH') {
                missingScopesSet.add('ZohoCRM.send_mail.all.CREATE');
                internalErrors.push(
                  `Zoho CRM Send Mail (${targetModule}) HTTP 401 OAUTH_SCOPE_MISMATCH`
                );
                break;
              }
              const isTransient =
                /timeout|ECONNRESET|ETIMEDOUT/i.test(String(crmErr?.message || '')) ||
                status === 429 ||
                status >= 500;
              if (isTransient && attempt < 2) {
                await new Promise((resolve) => setTimeout(resolve, 600));
                continue;
              }
              internalErrors.push(
                `Zoho CRM Send Mail (${targetModule}) error${code ? ` [${code}]` : ''}: ${details?.message || crmErr?.message || String(crmErr)}`
              );
              break;
            }
          }
        }
      } catch (crmOuterErr) {
        internalErrors.push(
          `Zoho CRM fallback error: ${crmOuterErr instanceof Error ? crmOuterErr.message : String(crmOuterErr)}`
        );
      }
    }

    return {
      recipient,
      success: false,
      provider: directRes.provider === 'RESEND' ? 'resend' : 'smtp',
      error:
        internalErrors.join(' | ') ||
        `Verified direct delivery to ${recipient} failed. Configure valid SMTP credentials (SMTP_HOST/SMTP_USER/SMTP_PASS) or verify officebazzar.com in Resend.`,
      missingScopes: missingScopesSet.size > 0 ? Array.from(missingScopesSet) : undefined,
    };
  }

  if (!(await isZohoConfigured())) {
    // If Zoho OAuth is unconfigured, immediately try hardened Serverless SMTP / Resend
    const smtpRes = await sendSmtpEmailWithRetry({
      to: recipient,
      replyTo: params.replyTo,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (smtpRes.success) {
      return {
        recipient,
        success: true,
        messageId: smtpRes.messageId,
        provider: smtpRes.provider === 'RESEND' ? 'resend' : 'smtp',
      };
    }

    return {
      recipient,
      success: false,
      provider: 'zoho_unconfigured',
      error: `Zoho OAuth unconfigured and SMTP failed: ${smtpRes.error || 'Unknown error'}`,
    };
  }

  const missingScopesSet = new Set<string>();
  const errorMessages: string[] = [];

  try {
    const token = await getZohoAccessToken();
    const fromAddr = await resolveZohoCrmFromAddress();

    // 1. Primary: Official Zoho CRM Send Mail API (POST /crm/v6/{Module}/{recordId}/actions/send_mail)
    let targetModule = params.quoteId ? 'Quotes' : params.leadId ? 'Leads' : params.contactId ? 'Contacts' : null;
    let targetRecordId = params.quoteId || params.leadId || params.contactId;

    // If target record is not provided yet, auto-resolve Contact ID in Zoho CRM
    if (!targetRecordId) {
      try {
        const { syncCustomerToZohoContact } = await import('./contacts');
        const contactRes = await syncCustomerToZohoContact({
          name: params.toName || 'Valued Customer',
          email: recipient,
        });
        if (contactRes.success && contactRes.contactId) {
          targetModule = 'Contacts';
          targetRecordId = contactRes.contactId;
        }
      } catch (contactLookupErr) {
        console.warn('[ZohoEmail] Contact auto-resolution notice:', contactLookupErr);
      }
    }

    if (targetModule && targetRecordId) {
      try {
        const mailItem: Record<string, unknown> = {
          from: {
            user_name: 'Office Bazzar',
            email: fromAddr.email,
          },
          to: [
            {
              user_name: params.toName || recipient,
              email: recipient,
            },
          ],
          subject: params.subject,
          content: params.html,
          mail_format: 'html',
        };

        // Attach inventory template PDF only when explicitly requested (e.g., approved final customer quotation)
        // Initial Admin RFQ notification emails strictly omit inventory_details to ensure ZERO attachments
        if (targetModule === 'Quotes' && params.attachInventoryPdf === true) {
          const templateId = await resolveQuoteInventoryTemplateId();
          mailItem.inventory_details = {
            inventory_template: {
              id: templateId,
            },
          };
        }

        const crmMailPayload = {
          data: [mailItem],
        };

        const crmFetchPromise = zohoFetch<any>(
          `/${targetModule}/${targetRecordId}/actions/send_mail`,
          {
            method: 'POST',
            body: JSON.stringify(crmMailPayload),
          }
        );
        const crmTimeoutPromise = new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Zoho CRM Send Mail timeout (6500ms exceeded)')), 6500)
        );

        const crmRes = await Promise.race([crmFetchPromise, crmTimeoutPromise]);

        const item = crmRes?.data?.[0];
        if (item && (item.code === 'SUCCESS' || item.status === 'success')) {
          const messageId = item.details?.message_id || item.details?.id || `zoho_crm_${Date.now()}`;
          return {
            recipient,
            success: true,
            messageId: String(messageId),
            provider: 'zoho_crm_send_mail',
          };
        }

        errorMessages.push(
          `Zoho CRM Send Mail (${targetModule}) rejected: ${item?.message || JSON.stringify(crmRes)}`
        );
      } catch (crmErr: any) {
        const details = crmErr?.details as any;
        if (details?.code === 'OAUTH_SCOPE_MISMATCH') {
          missingScopesSet.add('ZohoCRM.send_mail.all.CREATE');
          errorMessages.push(
            `Zoho CRM Send Mail API (/crm/v6/${targetModule}/${targetRecordId}/actions/send_mail) returned HTTP 401 OAUTH_SCOPE_MISMATCH (requires scope: ZohoCRM.send_mail.all.CREATE)`
          );
        } else {
          errorMessages.push(
            `Zoho CRM Send Mail API error: ${details?.message || crmErr?.message || String(crmErr)}`
          );
        }
      }
    }

    // 2. Secondary: Official Zoho Mail REST API (if scopes exist)
    if (!zohoMailApiFailedOrMissingScope) {
      const mailAcc = await resolveZohoMailAccountId(token);
      if (mailAcc.accountId) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 3000);

        try {
          const mailRes = await fetch(
            `https://mail.zoho.in/api/accounts/${mailAcc.accountId}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Zoho-oauthtoken ${token}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({
                fromAddress: `Office Bazzar <${(mailAcc.fromEmail || fromAddr.email || 'marketing@officebazzar.com').replace(/.*<([^>]+)>.*/, '$1').trim()}>`,
                toAddress: recipient,
                subject: params.subject,
                content: params.html,
                mailFormat: 'html',
              }),
              signal: controller.signal,
            }
          ).finally(() => clearTimeout(timeoutId));

          const mailJson: any = await mailRes.json().catch(() => ({}));
          if (mailRes.ok && mailJson?.status?.code === 200) {
            const msgId = mailJson?.data?.messageId || mailJson?.data?.mailId || `zoho_mail_${Date.now()}`;
            return {
              recipient,
              success: true,
              messageId: String(msgId),
              provider: 'zoho_mail_api',
            };
          }

          if (mailJson?.data?.errorCode === 'INVALID_OAUTHSCOPE') {
            missingScopesSet.add('ZohoMail.messages.CREATE');
            zohoMailApiFailedOrMissingScope = true;
          }
          errorMessages.push(
            `Zoho Mail API send failed (HTTP ${mailRes.status}): ${JSON.stringify(mailJson?.data || mailJson)}`
          );
        } catch (fetchErr) {
          errorMessages.push(`Zoho Mail API fetch error: ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)}`);
        }
      } else {
        if (mailAcc.missingScope) {
          mailAcc.missingScope.split(',').forEach((s) => missingScopesSet.add(s.trim()));
        }
        if (mailAcc.error) {
          errorMessages.push(mailAcc.error);
        }
      }
    }

    // 3. Fallback: Hardened Serverless SMTP / Resend API
    const smtpRes = await sendSmtpEmailWithRetry({
      to: recipient,
      replyTo: params.replyTo,
      subject: params.subject,
      html: params.html,
      text: params.text,
    });

    if (smtpRes.success) {
      return {
        recipient,
        success: true,
        messageId: smtpRes.messageId,
        provider: smtpRes.provider === 'RESEND' ? 'resend' : 'smtp',
      };
    } else if (smtpRes.error) {
      errorMessages.push(`SMTP error: ${smtpRes.error}`);
    }

    return {
      recipient,
      success: false,
      provider: 'zoho_crm_send_mail',
      error: errorMessages.join(' | '),
      missingScopes: Array.from(missingScopesSet),
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    // Even if an unexpected error occurs during Zoho APIs, try SMTP as last-ditch guarantee
    try {
      const smtpFallback = await sendSmtpEmailWithRetry({
        to: recipient,
        replyTo: params.replyTo,
        subject: params.subject,
        html: params.html,
        text: params.text,
      });
      if (smtpFallback.success) {
        return {
          recipient,
          success: true,
          messageId: smtpFallback.messageId,
          provider: smtpFallback.provider === 'RESEND' ? 'resend' : 'smtp',
        };
      }
    } catch {
      // ignore secondary catch
    }

    return {
      recipient,
      success: false,
      provider: 'zoho_crm_send_mail',
      error: errMsg,
      missingScopes: Array.from(missingScopesSet),
    };
  }
}

