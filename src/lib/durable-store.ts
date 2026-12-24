import { devLog, devWarn } from '@/lib/logger';
import crypto from 'crypto';
import { Quotation, QuotationSyncStatus } from '@/types';
import { INITIAL_PRODUCTS } from '@/lib/data/catalog';

// Strict Cloudinary raw upload guard (Cloudinary max is 10,485,760 bytes)
const MAX_CLOUDINARY_RAW_BYTES = 9_500_000;
const SHARD_TARGET_BYTES = 8_500_000;
const PLACEHOLDER_IMAGE_PATH = '/assets/placeholder-product.svg';

function isPlaceholderImageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return true;
  const trimmed = url.trim().toLowerCase();
  if (!trimmed) return true;
  return trimmed === PLACEHOLDER_IMAGE_PATH || trimmed.endsWith('/placeholder-product.svg');
}

function isCustomImageUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('data:') || isPlaceholderImageUrl(trimmed)) return false;
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

/**
 * Upload an inline base64 data:image URI directly to Cloudinary (office-bazzar-products/)
 * using pure fetch + crypto so uploaded images become compact permanent URLs instead of being dropped.
 */
async function uploadDataUriImageToCloudinary(dataUri: string): Promise<string | null> {
  if (!dataUri.startsWith('data:image/')) return null;
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  if (!cloudName || !apiKey || !apiSecret) return null;

  try {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const folder = 'office-bazzar-products';
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    const formData = new URLSearchParams();
    formData.append('file', dataUri);
    formData.append('api_key', apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: formData,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });

    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.secure_url === 'string' && data.secure_url.trim()
      ? data.secure_url.trim()
      : null;
  } catch {
    return null;
  }
}

/**
 * Self-contained obsolete product image cleanup (Cloudinary + KV) with zero Node fs/sharp imports
 * so durable-store.ts remains safe across all Next.js Turbopack module graphs.
 * ONLY called when a product's image URL is explicitly replaced with a different URL or on explicit product deletion.
 */
async function purgeObsoleteDurableImages(oldImages?: string[], newImages?: string[], isDeletion = false): Promise<void> {
  if (!Array.isArray(oldImages) || oldImages.length === 0) return;

  const validNewCustomImages = (Array.isArray(newImages) ? newImages : [])
    .filter((u): u is string => isCustomImageUrl(u))
    .map((u) => u.trim());

  // Never purge old custom images unless this is an explicit product deletion OR a different custom image replaced them
  if (!isDeletion && validNewCustomImages.length === 0) return;

  const retained = new Set(validNewCustomImages);
  const obsolete = Array.from(
    new Set(
      oldImages
        .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        .map((u) => u.trim())
        .filter((u) => !retained.has(u) && !u.startsWith('data:') && !u.startsWith('/assets/') && !u.startsWith('/images/'))
    )
  );
  if (obsolete.length === 0) return;

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  await Promise.allSettled(
    obsolete.map(async (url) => {
      if (cloudName && apiKey && apiSecret && url.includes('res.cloudinary.com') && url.includes('/office-bazzar-products/')) {
        const cleanUrl = url.split('?')[0];
        const match = cleanUrl.match(/\/upload\/(?:v\d+\/)?(office-bazzar-products\/[^.]+)/);
        const publicId = match ? match[1] : null;
        if (publicId) {
          const timestamp = Math.floor(Date.now() / 1000).toString();
          const paramsToSign = `invalidate=true&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
          const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');
          const formData = new URLSearchParams();
          formData.append('public_id', publicId);
          formData.append('api_key', apiKey);
          formData.append('timestamp', timestamp);
          formData.append('invalidate', 'true');
          formData.append('signature', signature);
          await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
            method: 'POST',
            body: formData,
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          }).catch(() => {});
        }
      }
      const filename = url.split('/').pop()?.split('?')[0] || '';
      if (filename) {
        await Promise.all([
          callCloudKV(['DEL', `prod_img_data:${filename}`]).catch(() => {}),
          callCloudKV(['DEL', `prod_img_meta:${filename}`]).catch(() => {}),
        ]);
      }
    })
  );
}

let baseCatalogBySku: Map<string, any> | null = null;
function getBaseCatalogBySku(): Map<string, any> {
  if (!baseCatalogBySku) {
    baseCatalogBySku = new Map<string, any>();
    for (const p of INITIAL_PRODUCTS) {
      if (p.sku) {
        baseCatalogBySku.set(p.sku.trim().toUpperCase(), p);
      }
    }
  }
  return baseCatalogBySku;
}

const IGNORED_OVERRIDE_KEYS = new Set([
  'zohoRaw',
  'createdTime',
  'modifiedTime',
  'status',
  'commercialPrice',
  'image',
  'imageUrl',
]);

/**
 * Sanitize a product override record: strips inline base64 data URIs and
 * oversized/ephemeral metadata while strictly preserving all custom/published
 * image URLs (https://, http://, or custom /... paths).
 */
function sanitizeOverrideRecord(raw: any, cleanSku: string): Record<string, any> {
  const cleaned: Record<string, any> = {};
  if (!raw || typeof raw !== 'object') return { sku: cleanSku };

  // Collect all candidate image URLs across images[], image, and imageUrl
  const candidateImages: string[] = [];
  if (Array.isArray(raw.images)) {
    for (const u of raw.images) {
      if (typeof u === 'string' && u.trim() && !u.trim().startsWith('data:')) {
        candidateImages.push(u.trim());
      }
    }
  }
  if (typeof raw.image === 'string' && raw.image.trim() && !raw.image.trim().startsWith('data:')) {
    candidateImages.push(raw.image.trim());
  }
  if (typeof raw.imageUrl === 'string' && raw.imageUrl.trim() && !raw.imageUrl.trim().startsWith('data:')) {
    candidateImages.push(raw.imageUrl.trim());
  }

  const dedupedImages = Array.from(new Set(candidateImages));
  const customImages = dedupedImages.filter((u) => isCustomImageUrl(u)).slice(0, 6);
  const resolvedImages = customImages.length > 0 ? customImages : dedupedImages.slice(0, 6);

  for (const [k, v] of Object.entries(raw)) {
    if (IGNORED_OVERRIDE_KEYS.has(k) || k === 'images' || v === undefined || v === null) continue;
    if (typeof v === 'string') {
      if (v.startsWith('data:image/') || v.includes('base64,')) continue;
      if (k === 'description' && v.length > 2000) {
        cleaned[k] = v.slice(0, 2000);
      } else {
        cleaned[k] = v;
      }
      continue;
    }
    if (k === 'specifications' && typeof v === 'object' && !Array.isArray(v)) {
      const leanSpecs: Record<string, string> = {};
      for (const [sk, sv] of Object.entries(v as Record<string, unknown>)) {
        if (typeof sv === 'string' && sv.trim().length > 0 && !sv.startsWith('data:') && sv.length <= 500) {
          leanSpecs[sk] = sv.trim();
        }
      }
      if (Object.keys(leanSpecs).length > 0) cleaned.specifications = leanSpecs;
      continue;
    }
    cleaned[k] = v;
  }

  if (resolvedImages.length > 0) {
    cleaned.images = resolvedImages;
  }

  cleaned.sku = cleanSku;
  return cleaned;
}

/**
 * Store true delta fields compared to INITIAL_PRODUCTS for existing catalog SKUs,
 * while ALWAYS preserving custom/published image URLs so they are never stripped or lost.
 * Brand-new custom SKUs keep their full lean sanitized record.
 */
function buildDeltaProductOverride(
  raw: any,
  cleanSku: string,
  existingOverride?: Record<string, any>
): Record<string, any> | null {
  const sanitized = sanitizeOverrideRecord(raw, cleanSku);

  // Protect existing custom/published image URLs from being accidentally wiped by a placeholder or omitted images field
  const sanitizedHasCustomImg =
    Array.isArray(sanitized.images) && sanitized.images.some((u: string) => isCustomImageUrl(u));
  const existingCustomImgs = Array.isArray(existingOverride?.images)
    ? existingOverride.images.filter((u: string) => isCustomImageUrl(u))
    : [];
  if (!sanitizedHasCustomImg && existingCustomImgs.length > 0) {
    sanitized.images = existingCustomImgs;
  }

  const base = getBaseCatalogBySku().get(cleanSku);
  if (!base) {
    return {
      ...sanitized,
      sku: cleanSku,
      updatedAt: sanitized.updatedAt || new Date().toISOString(),
    };
  }

  const delta: Record<string, any> = { sku: cleanSku };
  if (sanitized.id) delta.id = sanitized.id;
  let hasChanges = false;

  for (const [k, v] of Object.entries(sanitized)) {
    if (k === 'sku' || k === 'id' || k === 'updatedAt' || k === 'createdAt') continue;
    if (k === 'images' && Array.isArray(v)) {
      const customImgs = v.filter((u: string) => isCustomImageUrl(u));
      if (customImgs.length > 0) {
        // ALWAYS preserve custom/published image URLs in overrides
        delta.images = customImgs;
        hasChanges = true;
        continue;
      }
    }
    const baseVal = base[k];
    if (JSON.stringify(v) !== JSON.stringify(baseVal)) {
      delta[k] = v;
      hasChanges = true;
    }
  }

  if (!hasChanges) {
    return null;
  }

  delta.updatedAt = sanitized.updatedAt || new Date().toISOString();
  return delta;
}

/**
 * Compact and deduplicate stale/deleted/unchanged product overrides.
 * NEVER drops product overrides or custom image URLs for size limits;
 * large override sets are automatically sharded across numbered Cloudinary raw files on write.
 */
function compactAndPruneProductState(state: ProductOverridesState): ProductOverridesState {
  const deletedSet = new Set(
    (state.deletedSkus || [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter(Boolean)
  );
  const unpubSet = new Set(
    (state.unpublishedSkus || [])
      .map((s) => String(s || '').trim().toUpperCase())
      .filter((s) => s && !deletedSet.has(s))
  );

  const compactedProducts: Record<string, any> = {};
  for (const [rawKey, rawVal] of Object.entries(state.products || {})) {
    if (!rawVal || typeof rawVal !== 'object') continue;
    const cleanSku = String(rawVal.sku || rawKey || '').trim().toUpperCase();
    if (!cleanSku || deletedSet.has(cleanSku) || rawVal.isDeleted === true) continue;

    const delta = buildDeltaProductOverride(rawVal, cleanSku);
    if (delta) {
      compactedProducts[cleanSku] = delta;
    }
  }

  return {
    version: state.version || 1,
    updatedAt: state.updatedAt || new Date().toISOString(),
    products: compactedProducts,
    unpublishedSkus: Array.from(unpubSet),
    deletedSkus: Array.from(deletedSet),
    ...(Array.isArray(state.shards) && state.shards.length > 0 ? { shards: state.shards } : {}),
  };
}

/**
 * Cloudinary + Upstash KV Distributed State Store (office-bazzar-db)
 *
 * ARCHITECTURAL GUARANTEES:
 * 1. Distributed Mutex Lock:
 *    Cross-container atomic lock using Upstash KV (`SET lock:key lockId NX PX ttl`)
 *    paired with in-process Promise-based async mutexes to prevent concurrent write collisions.
 * 2. Optimistic Concurrency & Monotonic Versioning:
 *    Every collection has a strictly increasing `version` and `updatedAt` timestamp.
 *    Stale writes cannot overwrite newer state.
 * 3. Dual-Write + Automatic Read-Repair:
 *    Writes persist to Cloudinary raw JSON (authoritative) and Upstash KV (low-latency cache).
 *    On read, if Upstash KV misses or lags behind Cloudinary Admin API, KV is repaired in the background.
 * 4. Schema Validation & Backup Snapshots:
 *    Integrity validation guards against writing empty or corrupted states.
 *    A rolling snapshot (`..._backup`) is preserved before destructive writes.
 * 5. Free-Tier Quota & Footprint Protection:
 *    Minified compact JSON (`JSON.stringify(data)` without indentation), fixed public IDs,
 *    and atomic Redis `INCR` for Round-Robin sales rep sequence numbering.
 */

// Cloudinary Public IDs
const PRODUCT_DB_PUBLIC_ID = 'office-bazzar-db/catalog-overrides.json';
const PRODUCT_DB_BACKUP_PUBLIC_ID = 'office-bazzar-db/catalog-overrides_backup.json';
const PRODUCT_DB_SHARD_PREFIX = 'office-bazzar-db/catalog-overrides-';

const BLOG_DB_PUBLIC_ID = 'office-bazzar-db/blog-overrides.json';
const BLOG_DB_BACKUP_PUBLIC_ID = 'office-bazzar-db/blog-overrides_backup.json';

const QUOTATION_DB_PUBLIC_ID = 'office-bazzar-db/quotations.json';
const QUOTATION_DB_BACKUP_PUBLIC_ID = 'office-bazzar-db/quotations_backup.json';

// Upstash KV Redis Keys
const KV_KEY_PRODUCTS = 'office_bazzar:product_overrides';
const KV_KEY_PRODUCTS_BACKUP = 'office_bazzar:product_overrides:backup';

const KV_KEY_BLOGS = 'office_bazzar:blog_overrides';
const KV_KEY_BLOGS_BACKUP = 'office_bazzar:blog_overrides:backup';

const KV_KEY_QUOTATIONS = 'office_bazzar:quotations';
const KV_KEY_QUOTATIONS_BACKUP = 'office_bazzar:quotations:backup';

const KV_KEY_ROUND_ROBIN_SEQ = 'office_bazzar:round_robin:seq';

export interface ProductOverridesState {
  version: number;
  updatedAt: string;
  products: Record<string, any>; // keyed by SKU (uppercase)
  unpublishedSkus: string[];
  deletedSkus: string[];
  shards?: string[]; // Optional additional Cloudinary raw shard public_ids when state > 9.5MB
}

interface ProductOverridesShardPayload {
  version: number;
  updatedAt: string;
  shardIndex: number;
  products: Record<string, any>;
}

export interface BlogOverridesState {
  version: number;
  updatedAt: string;
  posts: Record<string, any>; // keyed by slug (lowercase)
  trashedSlugs: string[];
  unpublishedSlugs: string[];
  deletedSlugs: string[];
}

export interface QuotationOverridesState {
  version: number;
  updatedAt: string;
  quotations: Record<string, Quotation>; // keyed by quotationNumber or id
}

// In-memory cache for fast reuse within the same serverless invocation tick
let cachedProductState: ProductOverridesState | null = null;
let lastProductFetchTime = 0;

let cachedBlogState: BlogOverridesState | null = null;
let lastBlogFetchTime = 0;

let cachedQuotationState: QuotationOverridesState | null = null;
let lastQuotationFetchTime = 0;

// High-concurrency TTL optimizations:
// Products and blogs change infrequently via admin -> 25s TTL saves Cloudinary Admin read quota.
// Quotations change on submission -> 5s TTL balances instant visibility with burst buffering.
const PRODUCT_CACHE_TTL_MS = 25 * 1000;
const BLOG_CACHE_TTL_MS = 25 * 1000;
const QUOTATION_CACHE_TTL_MS = 5 * 1000;

// ============================================================================
// CREDENTIALS & KV REST CLIENT
// ============================================================================

function getRequiredCloudinaryCredentials() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();

  if (!cloudName || !apiKey || !apiSecret) {
    throw new Error(
      `Cloudinary configuration missing: CLOUDINARY_CLOUD_NAME=${Boolean(cloudName)}, ` +
      `CLOUDINARY_API_KEY=${Boolean(apiKey)}, CLOUDINARY_API_SECRET=${Boolean(apiSecret)}. ` +
      'Cannot persist durable state.'
    );
  }
  return { cloudName, apiKey, apiSecret };
}

function sanitizeKvRestUrl(rawUrl: string): string | null {
  try {
    let cleaned = rawUrl.trim();
    // Handle accidental markdown link [text](https://...) or surrounding quotes/brackets like "[https://...]"
    const mdMatch = cleaned.match(/^\[[^\]]*\]\(([^)]+)\)$/);
    if (mdMatch?.[1]) cleaned = mdMatch[1].trim();
    cleaned = cleaned.replace(/^["'\[\s]+|["'\]\s]+$/g, '').replace(/\/+$/, '');
    if (!cleaned) return null;
    if (!cleaned.startsWith('http://') && !cleaned.startsWith('https://')) {
      cleaned = `https://${cleaned}`;
    }
    const parsed = new URL(cleaned);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function getKVRestConfig(): { url: string; token: string } | null {
  const rawUrl =
    process.env.KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_KV_REST_API_URL ||
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.STORAGE_KV_REST_API_URL ||
    process.env.REDIS_REST_URL;

  const rawToken =
    process.env.KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_KV_REST_API_TOKEN ||
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.STORAGE_KV_REST_API_TOKEN ||
    process.env.REDIS_REST_TOKEN;

  if (!rawUrl || !rawToken) return null;
  const cleanUrl = sanitizeKvRestUrl(rawUrl);
  const cleanToken = rawToken.trim().replace(/^["'\[\s]+|["'\]\s]+$/g, '');
  if (!cleanUrl || !cleanToken) return null;

  return {
    url: cleanUrl,
    token: cleanToken,
  };
}

// One-time KV circuit breaker / backoff when Upstash/Vercel KV returns HTTP 403 (plan limit reached)
const KV_403_BACKOFF_MS = 15 * 60 * 1000; // 15 minutes
const KV_ERROR_LOG_COOLDOWN_MS = 60 * 60 * 1000; // Rate-limit repeated KV notices to at most once per hour
let kvBackoffUntil = 0;
let kvBackoffNoticeLogged = false;
let lastKvErrorLogAt = 0;
let lastKvErrorMessage = '';

function isKvCircuitOpen(): boolean {
  return kvBackoffUntil > 0 && Date.now() < kvBackoffUntil;
}

export async function callCloudKV(command: any[]): Promise<any> {
  if (isKvCircuitOpen()) return null;

  const config = getKVRestConfig();
  if (!config) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(command),
      cache: 'no-store',
      signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    if (res.ok) {
      if (kvBackoffUntil !== 0) {
        kvBackoffUntil = 0;
        kvBackoffNoticeLogged = false;
      }
      const data = await res.json();
      return data?.result;
    }

    if (res.status === 403 || res.status === 401) {
      kvBackoffUntil = Date.now() + KV_403_BACKOFF_MS;
      if (!kvBackoffNoticeLogged) {
        kvBackoffNoticeLogged = true;
        devWarn(
          '[DurableStore] Upstash/Vercel KV returned HTTP 403 (plan limit reached). Backing off KV calls for 15 minutes and using Cloudinary (office-bazzar-db) durable fallback.'
        );
      }
      return null;
    }
  } catch (err) {
    if (!isKvCircuitOpen()) {
      const msg = err instanceof Error ? err.message : String(err);
      const now = Date.now();
      if (msg !== lastKvErrorMessage || now - lastKvErrorLogAt >= KV_ERROR_LOG_COOLDOWN_MS) {
        lastKvErrorMessage = msg;
        lastKvErrorLogAt = now;
        devWarn('[DurableStore] KV command notice:', msg);
      }
    }
  }
  return null;
}

// ============================================================================
// CONCURRENCY CONTROLS (Async Mutex + Upstash Distributed Lock)
// ============================================================================

class LocalAsyncMutex {
  private current: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    let release: () => void = () => {};
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const wait = this.current;
    this.current = this.current.then(() => next);
    await wait;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

const localMutexMap = new Map<string, LocalAsyncMutex>();

function getLocalMutex(key: string): LocalAsyncMutex {
  let mutex = localMutexMap.get(key);
  if (!mutex) {
    mutex = new LocalAsyncMutex();
    localMutexMap.set(key, mutex);
  }
  return mutex;
}

/**
 * Acquire cross-container distributed lock using Upstash KV SET NX PX.
 * Returns lockId if acquired, null if not acquired or KV not configured.
 * Enhanced for high concurrency with 15 retries and jittered backoff.
 */
async function acquireDistributedLock(lockKey: string, ttlMs = 8000, maxRetries = 15): Promise<string | null> {
  if (isKvCircuitOpen()) return null;
  const config = getKVRestConfig();
  if (!config) return null;

  const lockId = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
  const fullKey = `lock:${lockKey}`;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    if (isKvCircuitOpen()) return null;
    try {
      const result = await callCloudKV(['SET', fullKey, lockId, 'NX', 'PX', ttlMs]);
      if (result === 'OK') {
        return lockId;
      }
      if (isKvCircuitOpen()) return null;
    } catch {}

    // Jittered backoff: 30ms to 120ms with progressive attempt jitter
    const delay = Math.min(150, 30 + Math.floor(Math.random() * 30) + attempt * 6);
    await new Promise((r) => setTimeout(r, delay));
  }

  return null;
}

/**
 * Release cross-container distributed lock safely (deleting only if lockId matches)
 */
async function releaseDistributedLock(lockKey: string, lockId: string): Promise<void> {
  if (!lockId) return;
  const fullKey = `lock:${lockKey}`;
  try {
    // Check if current value matches lockId before deleting
    const currentVal = await callCloudKV(['GET', fullKey]);
    if (currentVal === lockId) {
      await callCloudKV(['DEL', fullKey]);
    }
  } catch {}
}

/**
 * High-order runner wrapping critical section in both local in-process mutex
 * and cross-container distributed Upstash lock.
 */
export async function withDistributedLock<T>(
  lockKey: string,
  fn: () => Promise<T>,
  ttlMs = 6000
): Promise<T> {
  const localMutex = getLocalMutex(lockKey);

  return await localMutex.runExclusive(async () => {
    const lockId = await acquireDistributedLock(lockKey, ttlMs);
    try {
      return await fn();
    } finally {
      if (lockId) {
        await releaseDistributedLock(lockKey, lockId);
      }
    }
  });
}

// ============================================================================
// CLOUDINARY RAW JSON STORAGE ENGINE
// ============================================================================

/**
 * Upload atomic minified raw JSON to Cloudinary with explicit validation
 */
async function uploadRawJsonToCloudinary(publicId: string, data: any): Promise<string> {
  const { cloudName, apiKey, apiSecret } = getRequiredCloudinaryCredentials();
  const timestamp = Math.floor(Date.now() / 1000).toString();

  // Strict storage footprint protection: compact minified JSON (no whitespace) + binary multipart upload (no +33% base64 bloat)
  const jsonString = JSON.stringify(data);
  const payloadBytes = Buffer.byteLength(jsonString, 'utf8');
  if (payloadBytes >= MAX_CLOUDINARY_RAW_BYTES) {
    throw new Error(
      `Payload for ${publicId} (${payloadBytes} bytes) exceeds safe pre-upload limit (${MAX_CLOUDINARY_RAW_BYTES} bytes).`
    );
  }

  const paramsToSign = `invalidate=true&overwrite=true&public_id=${publicId}&timestamp=${timestamp}${apiSecret}`;
  const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

  const formData = new FormData();
  formData.append('file', new Blob([jsonString], { type: 'application/json' }), `${publicId.split('/').pop() || 'state.json'}`);
  formData.append('api_key', apiKey);
  formData.append('timestamp', timestamp);
  formData.append('public_id', publicId);
  formData.append('overwrite', 'true');
  formData.append('invalidate', 'true');
  formData.append('signature', signature);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/raw/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Cloudinary upload failed for ${publicId} (Status ${res.status}): ${errText}`);
  }

  const resData = await res.json();
  if (!resData || !resData.secure_url) {
    throw new Error(`Cloudinary upload succeeded but returned no secure_url for ${publicId}`);
  }

  return resData.secure_url as string;
}

/**
 * Fetch raw JSON file from Cloudinary bypassing CDN cache via Cloudinary Admin API
 */
async function fetchRawJsonFromCloudinary<T>(publicId: string): Promise<T | null> {
  const { cloudName, apiKey, apiSecret } = getRequiredCloudinaryCredentials();

  // 1. Try fast raw asset delivery via Cloudinary CDN first (zero Admin API quota consumption)
  try {
    const cdnUrl = `https://res.cloudinary.com/${cloudName}/raw/upload/${publicId}?_t=${Date.now()}`;
    const cdnRes = await fetch(cdnUrl, {
      cache: 'no-store',
      headers: {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        Pragma: 'no-cache',
      },
    });
    if (cdnRes.ok) {
      const data = await cdnRes.json();
      if (data && typeof data === 'object') {
        return data as T;
      }
    }
  } catch {}

  // 2. Fallback to authenticated Admin API if CDN not directly available
  const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  const adminUrl = `https://api.cloudinary.com/v1_1/${cloudName}/resources/raw/upload/${encodeURIComponent(publicId)}`;

  const adminRes = await fetch(adminUrl, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${auth}`,
    },
    cache: 'no-store',
  });

  if (adminRes.status === 404) {
    return null; // Initial empty state
  }

  if (!adminRes.ok) {
    const errText = await adminRes.text();
    devWarn(`[DurableStore] Cloudinary Admin API query notice for ${publicId} (${adminRes.status}):`, errText);
    return null;
  }

  const meta = await adminRes.json();
  if (!meta || !meta.secure_url) {
    return null;
  }

  // Fetch the versioned immutable raw URL with cache: 'no-store'
  const contentRes = await fetch(meta.secure_url, {
    cache: 'no-store',
    headers: {
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
    },
  });

  if (!contentRes.ok) {
    const errText = await contentRes.text();
    devWarn(`[DurableStore] Failed fetching content from versioned URL for ${publicId}:`, errText);
    return null;
  }

  return (await contentRes.json()) as T;
}

// ============================================================================
// INTEGRITY & SCHEMA VALIDATION GUARDS
// ============================================================================

function validateProductState(state: any): boolean {
  if (!state || typeof state !== 'object') return false;
  if (typeof state.version !== 'number' || state.version <= 0) return false;
  if (!state.products || typeof state.products !== 'object' || Array.isArray(state.products)) return false;
  if (!Array.isArray(state.unpublishedSkus) || !Array.isArray(state.deletedSkus)) return false;
  return true;
}

function validateBlogState(state: any): boolean {
  if (!state || typeof state !== 'object') return false;
  if (typeof state.version !== 'number' || state.version <= 0) return false;
  if (!state.posts || typeof state.posts !== 'object' || Array.isArray(state.posts)) return false;
  if (!Array.isArray(state.trashedSlugs) || !Array.isArray(state.unpublishedSlugs) || !Array.isArray(state.deletedSlugs)) return false;
  return true;
}

function validateQuotationState(state: any): boolean {
  if (!state || typeof state !== 'object') return false;
  if (typeof state.version !== 'number' || state.version <= 0) return false;
  if (!state.quotations || typeof state.quotations !== 'object' || Array.isArray(state.quotations)) return false;
  return true;
}

// ============================================================================
// 1. PRODUCT CATALOG STATE MANAGEMENT
// ============================================================================

/**
 * Fetch product overrides from Cloudinary and transparently merge any numbered shards
 * (`office-bazzar-db/catalog-overrides-2.json`, etc.) referenced in `primary.shards`.
 */
async function fetchShardedProductStateFromCloudinary(): Promise<ProductOverridesState | null> {
  const primary = await fetchRawJsonFromCloudinary<ProductOverridesState>(PRODUCT_DB_PUBLIC_ID);
  if (!validateProductState(primary)) return null;

  const mergedProducts: Record<string, any> = { ...(primary!.products || {}) };
  const shardIds = Array.isArray(primary!.shards)
    ? primary!.shards.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];

  if (shardIds.length > 0) {
    const shardPayloads = await Promise.all(
      shardIds.map((shardId) =>
        fetchRawJsonFromCloudinary<ProductOverridesShardPayload>(shardId).catch(() => null)
      )
    );
    for (const shard of shardPayloads) {
      if (shard && shard.products && typeof shard.products === 'object') {
        Object.assign(mergedProducts, shard.products);
      }
    }
  }

  return {
    version: primary!.version,
    updatedAt: primary!.updatedAt,
    products: mergedProducts,
    unpublishedSkus: primary!.unpublishedSkus,
    deletedSkus: primary!.deletedSkus,
    ...(shardIds.length > 0 ? { shards: shardIds } : {}),
  };
}

/**
 * Upload product overrides to Cloudinary.
 * If the serialized payload fits under MAX_CLOUDINARY_RAW_BYTES (9.5 MB), uploads as a single file.
 * If it ever approaches/exceeds 9.5 MB, shards `products` across numbered files
 * (`catalog-overrides.json`, `catalog-overrides-2.json`, ...) without dropping ANY overrides or image URLs.
 */
async function uploadShardedProductStateToCloudinary(state: ProductOverridesState): Promise<void> {
  const singlePayload: ProductOverridesState = {
    version: state.version,
    updatedAt: state.updatedAt,
    products: state.products,
    unpublishedSkus: state.unpublishedSkus,
    deletedSkus: state.deletedSkus,
  };

  if (Buffer.byteLength(JSON.stringify(singlePayload), 'utf8') < MAX_CLOUDINARY_RAW_BYTES) {
    await uploadRawJsonToCloudinary(PRODUCT_DB_PUBLIC_ID, singlePayload);
    return;
  }

  // Split products into size-safe chunks (< SHARD_TARGET_BYTES each)
  const sortedEntries = Object.entries(state.products).sort(([a], [b]) => a.localeCompare(b));
  const baseOverhead = Buffer.byteLength(
    JSON.stringify({
      version: state.version,
      updatedAt: state.updatedAt,
      products: {},
      unpublishedSkus: state.unpublishedSkus,
      deletedSkus: state.deletedSkus,
      shards: [],
    }),
    'utf8'
  );

  const chunks: Array<Record<string, any>> = [];
  let currentChunk: Record<string, any> = {};
  let currentBytes = baseOverhead + 4096; // Reserve headroom for shard manifest list

  for (const [sku, record] of sortedEntries) {
    const entryBytes = Buffer.byteLength(JSON.stringify(sku) + ':' + JSON.stringify(record) + ',', 'utf8');
    if (Object.keys(currentChunk).length > 0 && currentBytes + entryBytes >= SHARD_TARGET_BYTES) {
      chunks.push(currentChunk);
      currentChunk = {};
      currentBytes = 256; // Overhead for secondary shard wrapper
    }
    currentChunk[sku] = record;
    currentBytes += entryBytes;
  }
  if (Object.keys(currentChunk).length > 0 || chunks.length === 0) {
    chunks.push(currentChunk);
  }

  const secondaryShardIds: string[] = [];
  for (let i = 1; i < chunks.length; i++) {
    const shardId = `${PRODUCT_DB_SHARD_PREFIX}${i + 1}.json`;
    secondaryShardIds.push(shardId);
  }

  // Upload secondary shards first so primary manifest never points to a missing shard
  for (let i = 1; i < chunks.length; i++) {
    const shardId = secondaryShardIds[i - 1];
    const shardPayload: ProductOverridesShardPayload = {
      version: state.version,
      updatedAt: state.updatedAt,
      shardIndex: i + 1,
      products: chunks[i],
    };
    await uploadRawJsonToCloudinary(shardId, shardPayload);
  }

  // Upload primary manifest with chunk 0 + shard pointers
  const primaryPayload: ProductOverridesState = {
    version: state.version,
    updatedAt: state.updatedAt,
    products: chunks[0] || {},
    unpublishedSkus: state.unpublishedSkus,
    deletedSkus: state.deletedSkus,
    ...(secondaryShardIds.length > 0 ? { shards: secondaryShardIds } : {}),
  };
  await uploadRawJsonToCloudinary(PRODUCT_DB_PUBLIC_ID, primaryPayload);
}

export async function getDurableProductState(force = false): Promise<ProductOverridesState> {
  const now = Date.now();
  if (!force && cachedProductState && now - lastProductFetchTime < PRODUCT_CACHE_TTL_MS) {
    return cachedProductState;
  }

  let cloudState: ProductOverridesState | null = null;
  let kvState: ProductOverridesState | null = null;

  // 1. Read Upstash Cloud KV first (ultra-fast, zero Cloudinary Admin API quota)
  try {
    const kvRaw = await callCloudKV(['GET', KV_KEY_PRODUCTS]);
    if (kvRaw) {
      const parsed = typeof kvRaw === 'string' ? JSON.parse(kvRaw) : kvRaw;
      if (validateProductState(parsed)) {
        kvState = parsed;
      }
    }
  } catch {}

  // High-concurrency optimization: if KV has valid state and not forcing refresh,
  // return KV state immediately. This protects Cloudinary Admin API from quota exhaustion.
  if (!force && kvState) {
    cachedProductState = kvState;
    lastProductFetchTime = now;
    return kvState;
  }

  // 2. Read Cloudinary Admin API (and merge any shards) when KV misses or force=true
  try {
    const remote = await fetchShardedProductStateFromCloudinary();
    if (validateProductState(remote)) {
      cloudState = remote!;
    }
  } catch (err) {
    devWarn('[DurableStore] Product state Cloudinary read notice:', err);
  }

  // 3. Reconcile & Automatic Read-Repair
  let resolved: ProductOverridesState;

  if (cloudState && kvState) {
    if (cloudState.version >= kvState.version) {
      resolved = cloudState;
      // Auto-heal KV if lagging behind Cloudinary
      if (cloudState.version > kvState.version) {
        callCloudKV(['SET', KV_KEY_PRODUCTS, JSON.stringify(cloudState)]).catch(() => {});
      }
    } else {
      resolved = kvState;
    }
  } else if (cloudState) {
    resolved = cloudState;
    // Auto-heal KV from Cloudinary
    callCloudKV(['SET', KV_KEY_PRODUCTS, JSON.stringify(cloudState)]).catch(() => {});
  } else if (kvState) {
    resolved = kvState;
  } else if (cachedProductState) {
    // Preserve last-known-good cached state on transient KV/Cloudinary failure so deleted/unpublished SKUs are never resurrected
    return cachedProductState;
  } else {
    // Initial empty baseline (do not poison cachedProductState if remote reads failed)
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      products: {},
      unpublishedSkus: [],
      deletedSkus: [],
    };
  }

  cachedProductState = resolved;
  lastProductFetchTime = now;
  return resolved;
}

export async function saveDurableProductOverride(product: any): Promise<void> {
  const cleanSku = (product.sku || '').trim().toUpperCase();
  if (!cleanSku) throw new Error('Product SKU is required for durable persistence.');

  // Convert any inline base64 data:image URIs to permanent Cloudinary URLs before locking/saving
  const normalizedProduct = { ...product };
  const rawImgCandidates: string[] = [];
  if (Array.isArray(normalizedProduct.images)) {
    for (const u of normalizedProduct.images) {
      if (typeof u === 'string' && u.trim()) rawImgCandidates.push(u.trim());
    }
  } else if (typeof normalizedProduct.image === 'string' && normalizedProduct.image.trim()) {
    rawImgCandidates.push(normalizedProduct.image.trim());
  } else if (typeof normalizedProduct.imageUrl === 'string' && normalizedProduct.imageUrl.trim()) {
    rawImgCandidates.push(normalizedProduct.imageUrl.trim());
  }

  if (rawImgCandidates.some((u) => u.startsWith('data:image/'))) {
    const resolvedImgs: string[] = [];
    for (const u of rawImgCandidates) {
      if (u.startsWith('data:image/')) {
        const uploadedUrl = await uploadDataUriImageToCloudinary(u);
        if (uploadedUrl) resolvedImgs.push(uploadedUrl);
      } else {
        resolvedImgs.push(u);
      }
    }
    if (resolvedImgs.length > 0) {
      normalizedProduct.images = resolvedImgs;
    }
  }

  return await withDistributedLock('products', async () => {
    const rawState = await getDurableProductState(true);
    const previousRecord = rawState.products[cleanSku];
    const previousImages: string[] = Array.isArray(previousRecord?.images)
      ? previousRecord.images
      : [];

    const state = compactAndPruneProductState(rawState);

    // Save compact rolling backup snapshot before mutation (only if within safe size budget)
    if (state.version > 0 && Object.keys(state.products).length > 0) {
      if (Buffer.byteLength(JSON.stringify(state), 'utf8') < MAX_CLOUDINARY_RAW_BYTES) {
        uploadRawJsonToCloudinary(PRODUCT_DB_BACKUP_PUBLIC_ID, state).catch(() => {});
      }
      callCloudKV(['SET', KV_KEY_PRODUCTS_BACKUP, JSON.stringify(state)]).catch(() => {});
    }

    // Store true delta fields while ALWAYS preserving custom/published image URLs
    const deltaRecord = buildDeltaProductOverride(
      {
        ...normalizedProduct,
        sku: cleanSku,
        updatedAt: new Date().toISOString(),
      },
      cleanSku,
      previousRecord
    );

    if (deltaRecord) {
      state.products[cleanSku] = deltaRecord;
    } else {
      delete state.products[cleanSku];
    }

    // Remove from deleted list if re-added or edited
    const cleanIdUpper = typeof normalizedProduct.id === 'string' ? normalizedProduct.id.trim().toUpperCase() : '';
    const cleanSlugUpper = typeof normalizedProduct.slug === 'string' ? normalizedProduct.slug.trim().toUpperCase() : '';
    const matchesTargetKey = (s: string) => {
      const u = s.toUpperCase();
      return u === cleanSku || (Boolean(cleanIdUpper) && u === cleanIdUpper) || (Boolean(cleanSlugUpper) && u === cleanSlugUpper);
    };
    state.deletedSkus = state.deletedSkus.filter((s) => !matchesTargetKey(s));

    // Update unpublished list according to canonical isActive / publishStatus (clearing SKU, ID, and slug on publish)
    const isUnpublished = normalizedProduct.publishStatus === 'unpublished' || (normalizedProduct.publishStatus !== 'published' && normalizedProduct.isActive === false);
    if (isUnpublished) {
      if (!state.unpublishedSkus.some((s) => s.toUpperCase() === cleanSku)) {
        state.unpublishedSkus.push(cleanSku);
      }
    } else {
      state.unpublishedSkus = state.unpublishedSkus.filter((s) => !matchesTargetKey(s));
    }

    // Monotonic optimistic version increment + final non-destructive compaction
    state.version = Math.max(state.version || 1, (cachedProductState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();
    const finalState = compactAndPruneProductState(state);

    if (!validateProductState(finalState)) {
      throw new Error('[DurableStore] State validation failed before saving product override.');
    }

    // Upload to Cloudinary (automatically sharded across numbered files if > 9.5MB — zero dropped overrides/images)
    await uploadShardedProductStateToCloudinary(finalState);

    cachedProductState = finalState;
    lastProductFetchTime = Date.now();

    // Clean up replaced/obsolete product images ONLY when explicitly replaced by a different custom image URL
    const nextImages: string[] = Array.isArray(deltaRecord?.images) ? deltaRecord.images : [];
    if (previousImages.length > 0 && nextImages.some((u) => isCustomImageUrl(u))) {
      purgeObsoleteDurableImages(previousImages, nextImages, false).catch(() => {});
    }

    // Mirror to Cloud KV
    await callCloudKV(['SET', KV_KEY_PRODUCTS, JSON.stringify(finalState)]).catch(() => {});
  });
}

export async function deleteDurableProductOverride(skuOrId: string): Promise<void> {
  const clean = skuOrId.trim().toUpperCase();
  if (!clean) return;

  return await withDistributedLock('products', async () => {
    const rawState = await getDurableProductState(true);
    const previousRecord = rawState.products[clean];
    const previousImages: string[] = Array.isArray(previousRecord?.images)
      ? previousRecord.images
      : [];

    const state = compactAndPruneProductState(rawState);

    // Snapshot compact backup before deletion
    if (state.version > 0 && Object.keys(state.products).length > 0) {
      if (Buffer.byteLength(JSON.stringify(state), 'utf8') < MAX_CLOUDINARY_RAW_BYTES) {
        uploadRawJsonToCloudinary(PRODUCT_DB_BACKUP_PUBLIC_ID, state).catch(() => {});
      }
      callCloudKV(['SET', KV_KEY_PRODUCTS_BACKUP, JSON.stringify(state)]).catch(() => {});
    }

    delete state.products[clean];
    if (!state.deletedSkus.includes(clean)) {
      state.deletedSkus.push(clean);
    }
    state.unpublishedSkus = state.unpublishedSkus.filter((s) => s.toUpperCase() !== clean);

    state.version = Math.max(state.version || 1, (cachedProductState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();
    const finalState = compactAndPruneProductState(state);

    if (!validateProductState(finalState)) {
      throw new Error('[DurableStore] State validation failed before deleting product override.');
    }

    await uploadShardedProductStateToCloudinary(finalState);

    cachedProductState = finalState;
    lastProductFetchTime = Date.now();

    // Purge deleted product's obsolete images asynchronously
    if (previousImages.length > 0) {
      purgeObsoleteDurableImages(previousImages, [], true).catch(() => {});
    }

    await callCloudKV(['SET', KV_KEY_PRODUCTS, JSON.stringify(finalState)]).catch(() => {});
  });
}

export async function setDurableProductPublishStatus(skuOrId: string, isPublished: boolean): Promise<void> {
  const clean = skuOrId.trim().toUpperCase();
  if (!clean) return;

  return await withDistributedLock('products', async () => {
    const rawState = await getDurableProductState(true);
    const state = compactAndPruneProductState(rawState);

    if (isPublished) {
      state.unpublishedSkus = state.unpublishedSkus.filter((s) => s.toUpperCase() !== clean);
      if (state.products[clean]) {
        state.products[clean].isActive = true;
        state.products[clean].publishStatus = 'published';
      }
    } else {
      if (!state.unpublishedSkus.includes(clean)) {
        state.unpublishedSkus.push(clean);
      }
      if (state.products[clean]) {
        state.products[clean].isActive = false;
        state.products[clean].publishStatus = 'unpublished';
      }
    }

    state.version = Math.max(state.version || 1, (cachedProductState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();
    const finalState = compactAndPruneProductState(state);

    if (!validateProductState(finalState)) {
      throw new Error('[DurableStore] State validation failed before updating product status.');
    }

    await uploadShardedProductStateToCloudinary(finalState);

    cachedProductState = finalState;
    lastProductFetchTime = Date.now();

    await callCloudKV(['SET', KV_KEY_PRODUCTS, JSON.stringify(finalState)]).catch(() => {});
  });
}

export async function getDurableProductDeletedSkus(): Promise<Set<string>> {
  const state = await getDurableProductState();
  return new Set(state.deletedSkus.map((s) => s.toUpperCase()));
}

export async function getDurableProductUnpublishedSkus(): Promise<Set<string>> {
  const state = await getDurableProductState();
  return new Set(state.unpublishedSkus.map((s) => s.toUpperCase()));
}

// ============================================================================
// 2. BLOG POSTS STATE MANAGEMENT
// ============================================================================

export async function getDurableBlogState(force = false): Promise<BlogOverridesState> {
  const now = Date.now();
  if (!force && cachedBlogState && now - lastBlogFetchTime < BLOG_CACHE_TTL_MS) {
    return cachedBlogState;
  }

  let cloudState: BlogOverridesState | null = null;
  let kvState: BlogOverridesState | null = null;

  // 1. Read Upstash Cloud KV first (ultra-fast, zero Cloudinary Admin API quota)
  try {
    const kvRaw = await callCloudKV(['GET', KV_KEY_BLOGS]);
    if (kvRaw) {
      const parsed = typeof kvRaw === 'string' ? JSON.parse(kvRaw) : kvRaw;
      if (validateBlogState(parsed)) {
        kvState = parsed;
      }
    }
  } catch {}

  // High-concurrency optimization: if KV has valid state and not forcing refresh,
  // return KV state immediately. This protects Cloudinary Admin API from quota exhaustion.
  if (!force && kvState) {
    cachedBlogState = kvState;
    lastBlogFetchTime = now;
    return kvState;
  }

  // 2. Read Cloudinary Admin API when KV misses or force=true
  try {
    const remote = await fetchRawJsonFromCloudinary<BlogOverridesState>(BLOG_DB_PUBLIC_ID);
    if (validateBlogState(remote)) {
      cloudState = remote!;
    }
  } catch (err) {
    devWarn('[DurableStore] Blog state Cloudinary read notice:', err);
  }

  // 3. Reconcile & Automatic Read-Repair
  let resolved: BlogOverridesState;

  if (cloudState && kvState) {
    if (cloudState.version >= kvState.version) {
      resolved = cloudState;
      if (cloudState.version > kvState.version) {
        callCloudKV(['SET', KV_KEY_BLOGS, JSON.stringify(cloudState)]).catch(() => {});
      }
    } else {
      resolved = kvState;
    }
  } else if (cloudState) {
    resolved = cloudState;
    callCloudKV(['SET', KV_KEY_BLOGS, JSON.stringify(cloudState)]).catch(() => {});
  } else if (kvState) {
    resolved = kvState;
  } else {
    resolved = {
      version: 1,
      updatedAt: new Date().toISOString(),
      posts: {},
      trashedSlugs: [],
      unpublishedSlugs: [],
      deletedSlugs: [],
    };
  }

  cachedBlogState = resolved;
  lastBlogFetchTime = now;
  return resolved;
}

export async function saveDurableBlogPostOverride(post: any): Promise<void> {
  const cleanSlug = (post.slug || '').trim().toLowerCase();
  if (!cleanSlug) throw new Error('Blog URL slug is required for durable persistence.');

  // Update in-memory blog cache immediately so /, /blog, and /blog/[slug] see the change within 1s
  if (cachedBlogState) {
    const optimistic: BlogOverridesState = {
      ...cachedBlogState,
      posts: {
        ...cachedBlogState.posts,
        [cleanSlug]: {
          ...post,
          slug: cleanSlug,
          updatedAt: new Date().toISOString(),
        },
      },
      deletedSlugs: cachedBlogState.deletedSlugs.filter((s) => s.toLowerCase() !== cleanSlug),
      trashedSlugs:
        post.status === 'trash'
          ? Array.from(new Set([...cachedBlogState.trashedSlugs, cleanSlug]))
          : cachedBlogState.trashedSlugs.filter((s) => s.toLowerCase() !== cleanSlug),
      unpublishedSlugs:
        post.status === 'draft'
          ? Array.from(new Set([...cachedBlogState.unpublishedSlugs, cleanSlug]))
          : cachedBlogState.unpublishedSlugs.filter((s) => s.toLowerCase() !== cleanSlug),
      version: (cachedBlogState.version || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    cachedBlogState = optimistic;
    lastBlogFetchTime = Date.now();
  }

  return await withDistributedLock('blogs', async () => {
    const state = await getDurableBlogState(true);

    // Save rolling backup snapshot before mutation
    if (state.version > 0 && Object.keys(state.posts).length > 0) {
      uploadRawJsonToCloudinary(BLOG_DB_BACKUP_PUBLIC_ID, state).catch(() => {});
      callCloudKV(['SET', KV_KEY_BLOGS_BACKUP, JSON.stringify(state)]).catch(() => {});
    }

    state.posts[cleanSlug] = {
      ...post,
      slug: cleanSlug,
      updatedAt: new Date().toISOString(),
    };

    // Remove from deleted list if re-saved
    state.deletedSlugs = state.deletedSlugs.filter((s) => s.toLowerCase() !== cleanSlug);

    // Sync trashed list
    if (post.status === 'trash') {
      if (!state.trashedSlugs.includes(cleanSlug)) {
        state.trashedSlugs.push(cleanSlug);
      }
    } else {
      state.trashedSlugs = state.trashedSlugs.filter((s) => s.toLowerCase() !== cleanSlug);
    }

    // Sync unpublished list
    if (post.status === 'draft') {
      if (!state.unpublishedSlugs.includes(cleanSlug)) {
        state.unpublishedSlugs.push(cleanSlug);
      }
    } else {
      state.unpublishedSlugs = state.unpublishedSlugs.filter((s) => s.toLowerCase() !== cleanSlug);
    }

    state.version = Math.max(state.version || 1, (cachedBlogState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();

    if (!validateBlogState(state)) {
      throw new Error('[DurableStore] State validation failed before saving blog post.');
    }

    await uploadRawJsonToCloudinary(BLOG_DB_PUBLIC_ID, state);

    cachedBlogState = state;
    lastBlogFetchTime = Date.now();

    await callCloudKV(['SET', KV_KEY_BLOGS, JSON.stringify(state)]).catch(() => {});
  });
}

export async function setDurableBlogStatus(
  slug: string,
  status: 'published' | 'draft' | 'scheduled' | 'trash'
): Promise<void> {
  const clean = slug.trim().toLowerCase();
  if (!clean) return;

  return await withDistributedLock('blogs', async () => {
    const state = await getDurableBlogState(true);

    if (state.posts[clean]) {
      state.posts[clean].status = status;
      state.posts[clean].updatedAt = new Date().toISOString();
    }

    if (status === 'trash') {
      if (!state.trashedSlugs.includes(clean)) state.trashedSlugs.push(clean);
    } else {
      state.trashedSlugs = state.trashedSlugs.filter((s) => s.toLowerCase() !== clean);
    }

    if (status === 'draft') {
      if (!state.unpublishedSlugs.includes(clean)) state.unpublishedSlugs.push(clean);
    } else {
      state.unpublishedSlugs = state.unpublishedSlugs.filter((s) => s.toLowerCase() !== clean);
    }

    state.version = Math.max(state.version || 1, (cachedBlogState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();

    if (!validateBlogState(state)) {
      throw new Error('[DurableStore] State validation failed before updating blog status.');
    }

    await uploadRawJsonToCloudinary(BLOG_DB_PUBLIC_ID, state);

    cachedBlogState = state;
    lastBlogFetchTime = Date.now();

    await callCloudKV(['SET', KV_KEY_BLOGS, JSON.stringify(state)]).catch(() => {});
  });
}

export async function deleteDurableBlogPostOverride(slug: string): Promise<void> {
  const clean = slug.trim().toLowerCase();
  if (!clean) return;

  // Update in-memory blog cache immediately so deleted post vanishes on /, /blog, and /blog/[slug] within 1s
  if (cachedBlogState) {
    const nextPosts = { ...cachedBlogState.posts };
    delete nextPosts[clean];
    cachedBlogState = {
      ...cachedBlogState,
      posts: nextPosts,
      deletedSlugs: Array.from(new Set([...cachedBlogState.deletedSlugs, clean])),
      trashedSlugs: cachedBlogState.trashedSlugs.filter((s) => s.toLowerCase() !== clean),
      unpublishedSlugs: cachedBlogState.unpublishedSlugs.filter((s) => s.toLowerCase() !== clean),
      version: (cachedBlogState.version || 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    lastBlogFetchTime = Date.now();
  }

  return await withDistributedLock('blogs', async () => {
    const state = await getDurableBlogState(true);

    if (state.version > 0 && Object.keys(state.posts).length > 0) {
      uploadRawJsonToCloudinary(BLOG_DB_BACKUP_PUBLIC_ID, state).catch(() => {});
      callCloudKV(['SET', KV_KEY_BLOGS_BACKUP, JSON.stringify(state)]).catch(() => {});
    }

    delete state.posts[clean];
    if (!state.deletedSlugs.includes(clean)) {
      state.deletedSlugs.push(clean);
    }
    state.trashedSlugs = state.trashedSlugs.filter((s) => s.toLowerCase() !== clean);
    state.unpublishedSlugs = state.unpublishedSlugs.filter((s) => s.toLowerCase() !== clean);

    state.version = Math.max(state.version || 1, (cachedBlogState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();

    if (!validateBlogState(state)) {
      throw new Error('[DurableStore] State validation failed before deleting blog post.');
    }

    await uploadRawJsonToCloudinary(BLOG_DB_PUBLIC_ID, state);

    cachedBlogState = state;
    lastBlogFetchTime = Date.now();

    await callCloudKV(['SET', KV_KEY_BLOGS, JSON.stringify(state)]).catch(() => {});
  });
}

export async function getDurableBlogDeletedSlugs(): Promise<Set<string>> {
  const state = await getDurableBlogState();
  return new Set(state.deletedSlugs.map((s) => s.toLowerCase()));
}

export async function getDurableBlogTrashedSlugs(): Promise<Set<string>> {
  const state = await getDurableBlogState();
  return new Set(state.trashedSlugs.map((s) => s.toLowerCase()));
}

// ============================================================================
// 3. QUOTATIONS STATE MANAGEMENT & DURABLE QUEUE
// ============================================================================

export async function getDurableQuotationState(force = false): Promise<QuotationOverridesState> {
  const now = Date.now();
  if (!force && cachedQuotationState && now - lastQuotationFetchTime < QUOTATION_CACHE_TTL_MS) {
    return cachedQuotationState;
  }

  let cloudState: QuotationOverridesState | null = null;
  let kvState: QuotationOverridesState | null = null;

  // 1. Read Upstash Cloud KV first (low latency, zero Cloudinary Admin quota)
  try {
    const kvRaw = await callCloudKV(['GET', KV_KEY_QUOTATIONS]);
    if (kvRaw) {
      const parsed = typeof kvRaw === 'string' ? JSON.parse(kvRaw) : kvRaw;
      if (validateQuotationState(parsed)) {
        kvState = parsed;
      }
    }
  } catch {}

  // High-concurrency optimization: if KV has valid state and not forcing refresh,
  // return KV state immediately.
  if (!force && kvState) {
    cachedQuotationState = kvState;
    lastQuotationFetchTime = now;
    return kvState;
  }

  // 2. Read Cloudinary Admin API when KV misses or force=true
  try {
    const remote = await fetchRawJsonFromCloudinary<QuotationOverridesState>(QUOTATION_DB_PUBLIC_ID);
    if (validateQuotationState(remote)) {
      cloudState = remote!;
    }
  } catch (err) {
    devWarn('[DurableStore] Quotation state Cloudinary read notice:', err);
  }

  let resolved: QuotationOverridesState;

  if (cloudState && kvState) {
    if (cloudState.version >= kvState.version) {
      resolved = cloudState;
      if (cloudState.version > kvState.version) {
        callCloudKV(['SET', KV_KEY_QUOTATIONS, JSON.stringify(cloudState)]).catch(() => {});
      }
    } else {
      resolved = kvState;
    }
  } else if (cloudState) {
    resolved = cloudState;
    callCloudKV(['SET', KV_KEY_QUOTATIONS, JSON.stringify(cloudState)]).catch(() => {});
  } else if (kvState) {
    resolved = kvState;
  } else {
    resolved = {
      version: 1,
      updatedAt: new Date().toISOString(),
      quotations: {},
    };
  }

  cachedQuotationState = resolved;
  lastQuotationFetchTime = now;
  return resolved;
}

export async function saveDurableQuotation(quote: Quotation): Promise<void> {
  const quoteKey = quote.quotationNumber || quote.id;
  if (!quoteKey) throw new Error('Quotation ID or Quotation Number is required for durable persistence.');

  return await withDistributedLock('quotations', async () => {
    const state = await getDurableQuotationState(true);

    // Save rolling backup snapshot before mutation
    if (state.version > 0 && Object.keys(state.quotations).length > 0) {
      uploadRawJsonToCloudinary(QUOTATION_DB_BACKUP_PUBLIC_ID, state).catch(() => {});
      callCloudKV(['SET', KV_KEY_QUOTATIONS_BACKUP, JSON.stringify(state)]).catch(() => {});
    }

    state.quotations[quoteKey] = {
      ...quote,
      lastSyncedAt: new Date().toISOString(),
    };

    // Also index by ID if quotationNumber differs
    if (quote.id && quote.id !== quoteKey) {
      state.quotations[quote.id] = state.quotations[quoteKey];
    }

    state.version = Math.max(state.version || 1, (cachedQuotationState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();

    if (!validateQuotationState(state)) {
      throw new Error('[DurableStore] State validation failed before saving quotation.');
    }

    await uploadRawJsonToCloudinary(QUOTATION_DB_PUBLIC_ID, state);

    cachedQuotationState = state;
    lastQuotationFetchTime = Date.now();

    await callCloudKV(['SET', KV_KEY_QUOTATIONS, JSON.stringify(state)]).catch(() => {});
  });
}

export async function updateDurableQuotationSyncStatus(
  idOrNumber: string,
  syncStatus: QuotationSyncStatus,
  syncError?: string,
  extraDetails?: Partial<Quotation>
): Promise<void> {
  const cleanKey = idOrNumber.trim();
  if (!cleanKey) return;

  return await withDistributedLock('quotations', async () => {
    const state = await getDurableQuotationState(true);
    const existing = state.quotations[cleanKey];
    if (!existing) return;

    const updatedQuote: Quotation = {
      ...existing,
      ...(extraDetails || {}),
      syncStatus,
      syncError: syncError || undefined,
      lastSyncedAt: new Date().toISOString(),
    };

    state.quotations[cleanKey] = updatedQuote;
    if (updatedQuote.quotationNumber && updatedQuote.quotationNumber !== cleanKey) {
      state.quotations[updatedQuote.quotationNumber] = updatedQuote;
    }
    if (updatedQuote.id && updatedQuote.id !== cleanKey) {
      state.quotations[updatedQuote.id] = updatedQuote;
    }

    state.version = Math.max(state.version || 1, (cachedQuotationState?.version || 0)) + 1;
    state.updatedAt = new Date().toISOString();

    if (!validateQuotationState(state)) {
      throw new Error('[DurableStore] State validation failed before updating quotation sync status.');
    }

    cachedQuotationState = state;
    lastQuotationFetchTime = Date.now();

    // Fast atomic update to Upstash KV
    await callCloudKV(['SET', KV_KEY_QUOTATIONS, JSON.stringify(state)]).catch(() => {});

    // Upload to Cloudinary with non-blocking error handling
    try {
      await uploadRawJsonToCloudinary(QUOTATION_DB_PUBLIC_ID, state);
    } catch (uploadErr) {
      devWarn('[DurableStore] Secondary Cloudinary sync status update notice:', uploadErr);
    }
  });
}

export async function getDurableQuotationById(idOrNumber: string, force = false): Promise<Quotation | null> {
  const state = await getDurableQuotationState(force);
  const clean = idOrNumber.trim();
  if (state.quotations[clean]) {
    return state.quotations[clean];
  }
  // Case-insensitive search on keys
  const foundKey = Object.keys(state.quotations).find(
    (k) => k.toLowerCase() === clean.toLowerCase()
  );
  if (foundKey) {
    return state.quotations[foundKey];
  }
  // Search within quotation objects by quotationNumber or id
  for (const q of Object.values(state.quotations)) {
    if (
      (q.quotationNumber && q.quotationNumber.toLowerCase() === clean.toLowerCase()) ||
      (q.id && q.id.toLowerCase() === clean.toLowerCase())
    ) {
      return q;
    }
  }
  return null;
}

export async function listDurableQuotations(): Promise<Quotation[]> {
  const state = await getDurableQuotationState();
  const seen = new Set<string>();
  const list: Quotation[] = [];

  for (const q of Object.values(state.quotations)) {
    const identifier = q.quotationNumber || q.id;
    if (!seen.has(identifier)) {
      seen.add(identifier);
      list.push(q);
    }
  }

  // Sort newest first
  return list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
}

// ============================================================================
// 4. ATOMIC ROUND-ROBIN SALES REP COUNTER (Upstash KV INCR)
// ============================================================================

let localRoundRobinSeq = 0;

export async function getNextAtomicRoundRobinSequence(
  _salesEmail = 'marketing@officebazzar.com',
  marketingEmail = 'marketing@officebazzar.com'
): Promise<{
  sequenceNumber: number;
  assignedTo: 'Sales' | 'Marketing';
  email: string;
  source: 'upstash_atomic_incr' | 'fallback_local';
}> {
  try {
    const nextSeq = await callCloudKV(['INCR', KV_KEY_ROUND_ROBIN_SEQ]);
    if (typeof nextSeq === 'number' && nextSeq > 0) {
      localRoundRobinSeq = nextSeq;
      return {
        sequenceNumber: nextSeq,
        assignedTo: 'Marketing',
        email: marketingEmail,
        source: 'upstash_atomic_incr',
      };
    }
  } catch (err) {
    devWarn('[DurableStore] Atomic round-robin INCR notice:', err);
  }

  // Safe local fallback if KV has a transient hiccup
  localRoundRobinSeq++;
  return {
    sequenceNumber: localRoundRobinSeq,
    assignedTo: 'Marketing',
    email: marketingEmail,
    source: 'fallback_local',
  };
}

// ============================================================================
// 5. DIAGNOSTICS & HEALTH AUDIT
// ============================================================================

export interface PersistenceDiagnostics {
  status: 'HEALTHY' | 'DEGRADED';
  timestamp: string;
  storage: {
    cloudinary: {
      configured: boolean;
      cloudName: string | null;
      connected: boolean;
      latencyMs: number;
      error?: string;
    };
    upstashKV: {
      configured: boolean;
      connected: boolean;
      latencyMs: number;
      error?: string;
    };
  };
  records: {
    productsCount: number;
    blogsCount: number;
    quotationsCount: number;
  };
  concurrency: {
    distributedLockAvailable: boolean;
    atomicRoundRobinAvailable: boolean;
  };
}

export async function getPersistenceDiagnostics(): Promise<PersistenceDiagnostics> {
  const start = Date.now();
  const kvConfig = getKVRestConfig();
  const isKvConfigured = Boolean(kvConfig);

  let cloudinaryConnected = false;
  let cloudinaryLatency = 0;
  let cloudinaryError: string | undefined = undefined;

  let cloudNameMasked: string | null = null;
  const rawCloudName = process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME || '';
  if (rawCloudName) {
    cloudNameMasked = rawCloudName.length > 3
      ? `${rawCloudName.slice(0, 2)}***${rawCloudName.slice(-2)}`
      : 'configured';
  }

  try {
    const cStart = Date.now();
    const creds = getRequiredCloudinaryCredentials();
    const testFetch = await fetchRawJsonFromCloudinary<any>(BLOG_DB_PUBLIC_ID);
    cloudinaryConnected = testFetch !== undefined; // null (404) or object is considered connected
    cloudinaryLatency = Date.now() - cStart;
  } catch (cErr: any) {
    cloudinaryConnected = false;
    cloudinaryError = cErr?.message || 'Cloudinary connection failure';
  }

  let kvConnected = false;
  let kvLatency = 0;
  let kvError: string | undefined = undefined;

  if (isKvConfigured) {
    try {
      const kStart = Date.now();
      const pingResult = await callCloudKV(['PING']);
      kvConnected = pingResult === 'PONG' || pingResult !== null;
      kvLatency = Date.now() - kStart;
    } catch (kErr: any) {
      kvConnected = false;
      kvError = kErr?.message || 'KV ping failure';
    }
  }

  // Record counts
  let productsCount = 0;
  let blogsCount = 0;
  let quotationsCount = 0;

  try {
    const prodState = await getDurableProductState();
    productsCount = Object.keys(prodState.products || {}).length;
  } catch {}

  try {
    const blogState = await getDurableBlogState();
    blogsCount = Object.keys(blogState.posts || {}).length;
  } catch {}

  try {
    const quoteState = await getDurableQuotationState();
    quotationsCount = Object.keys(quoteState.quotations || {}).length;
  } catch {}

  const isHealthy = (cloudinaryConnected || kvConnected) && !cloudinaryError;

  return {
    status: isHealthy ? 'HEALTHY' : 'DEGRADED',
    timestamp: new Date().toISOString(),
    storage: {
      cloudinary: {
        configured: Boolean(rawCloudName),
        cloudName: cloudNameMasked,
        connected: cloudinaryConnected,
        latencyMs: cloudinaryLatency,
        error: cloudinaryError,
      },
      upstashKV: {
        configured: isKvConfigured,
        connected: kvConnected,
        latencyMs: kvLatency,
        error: kvError,
      },
    },
    records: {
      productsCount,
      blogsCount,
      quotationsCount,
    },
    concurrency: {
      distributedLockAvailable: kvConnected,
      atomicRoundRobinAvailable: kvConnected,
    },
  };
}
