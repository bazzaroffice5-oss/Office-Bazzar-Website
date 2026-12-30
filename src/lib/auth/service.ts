/**
 * Server-Side Authentication & Session Service
 *
 * Provides secure, Supabase-free customer authentication:
 * 1. Cryptographically signed stateless OTP verification tickets.
 * 2. Persistent replay protection and automatic expiration.
 * 3. Secure HttpOnly, Secure, SameSite cookies for sessions.
 * 4. Zero password or secret storage in Zoho CRM.
 * 5. Customer business profiles and addresses loaded directly from Zoho CRM Contacts.
 */

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { sendZohoEmail } from '@/lib/zoho/email';
import { checkDistributedRateLimit } from '@/lib/distributed/coordinator';

const SESSION_COOKIE_NAME = 'ob_session';
const OTP_TICKET_COOKIE_NAME = 'ob_auth_ticket';
const SESSION_EXPIRY_SECONDS = 30 * 24 * 60 * 60; // 30 Days
const OTP_EXPIRY_SECONDS = 10 * 60; // 10 Minutes
const OTP_COOLDOWN_SECONDS = 60; // 60 Seconds resend cooldown
const OTP_MAX_PER_EMAIL_HOUR = 3;
const OTP_MAX_PER_EMAIL_DAY = 5;
const OTP_MAX_PER_IP_HOUR = 5;
const OTP_MAX_PER_IP_DAY = 10;
const OTP_MAX_VERIFY_ATTEMPTS = 5;
const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCKOUT_SECONDS = 15 * 60; // 15 Minutes

let fallbackProcessAuthSecret: string | null = null;

// In-memory safety nets (supplementing distributed KV rate limiting)
const localOtpBucketMap = new Map<string, { count: number; resetAt: number }>();
const otpFailedAttemptsMap = new Map<string, { attempts: number; expiresAt: number }>();
const consumedOtpTicketsMap = new Map<string, number>();
const loginFailureMap = new Map<string, { attempts: number; resetAt: number }>();

function getAuthSecret(): string {
  const explicit =
    process.env.AUTH_SECRET_KEY?.trim() ||
    process.env.ADMIN_SECRET_KEY?.trim();
  if (explicit) return explicit;

  // Derive deterministic server-only secret from private backend env secrets (never hardcoded in repo)
  const privateMaterial = [
    process.env.CLOUDINARY_API_SECRET || '',
    process.env.ZOHO_CLIENT_SECRET || '',
    process.env.KV_REST_API_TOKEN || '',
    process.env.UPSTASH_REDIS_REST_TOKEN || '',
  ]
    .filter(Boolean)
    .join('|');

  if (privateMaterial) {
    return crypto
      .createHmac('sha256', privateMaterial)
      .update('officebazzar_auth_secret_v2')
      .digest('hex');
  }

  if (!fallbackProcessAuthSecret) {
    fallbackProcessAuthSecret = crypto.randomBytes(32).toString('hex');
  }
  return fallbackProcessAuthSecret;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getClientIp(request: NextRequest | Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip')?.trim() || '127.0.0.1';
}

export function isValidEmailAddress(email?: unknown): email is string {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 100) return false;
  if (/[\r\n\0<>]/.test(trimmed)) return false;
  return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(trimmed);
}

const CORE_ADMIN_EMAILS = [
  'sales4@officebazzar.com',
  'marketing@officebazzar.com',
] as const;

export function getAdminAllowedEmails(): string[] {
  const envEmails = [
    process.env.ALLOWED_ADMIN_EMAILS,
    process.env.ADMIN_ALLOWED_EMAILS,
    process.env.ADMIN_EMAIL,
  ]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .flatMap((raw) =>
      raw
        .split(/[,;\s]+/)
        .map((e) => e.replace(/^["']+|["']+$/g, '').trim().toLowerCase())
        .filter(Boolean)
    );

  return Array.from(new Set([...CORE_ADMIN_EMAILS, ...envEmails]));
}

export function isAdminEmailAddress(email: string): boolean {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!clean) return false;
  return getAdminAllowedEmails().includes(clean);
}

export function isAllowedOtpRecipient(email: string): boolean {
  const clean = String(email ?? '').trim().toLowerCase();
  if (!isValidEmailAddress(clean)) return false;
  // Customers authenticate via passwordless OTP; administrative accounts must sign in with password.
  return !isAdminEmailAddress(clean);
}

/**
 * Strict Origin / Referer check for mutating auth & email endpoints.
 * Requires Origin (or Referer) matching officebazzar.com / request host (or localhost in dev).
 */
export function isValidSameSiteOrigin(request: NextRequest | Request): boolean {
  const origin = request.headers.get('origin');
  const referer = request.headers.get('referer');
  const secFetchSite = (request.headers.get('sec-fetch-site') || '').trim().toLowerCase();
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .split(':')[0]
    .trim()
    .toLowerCase();
  const isProd = process.env.NODE_ENV === 'production';

  const sourceHeader = origin || referer;
  if (!sourceHeader) {
    // Allow explicit same-origin browser requests (Sec-Fetch-Site: same-origin) even if Referer is stripped
    if (secFetchSite === 'same-origin') {
      return true;
    }
    // Reject requests with no Origin/Referer/Sec-Fetch-Site in production (blocks curl/bot scripts)
    return !isProd;
  }

  try {
    const parsed = new URL(sourceHeader);
    const hostname = parsed.hostname.toLowerCase();

    if (hostname === 'officebazzar.com' || hostname.endsWith('.officebazzar.com')) {
      return true;
    }
    if (host && hostname === host) {
      return true;
    }
    if (!isProd && (hostname === 'localhost' || hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function checkLocalRateBucket(
  key: string,
  limit: number,
  windowSec: number
): { allowed: boolean; resetSec: number } {
  const now = Date.now();
  const existing = localOtpBucketMap.get(key);
  if (!existing || now > existing.resetAt) {
    localOtpBucketMap.set(key, { count: 1, resetAt: now + windowSec * 1000 });
    return { allowed: true, resetSec: windowSec };
  }
  if (existing.count >= limit) {
    return {
      allowed: false,
      resetSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  existing.count += 1;
  return {
    allowed: true,
    resetSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

async function enforceDualRateLimit(
  key: string,
  limit: number,
  windowSec: number
): Promise<{ allowed: boolean; resetSec: number }> {
  const local = checkLocalRateBucket(key, limit, windowSec);
  if (!local.allowed) return local;

  try {
    const dist = await checkDistributedRateLimit(key, limit, windowSec);
    if (!dist.allowed) {
      return { allowed: false, resetSec: Math.max(1, dist.resetSec) };
    }
  } catch {
    // Local bucket already enforced above
  }

  return local;
}

export async function checkLoginBruteForce(
  key: string
): Promise<{ allowed: boolean; retryAfterSec: number }> {
  const now = Date.now();
  const record = loginFailureMap.get(key);
  if (record && now <= record.resetAt && record.attempts >= LOGIN_MAX_FAILURES) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((record.resetAt - now) / 1000)),
    };
  }
  if (record && now > record.resetAt) {
    loginFailureMap.delete(key);
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const record = loginFailureMap.get(key);
  if (!record || now > record.resetAt) {
    loginFailureMap.set(key, {
      attempts: 1,
      resetAt: now + LOGIN_LOCKOUT_SECONDS * 1000,
    });
  } else {
    record.attempts += 1;
  }
}

export function clearLoginFailures(key: string): void {
  loginFailureMap.delete(key);
}

export interface SessionUser {
  id: string; // Zoho Contact ID or consistent user ID
  email: string;
  name: string;
  companyName?: string;
  role: 'customer' | 'admin' | 'staff';
  zohoContactId?: string;
  zohoAccountId?: string;
}

interface OtpTicketPayload {
  email: string;
  name?: string;
  otpHash: string;
  expiresAt: number;
  issuedAt: number;
  attempts: number;
}

/**
 * Compute HMAC-SHA256 signature for a payload
 */
function signPayload(data: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

/**
 * Generate a cryptographically secure 6-digit numeric OTP and signed ticket.
 * Enforces strict per-email + per-IP rate limits and resend cooldowns, and
 * suppresses OTP dispatch for internal/admin emails to prevent employee inbox spam.
 */
export async function createAndSendOtp(
  email: string,
  name?: string,
  clientIp?: string
): Promise<{
  success: boolean;
  ticket: string;
  cooldown: number;
  error?: string;
  rateLimited?: boolean;
  retryAfterSec?: number;
  suppressed?: boolean;
}> {
  const cleanEmail = email.trim().toLowerCase();
  const cleanIp = (clientIp || 'unknown').trim();
  const emailKeyHash = crypto.createHash('sha256').update(cleanEmail).digest('hex').slice(0, 24);

  // 0. Block admin/staff accounts from OTP flow (admins must use password sign-in); allow valid customer emails.
  if (!isAllowedOtpRecipient(cleanEmail)) {
    return {
      success: true,
      ticket: '',
      cooldown: OTP_COOLDOWN_SECONDS,
      suppressed: true,
    };
  }

  // 1. Strict per-recipient-email 60-second resend cooldown (enforced even for authorized emails)
  const cooldownCheck = await enforceDualRateLimit(
    `otp:email:cooldown:${emailKeyHash}`,
    1,
    OTP_COOLDOWN_SECONDS
  );
  if (!cooldownCheck.allowed) {
    return {
      success: false,
      ticket: '',
      cooldown: cooldownCheck.resetSec,
      rateLimited: true,
      retryAfterSec: cooldownCheck.resetSec,
      error: `Please wait ${cooldownCheck.resetSec} seconds before requesting another verification code.`,
    };
  }

  // 2. Strict per-recipient-email hourly cap (max 3/hour)
  const emailHourCheck = await enforceDualRateLimit(
    `otp:email:hour:${emailKeyHash}`,
    OTP_MAX_PER_EMAIL_HOUR,
    3600
  );
  if (!emailHourCheck.allowed) {
    return {
      success: false,
      ticket: '',
      cooldown: emailHourCheck.resetSec,
      rateLimited: true,
      retryAfterSec: emailHourCheck.resetSec,
      error: 'Too many verification code requests for this email. Please try again later.',
    };
  }

  // 3. Strict per-recipient-email daily cap (max 5/24h)
  const emailDayCheck = await enforceDualRateLimit(
    `otp:email:day:${emailKeyHash}`,
    OTP_MAX_PER_EMAIL_DAY,
    86400
  );
  if (!emailDayCheck.allowed) {
    return {
      success: false,
      ticket: '',
      cooldown: emailDayCheck.resetSec,
      rateLimited: true,
      retryAfterSec: emailDayCheck.resetSec,
      error: 'Daily verification code limit reached for this email. Please try again tomorrow.',
    };
  }

  // 4. Strict per-IP hourly & daily caps
  if (cleanIp && cleanIp !== 'unknown') {
    const ipHourCheck = await enforceDualRateLimit(
      `otp:ip:hour:${cleanIp}`,
      OTP_MAX_PER_IP_HOUR,
      3600
    );
    if (!ipHourCheck.allowed) {
      return {
        success: false,
        ticket: '',
        cooldown: ipHourCheck.resetSec,
        rateLimited: true,
        retryAfterSec: ipHourCheck.resetSec,
        error: 'Too many verification requests from your network. Please try again later.',
      };
    }

    const ipDayCheck = await enforceDualRateLimit(
      `otp:ip:day:${cleanIp}`,
      OTP_MAX_PER_IP_DAY,
      86400
    );
    if (!ipDayCheck.allowed) {
      return {
        success: false,
        ticket: '',
        cooldown: ipDayCheck.resetSec,
        rateLimited: true,
        retryAfterSec: ipDayCheck.resetSec,
        error: 'Daily verification request limit reached for your network. Please try again tomorrow.',
      };
    }
  }

  const secret = getAuthSecret();

  // 6. Generate 6-digit OTP
  const otp = crypto.randomInt(100000, 999999).toString();
  const salt = crypto.randomBytes(8).toString('hex');
  const otpHash = crypto
    .createHash('sha256')
    .update(`${cleanEmail}:${otp}:${salt}:${secret}`)
    .digest('hex');

  const now = Date.now();
  const payload: OtpTicketPayload = {
    email: cleanEmail,
    name: name?.trim().slice(0, 80) || undefined,
    otpHash: `${otpHash}:${salt}`,
    expiresAt: now + OTP_EXPIRY_SECONDS * 1000,
    issuedAt: now,
    attempts: 0,
  };

  const serialized = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = signPayload(serialized, secret);
  const ticket = `${serialized}.${signature}`;

  // 7. Dispatch OTP Email via Zoho Email API
  try {
    await sendOtpEmail(cleanEmail, otp, payload.name);
  } catch (emailErr) {
    console.error('[AuthService] Failed to send OTP email:', emailErr);
  }

  if (process.env.NODE_ENV !== 'production') {
    console.log(`[AuthService Dev] Generated OTP for ${cleanEmail}: ${otp}`);
  }

  return { success: true, ticket, cooldown: OTP_COOLDOWN_SECONDS };
}

/**
 * Verify a submitted OTP against a signed ticket.
 * Enforces server-side attempt lockout and single-use replay prevention.
 */
export function verifyOtpTicket(
  ticketString: string,
  submittedOtp: string
): { success: boolean; email?: string; name?: string; error?: string } {
  if (!ticketString || !submittedOtp) {
    return { success: false, error: 'OTP ticket and code are required.' };
  }

  const cleanOtp = submittedOtp.trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return { success: false, error: 'Please enter a valid 6-digit verification code.' };
  }

  const parts = ticketString.split('.');
  if (parts.length !== 2) {
    return { success: false, error: 'Invalid verification ticket format.' };
  }

  const [serialized, signature] = parts;
  const secret = getAuthSecret();
  const expectedSig = signPayload(serialized, secret);

  if (
    signature.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))
  ) {
    return { success: false, error: 'Tampered or invalid verification ticket.' };
  }

  const ticketFingerprint = crypto.createHash('sha256').update(ticketString).digest('hex');
  const now = Date.now();

  // Prune expired consumed tickets opportunistically
  if (consumedOtpTicketsMap.size > 500) {
    for (const [k, exp] of consumedOtpTicketsMap.entries()) {
      if (now > exp) consumedOtpTicketsMap.delete(k);
    }
  }

  if (consumedOtpTicketsMap.has(ticketFingerprint)) {
    return { success: false, error: 'Verification code has already been used. Please request a new code.' };
  }

  let payload: OtpTicketPayload;
  try {
    payload = JSON.parse(Buffer.from(serialized, 'base64url').toString('utf8'));
  } catch {
    return { success: false, error: 'Malformed ticket payload.' };
  }

  if (now > payload.expiresAt) {
    return { success: false, error: 'Verification code has expired. Please request a new code.' };
  }

  const attemptRec = otpFailedAttemptsMap.get(ticketFingerprint);
  if (attemptRec && now <= attemptRec.expiresAt && attemptRec.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
    return { success: false, error: 'Too many incorrect attempts. Please request a new code.' };
  }

  const [expectedHash, salt] = payload.otpHash.split(':');
  const computedHash = crypto
    .createHash('sha256')
    .update(`${payload.email}:${cleanOtp}:${salt}:${secret}`)
    .digest('hex');

  if (
    expectedHash.length !== computedHash.length ||
    !crypto.timingSafeEqual(Buffer.from(expectedHash), Buffer.from(computedHash))
  ) {
    const nextAttempts = (attemptRec && now <= attemptRec.expiresAt ? attemptRec.attempts : 0) + 1;
    otpFailedAttemptsMap.set(ticketFingerprint, {
      attempts: nextAttempts,
      expiresAt: payload.expiresAt,
    });
    return { success: false, error: 'Invalid verification code. Please check and try again.' };
  }

  // Mark ticket as consumed (single-use replay protection)
  consumedOtpTicketsMap.set(ticketFingerprint, payload.expiresAt);
  otpFailedAttemptsMap.delete(ticketFingerprint);

  return {
    success: true,
    email: payload.email,
    name: payload.name,
  };
}

/**
 * Send branded HTML email containing the OTP verification code via Zoho Email API
 */
async function sendOtpEmail(email: string, otp: string, name?: string): Promise<void> {
  const safeName = name ? escapeHtml(name.replace(/[\r\n]/g, '').trim()) : '';
  const customerGreeting = safeName ? `Hello ${safeName},` : 'Hello,';
  const plainGreeting = name ? `Hello ${name.replace(/[\r\n]/g, '').trim()},` : 'Hello,';

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"></head>
<body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background-color: #f8fafc; margin: 0; padding: 24px; color: #0f172a;">
  <div style="max-width: 520px; margin: 0 auto; background: #ffffff; border-radius: 12px; border: 1px solid #e2e8f0; overflow: hidden;">
    <div style="background-color: #0f172a; padding: 24px 32px; text-align: center;">
      <h1 style="margin: 0; font-size: 20px; font-weight: 700; color: #ffffff;">Office Bazzar</h1>
      <p style="margin: 4px 0 0; font-size: 13px; color: #94a3b8;">Customer Account Verification</p>
    </div>
    <div style="padding: 32px;">
      <p style="font-size: 15px; line-height: 1.5; margin: 0 0 16px;">${customerGreeting}</p>
      <p style="font-size: 14px; line-height: 1.6; color: #475569; margin: 0 0 24px;">
        Use the following one-time verification code to securely access your Office Bazzar account. This code is valid for 10 minutes.
      </p>
      <div style="background-color: #f1f5f9; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px; border: 1px dashed #cbd5e1;">
        <span style="font-size: 32px; font-weight: 800; letter-spacing: 6px; color: #0f172a; font-family: monospace;">${otp}</span>
      </div>
      <p style="font-size: 12px; color: #64748b; margin: 0;">
        <strong>Security Notice:</strong> Never share this code with anyone.
      </p>
    </div>
  </div>
</body>
</html>`;

  await sendZohoEmail({
    toEmail: email,
    toName: name?.replace(/[\r\n]/g, '').trim(),
    subject: `Your Office Bazzar Verification Code: ${otp}`,
    html,
    text: `${plainGreeting}\n\nYour Office Bazzar verification code is: ${otp}\nValid for 10 minutes.`,
    isInternalNotification: true,
  });
}

/**
 * Issue a signed session token
 */
export function createSessionToken(user: SessionUser): string {
  const secret = getAuthSecret();
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    ...user,
    iat: now,
    exp: now + SESSION_EXPIRY_SECONDS,
  };
  const serialized = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = signPayload(serialized, secret);
  return `${serialized}.${signature}`;
}

/**
 * Verify and decode an active session token
 */
export function verifySessionToken(tokenString: string): { valid: boolean; user?: SessionUser } {
  if (!tokenString) return { valid: false };

  const parts = tokenString.split('.');
  if (parts.length !== 2) return { valid: false };

  const [serialized, signature] = parts;
  const secret = getAuthSecret();
  const expectedSig = signPayload(serialized, secret);

  if (
    signature.length !== expectedSig.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))
  ) {
    return { valid: false };
  }

  try {
    const payload = JSON.parse(Buffer.from(serialized, 'base64url').toString('utf8'));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && now > payload.exp) {
      return { valid: false };
    }
    return {
      valid: true,
      user: {
        id: payload.id,
        email: payload.email,
        name: payload.name,
        companyName: payload.companyName,
        role: payload.role || 'customer',
        zohoContactId: payload.zohoContactId || payload.id,
        zohoAccountId: payload.zohoAccountId,
      },
    };
  } catch {
    return { valid: false };
  }
}

/**
 * Attach the session cookie to an HTTP response
 */
export function setSessionCookie(response: NextResponse, user: SessionUser): void {
  const token = createSessionToken(user);
  const isProd = process.env.NODE_ENV === 'production';
  const isAdminRole = user.role === 'admin' || user.role === 'staff';

  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: token,
    httpOnly: true,
    secure: isProd,
    sameSite: isAdminRole ? 'strict' : 'lax',
    maxAge: SESSION_EXPIRY_SECONDS,
    path: '/',
  });

  response.cookies.set({
    name: OTP_TICKET_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict',
    maxAge: 0,
    path: '/',
  });
}

/**
 * Attach OTP ticket cookie to an HTTP response
 */
export function setOtpTicketCookie(response: NextResponse, ticket: string): void {
  const isProd = process.env.NODE_ENV === 'production';
  response.cookies.set({
    name: OTP_TICKET_COOKIE_NAME,
    value: ticket,
    httpOnly: true,
    secure: isProd,
    sameSite: 'strict',
    maxAge: OTP_EXPIRY_SECONDS,
    path: '/',
  });
}

/**
 * Clear session cookies from an HTTP response (Logout)
 */
export function clearSessionCookies(response: NextResponse): void {
  const isProd = process.env.NODE_ENV === 'production';
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
  response.cookies.set({
    name: OTP_TICKET_COOKIE_NAME,
    value: '',
    httpOnly: true,
    secure: isProd,
    sameSite: 'lax',
    maxAge: 0,
    path: '/',
  });
}

/**
 * Get active session user from an incoming Next.js request
 */
export function getSessionFromRequest(request: NextRequest): SessionUser | null {
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return null;
  const { valid, user } = verifySessionToken(token);
  return valid && user ? user : null;
}

/**
 * Verify administrative credentials against configured environment variables.
 * Uses constant-time comparison and generic non-enumerating errors.
 */
export function verifyAdminCredentials(
  email: string,
  password?: string
): { success: boolean; user?: SessionUser; error?: string } {
  const cleanEmail = email.trim().toLowerCase();
  const adminEmails = getAdminAllowedEmails();

  if (!adminEmails.includes(cleanEmail) || !password) {
    return { success: false, error: 'Invalid credentials. Please verify your email and password.' };
  }

  let expectedPassword = process.env.ADMIN_PASSWORD;
  if (cleanEmail === 'sales4@officebazzar.com' && process.env.ADMIN_PASSWORD_SALES4) {
    expectedPassword = process.env.ADMIN_PASSWORD_SALES4;
  } else if (cleanEmail === 'marketing@officebazzar.com' && process.env.ADMIN_PASSWORD_MARKETING) {
    expectedPassword = process.env.ADMIN_PASSWORD_MARKETING;
  }

  if (!expectedPassword) {
    return { success: false, error: 'Invalid credentials. Please verify your email and password.' };
  }

  const inputDigest = crypto.createHash('sha256').update(password).digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedPassword).digest();
  if (!crypto.timingSafeEqual(inputDigest, expectedDigest)) {
    return { success: false, error: 'Invalid credentials. Please verify your email and password.' };
  }

  const name = cleanEmail === 'sales4@officebazzar.com' ? 'Sales Operations' : 'Marketing Lead';
  const user: SessionUser = {
    id: `admin_${Buffer.from(cleanEmail).toString('hex').slice(0, 12)}`,
    email: cleanEmail,
    name,
    role: 'admin',
    companyName: 'Office Bazzar Admin',
  };

  return { success: true, user };
}
