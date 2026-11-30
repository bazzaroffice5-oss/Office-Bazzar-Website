import nodemailer from 'nodemailer';

export interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  hasExplicitSmtpPass: boolean;
  resendApiKey: string;
  fromName: string;
  fromEmail: string;
  adminEmail: string;
}

/**
 * Normalize a From address so we never double-wrap `"Name" <Name <email@domain.com>>`.
 */
export function formatFromHeader(fromName: string, rawFromEmail: string): string {
  const cleaned = rawFromEmail.replace(/[\r\n]/g, '').trim();
  const angleMatch = cleaned.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  const bareEmail = angleMatch ? angleMatch[1].trim() : cleaned;
  const cleanName = fromName.replace(/[\r\n"]/g, '').trim() || 'Office Bazzar';

  if (angleMatch && cleaned.indexOf('<') > 0) {
    // Already formatted like "Office Bazzar <quotes@officebazzar.com>"
    return cleaned;
  }
  return `"${cleanName}" <${bareEmail}>`;
}

/**
 * Extract bare email address from either "Name <a@b.com>" or "a@b.com".
 */
export function extractBareEmail(rawAddress: string): string {
  const cleaned = rawAddress.replace(/[\r\n]/g, '').trim();
  const angleMatch = cleaned.match(/<([^<>@\s]+@[^<>@\s]+)>/);
  return angleMatch ? angleMatch[1].trim() : cleaned;
}

export function getSmtpConfig(): SmtpConfig {
  const host = (
    process.env.SMTP_HOST ||
    process.env.MAIL_HOST ||
    process.env.ZOHO_MAIL_HOST ||
    'smtppro.zoho.in'
  ).trim();

  const portRaw = (
    process.env.SMTP_PORT ||
    process.env.MAIL_PORT ||
    '465'
  ).trim();
  const port = parseInt(portRaw, 10) || 465;

  const secureEnv = (process.env.SMTP_SECURE || '').trim().toLowerCase();
  const secure = secureEnv === 'true' ? true : secureEnv === 'false' ? false : port === 465;

  const user = (
    process.env.SMTP_USER ||
    process.env.SMTP_USERNAME ||
    process.env.MAIL_USER ||
    process.env.ZOHO_MAIL_USER ||
    process.env.ZOHO_USER_EMAIL ||
    'marketing@officebazzar.com'
  ).trim();

  const pass = (
    process.env.SMTP_PASS ||
    process.env.SMTP_PASSWORD ||
    process.env.MAIL_PASS ||
    process.env.ZOHO_MAIL_PASS ||
    process.env.ZOHO_APP_PASSWORD ||
    ''
  ).trim();

  const resendApiKey = (
    process.env.RESEND_API_KEY ||
    process.env.EMAIL_API_KEY ||
    ''
  ).trim();

  const hasExplicitSmtpPass = Boolean(pass);

  // If no explicit SMTP password is configured, but a Resend API key is available, use Resend SMTP
  const isResendFallback = !hasExplicitSmtpPass && Boolean(resendApiKey);
  const effectiveHost = isResendFallback ? 'smtp.resend.com' : host;
  const effectivePort = isResendFallback ? 465 : port;
  const effectiveSecure = isResendFallback ? true : secure;
  const effectiveUser = isResendFallback ? 'resend' : user;
  const effectivePass = isResendFallback ? resendApiKey : pass;

  const fromName = (
    process.env.EMAIL_FROM_NAME ||
    process.env.MAIL_FROM_NAME ||
    process.env.SMTP_FROM_NAME ||
    'Office Bazzar'
  ).trim();

  const fromEmail = (
    process.env.SMTP_FROM ||
    process.env.EMAIL_FROM_ADDRESS ||
    process.env.MAIL_FROM_ADDRESS ||
    process.env.EMAIL_FROM ||
    process.env.MAIL_FROM ||
    user ||
    'marketing@officebazzar.com'
  ).trim();

  const adminEmail = (
    process.env.ADMIN_NOTIFICATION_EMAIL ||
    process.env.QUOTE_MARKETING_EMAIL ||
    process.env.MARKETING_EMAIL ||
    'marketing@officebazzar.com'
  ).trim();

  return {
    host: effectiveHost,
    port: effectivePort,
    secure: effectiveSecure,
    user: effectiveUser,
    pass: effectivePass,
    hasExplicitSmtpPass,
    resendApiKey,
    fromName,
    fromEmail,
    adminEmail,
  };
}

/**
 * Creates a serverless-hardened Nodemailer transport instance.
 * Persistent connection pooling is disabled (pool: false) because Vercel/serverless functions freeze
 * and destroy background sockets, which would cause intermittent ECONNRESET or socket hangup errors.
 */
export function createServerlessTransporter(override?: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
}) {
  const config = getSmtpConfig();
  const host = override?.host || config.host;
  const port = override?.port ?? config.port;
  const secure = override?.secure ?? config.secure;
  const user = override?.user || config.user;
  const pass = override?.pass || config.pass;

  if (!pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure, // true for port 465, false for port 587
    auth: {
      user,
      pass,
    },
    pool: false, // strictly single-request connection for serverless safety
    connectionTimeout: 8000, // 8s connection timeout
    greetingTimeout: 5000,   // 5s greeting timeout
    socketTimeout: 10000,    // 10s socket timeout
    requireTLS: !secure && (port === 587 || port === 25),
    tls: {
      rejectUnauthorized: process.env.NODE_ENV === 'production',
    },
  });
}

export interface MailOptions {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
}

export interface SendMailResult {
  success: boolean;
  messageId?: string;
  error?: string;
  provider: 'SMTP' | 'RESEND' | 'NONE';
}

/**
 * Verify that the SMTP server explicitly accepted every target recipient.
 */
function verifySmtpAcceptance(
  info: { messageId?: string; accepted?: Array<string | { address: string }>; rejected?: Array<string | { address: string }> },
  targetRecipients: string[]
): { ok: boolean; error?: string } {
  const acceptedList = (info.accepted || []).map((a) =>
    (typeof a === 'string' ? a : a.address || '').trim().toLowerCase()
  );
  const rejectedList = (info.rejected || []).map((r) =>
    (typeof r === 'string' ? r : r.address || '').trim().toLowerCase()
  );

  for (const target of targetRecipients) {
    const lower = target.trim().toLowerCase();
    if (rejectedList.includes(lower)) {
      return { ok: false, error: `SMTP server rejected recipient ${target}` };
    }
    if (acceptedList.length > 0 && !acceptedList.includes(lower)) {
      return { ok: false, error: `SMTP server did not confirm acceptance for ${target}` };
    }
  }

  if (!info.messageId && acceptedList.length === 0) {
    return { ok: false, error: 'SMTP server returned no messageId or accepted recipients' };
  }

  return { ok: true };
}

/**
 * Send email directly through the Resend HTTPS API (fast, serverless-safe, returns exact validation diagnostics).
 */
export async function sendViaResendApi(options: MailOptions): Promise<SendMailResult> {
  const config = getSmtpConfig();
  if (!config.resendApiKey) {
    return {
      success: false,
      error: 'Resend API key (RESEND_API_KEY / EMAIL_API_KEY) is not configured.',
      provider: 'NONE',
    };
  }

  const fromHeader = formatFromHeader(config.fromName, config.fromEmail);
  const toList = Array.isArray(options.to) ? options.to : [options.to];
  const replyToClean = options.replyTo ? extractBareEmail(options.replyTo) : extractBareEmail(config.fromEmail);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.resendApiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        from: fromHeader,
        to: toList,
        reply_to: replyToClean || undefined,
        subject: options.subject,
        html: options.html,
        text: options.text || options.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    const data: any = await res.json().catch(() => ({}));
    if (res.ok && data?.id) {
      return {
        success: true,
        messageId: String(data.id),
        provider: 'RESEND',
      };
    }

    const detail = data?.message || data?.error || JSON.stringify(data);
    return {
      success: false,
      error: `Resend API rejected (HTTP ${res.status}): ${detail}`,
      provider: 'RESEND',
    };
  } catch (err) {
    return {
      success: false,
      error: `Resend API error: ${err instanceof Error ? err.message : String(err)}`,
      provider: 'RESEND',
    };
  }
}

/**
 * Sends email via serverless SMTP (e.g. Zoho Mail SMTP / custom SMTP) with automatic 1-time retry
 * on transient socket errors and automatic failover to Resend HTTPS API / Resend SMTP.
 * Strictly verifies recipient acceptance before reporting success.
 */
export async function sendSmtpEmailWithRetry(options: MailOptions): Promise<SendMailResult> {
  const config = getSmtpConfig();
  const targetRecipients = (Array.isArray(options.to) ? options.to : [options.to]).map((r) => r.trim());
  const errors: string[] = [];

  // If no explicit SMTP password is set, go straight to Resend HTTPS API (faster & clearer diagnostics than Resend SMTP)
  if (!config.hasExplicitSmtpPass) {
    if (config.resendApiKey) {
      const resendRes = await sendViaResendApi(options);
      if (resendRes.success) {
        return resendRes;
      }
      if (resendRes.error) {
        errors.push(resendRes.error);
      }
    } else {
      return {
        success: false,
        error: 'No SMTP password (SMTP_PASS / ZOHO_APP_PASSWORD) or Resend API key configured in environment variables.',
        provider: 'NONE',
      };
    }

    // Secondary attempt via Resend SMTP in case HTTPS API had a transient network issue
    if (config.resendApiKey) {
      const fromHeader = formatFromHeader(config.fromName, config.fromEmail);
      const replyToClean = options.replyTo ? extractBareEmail(options.replyTo) : extractBareEmail(config.fromEmail);
      const mailPayload = {
        from: fromHeader,
        to: targetRecipients,
        replyTo: replyToClean,
        subject: options.subject,
        html: options.html,
        text: options.text || options.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      };
      try {
        const resendSmtp = createServerlessTransporter({
          host: 'smtp.resend.com',
          port: 465,
          secure: true,
          user: 'resend',
          pass: config.resendApiKey,
        });
        if (resendSmtp) {
          const info = await resendSmtp.sendMail(mailPayload);
          const check = verifySmtpAcceptance(info, targetRecipients);
          if (check.ok) {
            return {
              success: true,
              messageId: info.messageId,
              provider: 'SMTP',
            };
          }
          if (check.error) errors.push(check.error);
        }
      } catch (smtpErr: any) {
        errors.push(`Resend SMTP error: ${smtpErr?.message || String(smtpErr)}`);
      }
    }

    return {
      success: false,
      error: errors.join(' | '),
      provider: 'RESEND',
    };
  }

  // Explicit SMTP credentials are configured (e.g. Zoho Mail SMTP smtppro.zoho.in or custom SMTP host)
  const transporter = createServerlessTransporter();
  if (!transporter) {
    return {
      success: false,
      error: 'SMTP credentials (user/password) not configured in environment variables.',
      provider: 'NONE',
    };
  }

  // For Zoho Mail SMTP, the envelope/from address should align with the authenticated user if EMAIL_FROM_ADDRESS is unverified
  const fromHeader = formatFromHeader(config.fromName, config.fromEmail);
  const replyToClean = options.replyTo ? extractBareEmail(options.replyTo) : extractBareEmail(config.fromEmail);
  const mailPayload = {
    from: fromHeader,
    to: targetRecipients,
    replyTo: replyToClean,
    subject: options.subject,
    html: options.html,
    text: options.text || options.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
  };

  try {
    const info = await transporter.sendMail(mailPayload);
    const check = verifySmtpAcceptance(info, targetRecipients);
    if (check.ok) {
      return {
        success: true,
        messageId: info.messageId,
        provider: 'SMTP',
      };
    }
    errors.push(check.error || 'SMTP delivery not confirmed for recipient');
  } catch (firstError: any) {
    const isTransient =
      firstError?.code === 'ETIMEDOUT' ||
      firstError?.code === 'ECONNRESET' ||
      firstError?.code === 'ESOCKET' ||
      firstError?.command === 'CONN';

    if (isTransient) {
      console.warn('[SMTP] First attempt failed with transient error. Retrying after 800ms backoff...', firstError.message);
      await new Promise((resolve) => setTimeout(resolve, 800));
      try {
        const retryTransporter = createServerlessTransporter();
        if (retryTransporter) {
          const retryInfo = await retryTransporter.sendMail(mailPayload);
          const retryCheck = verifySmtpAcceptance(retryInfo, targetRecipients);
          if (retryCheck.ok) {
            return {
              success: true,
              messageId: retryInfo.messageId,
              provider: 'SMTP',
            };
          }
          errors.push(retryCheck.error || 'SMTP retry did not confirm recipient acceptance');
        }
      } catch (retryError: any) {
        console.error('[SMTP] Retry attempt failed:', retryError);
        errors.push(`SMTP (${config.host}) retry error: ${retryError?.message || String(retryError)}`);
      }
    } else {
      console.error('[SMTP] Send failed:', firstError);
      errors.push(`SMTP (${config.host}) error: ${firstError?.message || String(firstError)}`);
    }
  }

  // Failover to Resend HTTPS API if primary SMTP failed and Resend API key is available
  if (config.resendApiKey && config.host !== 'smtp.resend.com') {
    console.warn('[SMTP] Primary SMTP failed; attempting failover via Resend API...');
    const resendRes = await sendViaResendApi(options);
    if (resendRes.success) {
      return resendRes;
    }
    if (resendRes.error) {
      errors.push(resendRes.error);
    }
  }

  return {
    success: false,
    error: errors.join(' | '),
    provider: 'SMTP',
  };
}
