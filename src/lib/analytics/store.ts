import { devLog, devWarn } from '@/lib/logger';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  QuoteLogRecord,
  PageViewRecord,
  AnalyticsKPIs,
  DateRangePreset,
  PageBreakdownItem,
  RecipientStats,
} from './types';
import { getNotificationRecipients } from '@/lib/notifications/service';

// Cloudinary, Upstash KV & Persistent Local Journal paths
const ANALYTICS_DB_PUBLIC_ID = 'office-bazzar-db/analytics.json';
const KV_KEY_ANALYTICS_QUOTES = 'office_bazzar:analytics:quotes';
const KV_KEY_ANALYTICS_VIEWS = 'office_bazzar:analytics:views';
const LOCAL_ANALYTICS_JOURNAL_PATH = path.join(process.cwd(), 'src', 'lib', 'data', 'analytics_store.json');

const PRODUCTION_HOSTS = new Set(['www.officebazzar.com', 'officebazzar.com']);

function extractHostname(value: string | null | undefined): string {
  if (!value) return '';
  const trimmed = value.split(',')[0].trim();
  if (!trimmed) return '';
  try {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return new URL(trimmed).hostname.toLowerCase();
    }
  } catch {
    // Fallback to raw host parsing below
  }
  return trimmed.split('/')[0].split(':')[0].trim().toLowerCase();
}

/**
 * Reliable production-domain detector that works behind MilesWeb / Nginx / LiteSpeed
 * reverse proxies (where Host may be 127.0.0.1:3000 while Origin/Referer or
 * X-Forwarded-Host carries www.officebazzar.com / officebazzar.com).
 * Strictly rejects genuine localhost/dev/preview/staging traffic.
 */
export function isProductionAnalyticsRequest(headers: Headers): boolean {
  const candidates = [
    headers.get('x-forwarded-host'),
    headers.get('x-original-host'),
    headers.get('host'),
    headers.get('origin'),
    headers.get('referer'),
  ].map(extractHostname).filter(Boolean);

  if (candidates.some((h) => PRODUCTION_HOSTS.has(h))) {
    return true;
  }

  // Reject explicit dev/preview/staging hosts
  const explicitNonProd = candidates.some(
    (h) =>
      h === 'localhost' ||
      h === '127.0.0.1' ||
      h === '0.0.0.0' ||
      h.endsWith('.local') ||
      h.endsWith('.vercel.app') ||
      h.endsWith('.onrender.com')
  );
  if (explicitNonProd) {
    return false;
  }

  return false;
}

interface DurableAnalyticsPayload {
  version: number;
  updatedAt: string;
  quotes: QuoteLogRecord[];
  pageViews: PageViewRecord[];
}

let memoryQuotes: QuoteLogRecord[] = [];
let memoryPageViews: PageViewRecord[] = [];
let localJournalLoaded = false;
let lastCloudFetchTime = 0;
let lastCloudViewSyncTime = 0;
const CACHE_TTL_MS = 60 * 1000; // 60s TTL to reduce repeated Cloudinary analytics fetches
const CLOUD_VIEW_SYNC_INTERVAL_MS = 15 * 1000; // Debounce Cloudinary pageview snapshots

function loadLocalAnalyticsJournal(): void {
  if (localJournalLoaded) return;
  localJournalLoaded = true;
  try {
    if (!fs.existsSync(LOCAL_ANALYTICS_JOURNAL_PATH)) return;
    const raw = fs.readFileSync(LOCAL_ANALYTICS_JOURNAL_PATH, 'utf-8');
    if (!raw.trim()) return;
    const parsed = JSON.parse(raw) as Partial<DurableAnalyticsPayload>;
    if (Array.isArray(parsed.quotes) && parsed.quotes.length > 0) {
      memoryQuotes = mergeQuoteLists(memoryQuotes, parsed.quotes);
    }
    if (Array.isArray(parsed.pageViews) && parsed.pageViews.length > 0) {
      memoryPageViews = mergePageViewLists(memoryPageViews, parsed.pageViews);
    }
  } catch (err) {
    devWarn('[AnalyticsStore] Local journal read notice:', err instanceof Error ? err.message : err);
  }
}

function saveLocalAnalyticsJournal(): void {
  try {
    const dir = path.dirname(LOCAL_ANALYTICS_JOURNAL_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const payload: DurableAnalyticsPayload = {
      version: Date.now(),
      updatedAt: new Date().toISOString(),
      quotes: memoryQuotes.slice(0, 500),
      pageViews: memoryPageViews.slice(0, 5000),
    };
    const tmpPath = `${LOCAL_ANALYTICS_JOURNAL_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
    try {
      fs.renameSync(tmpPath, LOCAL_ANALYTICS_JOURNAL_PATH);
    } catch {
      fs.writeFileSync(LOCAL_ANALYTICS_JOURNAL_PATH, JSON.stringify(payload), 'utf-8');
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
    }
  } catch (err) {
    devWarn('[AnalyticsStore] Local journal write notice:', err instanceof Error ? err.message : err);
  }
}

function mergeQuoteLists(primary: QuoteLogRecord[], secondary: QuoteLogRecord[]): QuoteLogRecord[] {
  const byId = new Map<string, QuoteLogRecord>();
  // Put secondary first, then primary overrides with freshest fields
  for (const q of secondary) {
    if (!q) continue;
    const key = (q.quotation_number || q.id || '').trim();
    if (!key) continue;
    byId.set(key, q);
  }
  for (const q of primary) {
    if (!q) continue;
    const key = (q.quotation_number || q.id || '').trim();
    if (!key) continue;
    byId.set(key, q);
  }
  return Array.from(byId.values())
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 500);
}

function mergePageViewLists(primary: PageViewRecord[], secondary: PageViewRecord[]): PageViewRecord[] {
  const seen = new Map<string, PageViewRecord>();
  const add = (v: PageViewRecord) => {
    if (!v || !v.visited_at) return;
    const key = v.id || `${v.visitor_hash}:${v.page_path}:${v.visited_at}`;
    if (!seen.has(key)) {
      seen.set(key, v);
    }
  };
  for (const v of primary) add(v);
  for (const v of secondary) add(v);
  return Array.from(seen.values())
    .sort((a, b) => new Date(b.visited_at).getTime() - new Date(a.visited_at).getTime())
    .slice(0, 5000);
}

function safeJsonParse<T>(raw: unknown): T | null {
  if (typeof raw !== 'string') return (raw as T) ?? null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function formatToIST(date: Date): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date) + ' IST';
  } catch {
    return date.toISOString();
  }
}

// ----------------------------------------------------------------------------
// Supabase REST Client (Direct fetch — zero extra npm dependencies)
// ----------------------------------------------------------------------------

function getSupabaseConfig(): { url: string; key: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const key = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

async function querySupabase<T>(endpoint: string, options: RequestInit = {}): Promise<T | null> {
  const cfg = getSupabaseConfig();
  if (!cfg) return null;

  try {
    const headers: Record<string, string> = {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (options.method === 'POST') {
      headers['Prefer'] = 'return=representation';
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(`${cfg.url}/rest/v1/${endpoint}`, {
      ...options,
      headers,
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    if (res.ok) {
      return (await res.json()) as T;
    }
  } catch (err) {
    devWarn('[AnalyticsStore] Supabase query notice:', err instanceof Error ? err.message : err);
  }
  return null;
}

// ----------------------------------------------------------------------------
// Upstash KV REST Helper
// ----------------------------------------------------------------------------

function getKVConfig(): { url: string; token: string } | null {
  const url =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.STORAGE_KV_REST_API_URL ||
    process.env.REDIS_REST_URL;

  const token =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.STORAGE_KV_REST_API_TOKEN ||
    process.env.REDIS_REST_TOKEN;

  if (!url || !token) return null;
  let cleanedUrl = url.trim();
  const mdMatch = cleanedUrl.match(/^\[[^\]]*\]\(([^)]+)\)$/);
  if (mdMatch?.[1]) cleanedUrl = mdMatch[1].trim();
  cleanedUrl = cleanedUrl.replace(/^["'\[\s]+|["'\]\s]+$/g, '').replace(/\/+$/, '');
  const cleanedToken = token.trim().replace(/^["'\[\s]+|["'\]\s]+$/g, '');
  if (!cleanedUrl || !cleanedToken) return null;
  try {
    const parsed = new URL(
      cleanedUrl.startsWith('http://') || cleanedUrl.startsWith('https://') ? cleanedUrl : `https://${cleanedUrl}`
    );
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return {
      url: `${parsed.protocol}//${parsed.host}`,
      token: cleanedToken,
    };
  } catch {
    return null;
  }
}

async function callKV(command: any[]): Promise<any> {
  const cfg = getKVConfig();
  if (!cfg) return null;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(cfg.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));
    if (res.ok) {
      const data = await res.json();
      return data?.result;
    }
  } catch {}
  return null;
}

// ----------------------------------------------------------------------------
// Cloudinary Fallback & Dual-Persistence Layer
// ----------------------------------------------------------------------------

function getCloudinaryCredentials() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

async function fetchAnalyticsFromCloudinary(): Promise<DurableAnalyticsPayload | null> {
  const creds = getCloudinaryCredentials();
  if (!creds) return null;

  try {
    const auth = Buffer.from(`${creds.apiKey}:${creds.apiSecret}`).toString('base64');
    const adminUrl = `https://api.cloudinary.com/v1_1/${creds.cloudName}/resources/raw/upload/${encodeURIComponent(
      ANALYTICS_DB_PUBLIC_ID
    )}`;

    const adminRes = await fetch(adminUrl, {
      method: 'GET',
      headers: { Authorization: `Basic ${auth}` },
      cache: 'no-store',
    });

    if (!adminRes.ok) return null;
    const meta = await adminRes.json();
    if (!meta?.secure_url) return null;

    const contentRes = await fetch(meta.secure_url, { cache: 'no-store' });
    if (!contentRes.ok) return null;

    return (await contentRes.json()) as DurableAnalyticsPayload;
  } catch {
    return null;
  }
}

async function saveAnalyticsToCloudinary(payload: DurableAnalyticsPayload): Promise<void> {
  const creds = getCloudinaryCredentials();
  if (!creds) return;

  try {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const jsonString = JSON.stringify(payload);
    const base64Data = `data:application/json;base64,${Buffer.from(jsonString).toString('base64')}`;

    const paramsToSign = `invalidate=true&overwrite=true&public_id=${ANALYTICS_DB_PUBLIC_ID}&timestamp=${timestamp}${creds.apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    const formData = new URLSearchParams();
    formData.append('file', base64Data);
    formData.append('api_key', creds.apiKey);
    formData.append('timestamp', timestamp);
    formData.append('public_id', ANALYTICS_DB_PUBLIC_ID);
    formData.append('overwrite', 'true');
    formData.append('invalidate', 'true');
    formData.append('signature', signature);

    await fetch(`https://api.cloudinary.com/v1_1/${creds.cloudName}/raw/upload`, {
      method: 'POST',
      body: formData,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });
  } catch (err) {
    devWarn('[AnalyticsStore] Cloudinary save notice:', err instanceof Error ? err.message : err);
  }
}

// ----------------------------------------------------------------------------
// RECORDING METHODS (Fault-tolerant, Non-blocking)
// ----------------------------------------------------------------------------

function decodeAnalyticsEntities(input: string): string {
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

function truncateAnalyticsWordBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace >= Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut).trim();
}

function sanitizeQuoteText(value: unknown, maxLen = 160): string {
  if (value === null || value === undefined) return '';
  const cleaned = decodeAnalyticsEntities(String(value))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateAnalyticsWordBoundary(cleaned, maxLen);
}

function sanitizeQuoteCompanyName(value: unknown): string {
  const fallback = 'Direct Procurement / Enterprise Client';
  const cleaned = sanitizeQuoteText(value, 240);
  if (!cleaned || cleaned.length < 2) return fallback;
  const looksLikeNonCompany =
    cleaned.length > 80 ||
    cleaned.split(/\s+/).length > 10 ||
    /\b(search\s+console|confirmation\s+required|verify\s+your|unsubscribe|view\s+in\s+browser|do\s+not\s+reply|we\s+have\s+received|thank\s+you\s+for|click\s+here|google\s+search|has\s+been|is\s+required|subject\s*:)\b/i.test(
      cleaned
    );
  return looksLikeNonCompany ? fallback : truncateAnalyticsWordBoundary(cleaned, 80) || fallback;
}

function sanitizeQuoteLogRecord(quote: QuoteLogRecord): QuoteLogRecord {
  const cleanCompany = sanitizeQuoteCompanyName(quote.company_name);
  const cleanCustomer = sanitizeQuoteText(quote.customer_name, 120);
  const cleanEmail = sanitizeQuoteText(quote.email, 160);
  const cleanPhone = sanitizeQuoteText(quote.phone, 32);
  const cleanDelivery = sanitizeQuoteText(quote.delivery_location, 240);
  const cleanMessage = sanitizeQuoteText(quote.message, 1000);
  const cleanProducts = Array.isArray(quote.products)
    ? quote.products.map((p) => ({
        ...p,
        name: sanitizeQuoteText(p?.name, 160) || 'Requested Item',
        sku: sanitizeQuoteText(p?.sku, 64),
      }))
    : [];

  const resolvedMktStatus = quote.marketing_status || quote.recipient_2_status || quote.recipient_1_status;
  const resolvedCustStatus = quote.customer_email_status;

  return {
    ...quote,
    customer_name: cleanCustomer || 'Customer',
    company_name: cleanCompany,
    email: cleanEmail,
    phone: cleanPhone,
    delivery_location: cleanDelivery || undefined,
    message: cleanMessage || undefined,
    products: cleanProducts,
    marketing_error: resolvedMktStatus === 'sent' ? undefined : quote.marketing_error,
    recipient_1_error: resolvedMktStatus === 'sent' ? undefined : quote.recipient_1_error,
    recipient_2_error: resolvedMktStatus === 'sent' ? undefined : quote.recipient_2_error,
    customer_email_error: resolvedCustStatus === 'sent' ? undefined : quote.customer_email_error,
  };
}

export async function recordQuoteSubmission(quote: QuoteLogRecord): Promise<void> {
  try {
    loadLocalAnalyticsJournal();
    const sanitizedQuote = sanitizeQuoteLogRecord(quote);

    // 1. Update memory + local persistent journal immediately (survives restarts & mPanel deploys)
    const quoteKey = (sanitizedQuote.quotation_number || sanitizedQuote.id || '').trim();
    memoryQuotes = [
      sanitizedQuote,
      ...memoryQuotes.filter((q) => (q.quotation_number || q.id || '').trim() !== quoteKey),
    ].slice(0, 500);
    saveLocalAnalyticsJournal();

    // 2. Attempt Supabase insert/upsert (non-blocking)
    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      await querySupabase('quote_logs', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify(sanitizedQuote),
      }).catch(() => {});
    }

    // 3. Dual-persist to Upstash KV list (capped at 500 recent items)
    await callKV(['LPUSH', KV_KEY_ANALYTICS_QUOTES, JSON.stringify(sanitizedQuote)]).catch(() => {});
    await callKV(['LTRIM', KV_KEY_ANALYTICS_QUOTES, 0, 499]).catch(() => {});

    // 4. Snapshot to Cloudinary in background
    const payload: DurableAnalyticsPayload = {
      version: Date.now(),
      updatedAt: new Date().toISOString(),
      quotes: memoryQuotes,
      pageViews: memoryPageViews,
    };
    saveAnalyticsToCloudinary(payload).catch(() => {});
  } catch (err) {
    devWarn('[AnalyticsStore] Non-blocking quote log notice:', err instanceof Error ? err.message : err);
  }
}

export async function recordPageView(view: PageViewRecord): Promise<void> {
  try {
    loadLocalAnalyticsJournal();

    const recordWithId: PageViewRecord = {
      ...view,
      id: view.id || `${view.visitor_hash}:${view.page_path}:${view.visited_at}`,
    };

    // 1. Update memory + local persistent journal immediately (< 1ms, survives restarts & deploys)
    memoryPageViews = [recordWithId, ...memoryPageViews].slice(0, 5000);
    saveLocalAnalyticsJournal();

    // 2. Attempt Supabase insert
    const supabaseConfig = getSupabaseConfig();
    if (supabaseConfig) {
      await querySupabase('page_view_logs', {
        method: 'POST',
        body: JSON.stringify(recordWithId),
      }).catch(() => {});
    }

    // 3. Dual-persist to Upstash KV list (probabilistic LTRIM to cut KV round-trips in half)
    await callKV(['LPUSH', KV_KEY_ANALYTICS_VIEWS, JSON.stringify(recordWithId)]).catch(() => {});
    if (Math.random() < 0.05) {
      await callKV(['LTRIM', KV_KEY_ANALYTICS_VIEWS, 0, 1999]).catch(() => {});
    }

    // 4. Debounced Cloudinary snapshot so cross-instance/cloud backup stays fresh
    const now = Date.now();
    if (now - lastCloudViewSyncTime > CLOUD_VIEW_SYNC_INTERVAL_MS) {
      lastCloudViewSyncTime = now;
      const payload: DurableAnalyticsPayload = {
        version: now,
        updatedAt: new Date().toISOString(),
        quotes: memoryQuotes,
        pageViews: memoryPageViews,
      };
      saveAnalyticsToCloudinary(payload).catch(() => {});
    }
  } catch (err) {
    devWarn('[AnalyticsStore] Non-blocking page view log notice:', err instanceof Error ? err.message : err);
  }
}

// ----------------------------------------------------------------------------
// DATA RETRIEVAL & KPI AGGREGATION
// ----------------------------------------------------------------------------

function getStartDateForRange(range: DateRangePreset): Date | null {
  const now = new Date();
  switch (range) {
    case 'today': {
      const today = new Date(now);
      today.setHours(0, 0, 0, 0);
      return today;
    }
    case '7d': {
      const d = new Date(now);
      d.setDate(d.getDate() - 7);
      return d;
    }
    case '30d': {
      const d = new Date(now);
      d.setDate(d.getDate() - 30);
      return d;
    }
    case 'all':
    default:
      return null;
  }
}

export async function getAnalyticsData(range: DateRangePreset = 'all'): Promise<AnalyticsKPIs> {
  loadLocalAnalyticsJournal();

  const { marketingEmail } = getNotificationRecipients();
  const startDate = getStartDateForRange(range);

  // Start with authoritative local journal + in-memory records so visits/quotes never drop to 0
  let quotes: QuoteLogRecord[] = [...memoryQuotes];
  let views: PageViewRecord[] = [...memoryPageViews];

  // 1. Merge from Supabase if configured
  const supabaseConfig = getSupabaseConfig();
  if (supabaseConfig) {
    const quoteFilter = startDate ? `created_at=gte.${startDate.toISOString()}&order=created_at.desc` : 'order=created_at.desc';
    const viewFilter = startDate ? `visited_at=gte.${startDate.toISOString()}&order=visited_at.desc` : 'order=visited_at.desc';

    const [sbQuotes, sbViews] = await Promise.all([
      querySupabase<QuoteLogRecord[]>(`quote_logs?${quoteFilter}`),
      querySupabase<PageViewRecord[]>(`page_view_logs?${viewFilter}`),
    ]);

    if (Array.isArray(sbQuotes) && sbQuotes.length > 0) {
      quotes = mergeQuoteLists(quotes, sbQuotes);
    }
    if (Array.isArray(sbViews) && sbViews.length > 0) {
      views = mergePageViewLists(views, sbViews);
    }
  }

  // 2. Merge from Upstash KV if configured
  const [kvQuoteStrings, kvViewStrings] = await Promise.all([
    callKV(['LRANGE', KV_KEY_ANALYTICS_QUOTES, 0, 499]),
    callKV(['LRANGE', KV_KEY_ANALYTICS_VIEWS, 0, 1999]),
  ]);

  if (Array.isArray(kvQuoteStrings) && kvQuoteStrings.length > 0) {
    const parsedKvQuotes = kvQuoteStrings.map((str: any) => safeJsonParse<QuoteLogRecord>(str)).filter(Boolean) as QuoteLogRecord[];
    quotes = mergeQuoteLists(quotes, parsedKvQuotes);
  }

  if (Array.isArray(kvViewStrings) && kvViewStrings.length > 0) {
    const parsedKvViews = kvViewStrings.map((str: any) => safeJsonParse<PageViewRecord>(str)).filter(Boolean) as PageViewRecord[];
    views = mergePageViewLists(views, parsedKvViews);
  }

  // 3. Merge from Cloudinary snapshot periodically (TTL-gated)
  if (Date.now() - lastCloudFetchTime > CACHE_TTL_MS) {
    lastCloudFetchTime = Date.now();
    const cloud = await fetchAnalyticsFromCloudinary();
    if (cloud) {
      if (Array.isArray(cloud.quotes) && cloud.quotes.length > 0) {
        quotes = mergeQuoteLists(quotes, cloud.quotes);
      }
      if (Array.isArray(cloud.pageViews) && cloud.pageViews.length > 0) {
        views = mergePageViewLists(views, cloud.pageViews);
      }
    }
  }

  // Keep local memory & journal synchronized with any newly discovered cloud records
  if (quotes.length > memoryQuotes.length || views.length > memoryPageViews.length) {
    memoryQuotes = mergeQuoteLists(memoryQuotes, quotes);
    memoryPageViews = mergePageViewLists(memoryPageViews, views);
    saveLocalAnalyticsJournal();
  }

  // Do NOT fabricate assumed 'sent' email statuses from raw DB quotes; only report real recorded analytics logs.

  // Apply date range filter to local results if not already filtered by Supabase
  if (startDate) {
    const startMs = startDate.getTime();
    quotes = quotes.filter((q) => new Date(q.created_at).getTime() >= startMs);
    views = views.filter((v) => new Date(v.visited_at).getTime() >= startMs);
  }

  // Sanitize all quote rows on read so legacy malformed markup rows render cleanly as plain text
  quotes = quotes.map(sanitizeQuoteLogRecord);

  // Sort newest first
  quotes.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  views.sort((a, b) => new Date(b.visited_at).getTime() - new Date(a.visited_at).getTime());

  // Aggregate Unique Visitors
  const uniqueVisitorSet = new Set<string>();
  const pagePathCountMap = new Map<string, { views: number; uniqueVisitors: Set<string> }>();

  for (const v of views) {
    if (v.visitor_hash) {
      uniqueVisitorSet.add(v.visitor_hash);
    }
    const path = v.page_path || '/';
    let entry = pagePathCountMap.get(path);
    if (!entry) {
      entry = { views: 0, uniqueVisitors: new Set() };
      pagePathCountMap.set(path, entry);
    }
    entry.views += 1;
    if (v.visitor_hash) {
      entry.uniqueVisitors.add(v.visitor_hash);
    }
  }

  const totalPageViews = views.length;
  const uniqueVisitors = uniqueVisitorSet.size;
  const totalQuoteRequests = quotes.length;

  // Aggregate Marketing Email Delivery (exclusively marketing@officebazzar.com)
  let mktSent = 0;
  let mktFailed = 0;
  let mktSkipped = 0;

  for (const q of quotes) {
    const status = q.marketing_status || q.recipient_2_status || q.recipient_1_status;
    if (status === 'sent') mktSent++;
    else if (status === 'failed') mktFailed++;
    else mktSkipped++;
  }

  const mktTotal = mktSent + mktFailed;
  const marketingRecipient: RecipientStats = {
    email: marketingEmail,
    role: 'Marketing Lead Desk',
    sentCount: mktSent,
    failedCount: mktFailed,
    skippedCount: mktSkipped,
    totalDispatched: mktTotal,
    successRate: mktTotal > 0 ? Math.round((mktSent / mktTotal) * 100) : (mktSent > 0 ? 100 : 0),
  };

  // Page breakdown list sorted descending
  const pageBreakdown: PageBreakdownItem[] = Array.from(pagePathCountMap.entries())
    .map(([path, data]) => ({
      path,
      views: data.views,
      uniqueVisitors: data.uniqueVisitors.size,
      percentage: totalPageViews > 0 ? Math.round((data.views / totalPageViews) * 100) : 0,
    }))
    .sort((a, b) => b.views - a.views);

  // Real unique visitors in the last 24 hours (zero fabricated fallback)
  const last24hCutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recentVisitorSet = new Set<string>();
  for (const v of views) {
    if (v.visitor_hash && new Date(v.visited_at).getTime() >= last24hCutoff) {
      recentVisitorSet.add(v.visitor_hash);
    }
  }

  return {
    totalPageViews,
    uniqueVisitors,
    totalQuoteRequests,
    marketingRecipient,
    recipient1: marketingRecipient,
    recipient2: marketingRecipient,
    dateRange: range,
    quotes,
    pageBreakdown,
    recentVisitorsCount: recentVisitorSet.size,
  };
}
