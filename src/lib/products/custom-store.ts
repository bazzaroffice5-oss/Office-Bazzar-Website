/**
 * Durable Custom Products Storage Engine (Serverless & Cloud KV)
 *
 * Persists custom and newly added products across Vercel serverless containers
 * even when Zoho CRM daily write rate limit (TOO_MANY_REQUESTS) is encountered.
 */

import { Product } from '@/types';
import { callKV } from '@/lib/distributed/kv-client';
import { devWarn } from '@/lib/logger';

export type DurableProduct = Product & { isDeleted?: boolean; zohoProductId?: string };

/**
 * Guardrail against RAM/disk bloat in custom_products.json:
 * Reject/strip inline data:image/*;base64 payloads larger than 32KB so product images
 * always persist as lightweight Cloudinary/HTTPS/local URLs instead of multi-MB base64 blobs.
 */
export const MAX_INLINE_DATA_IMAGE_CHARS = 32_768;

export function isOversizedInlineBase64Image(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return /^data:image\/[a-z0-9.+-]+;base64,/i.test(trimmed) && trimmed.length > MAX_INLINE_DATA_IMAGE_CHARS;
}

export function sanitizeProductImagesForStorage(images: unknown): string[] {
  if (!Array.isArray(images)) return [];
  const clean: string[] = [];
  for (const item of images) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (isOversizedInlineBase64Image(trimmed)) {
      devWarn(
        `[CustomStore] Stripped oversized inline base64 image (${Math.round(trimmed.length / 1024)}KB > 32KB). Upload to Cloudinary instead.`
      );
      continue;
    }
    if (!clean.includes(trimmed)) clean.push(trimmed);
  }
  return clean;
}

function readDiskProducts(): DurableProduct[] {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      const p = path.join(process.cwd(), 'src', 'lib', 'data', 'custom_products.json');
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return [];
}

function readTmpProducts(): DurableProduct[] {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const os = require('os');
      const p = path.join(os.tmpdir(), 'officebazzar_custom_products.json');
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return [];
}

function writeTmpProducts(products: DurableProduct[]) {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const os = require('os');
      const p = path.join(os.tmpdir(), 'officebazzar_custom_products.json');
      fs.writeFileSync(p, JSON.stringify(products, null, 2), 'utf8');
    } catch {
      // ignore
    }
  }
}

function writeDiskProducts(products: DurableProduct[]) {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      const p = path.join(process.cwd(), 'src', 'lib', 'data', 'custom_products.json');
      fs.writeFileSync(p, JSON.stringify(products, null, 2), 'utf8');
    } catch {
      // read-only in production Vercel is expected
    }
  }
}

let cachedDurableProducts: DurableProduct[] | null = null;
let durableCacheExpiresAt = 0;
const DURABLE_CACHE_TTL_MS = 60 * 1000; // 60 seconds container-level cache

/**
 * Invalidate in-memory cache when new durable product is saved or deleted
 */
export function invalidateDurableCustomProductCache(): void {
  cachedDurableProducts = null;
  durableCacheExpiresAt = 0;
}

/**
 * Persists a product to durable storage across all tiers.
 */
export async function saveCustomProductDurable(product: DurableProduct): Promise<void> {
  if (typeof window !== 'undefined' || !product.sku) return;
  const cleanSku = product.sku.trim().toUpperCase();
  const cleanSlug = (product.slug || cleanSku.toLowerCase()).trim();

  // Invalidate in-memory cache immediately
  invalidateDurableCustomProductCache();

  const isTombstone = Boolean(product.isDeleted);
  const sanitizedImages = sanitizeProductImagesForStorage(product.images);
  const recordToWrite: DurableProduct = {
    ...product,
    sku: cleanSku,
    images: sanitizedImages,
    isDeleted: isTombstone,
    isActive: isTombstone ? false : product.isActive,
  };
  if (isOversizedInlineBase64Image((recordToWrite as any).image)) {
    (recordToWrite as any).image = sanitizedImages[0] || '';
  }
  if (isOversizedInlineBase64Image((recordToWrite as any).imageUrl)) {
    (recordToWrite as any).imageUrl = sanitizedImages[0] || '';
  }

  // 1. Ephemeral lambda disk (strictly preserve isDeleted: true for tombstones!)
  try {
    const tmpList = readTmpProducts();
    const idx = tmpList.findIndex(p => p.sku && p.sku.toUpperCase() === cleanSku);
    if (idx !== -1) {
      tmpList[idx] = isTombstone
        ? recordToWrite
        : { ...tmpList[idx], ...recordToWrite, isDeleted: false };
    } else {
      tmpList.unshift(recordToWrite);
    }
    writeTmpProducts(tmpList);
  } catch {
    // ignore
  }

  // 2. Local disk (works in dev and persistent Node servers — strictly preserve isDeleted: true!)
  try {
    const diskList = readDiskProducts();
    const dIdx = diskList.findIndex(p => p.sku && p.sku.toUpperCase() === cleanSku);
    if (dIdx !== -1) {
      diskList[dIdx] = isTombstone
        ? recordToWrite
        : { ...diskList[dIdx], ...recordToWrite, isDeleted: false };
    } else {
      diskList.unshift(recordToWrite);
    }
    writeDiskProducts(diskList);
  } catch {
    // ignore
  }

  // 3. Durable Cloud KV (Upstash Redis REST)
  try {
    const version = String(Date.now());
    if (product.isDeleted) {
      await Promise.all([
        callKV(['DEL', `custom_prod:${cleanSku}`]),
        callKV(['DEL', `custom_prod_slug:${cleanSlug}`]),
        product.id ? callKV(['DEL', `custom_prod_id:${product.id.toLowerCase()}`]) : Promise.resolve(null),
        callKV(['SREM', 'custom_prod_skus', cleanSku]),
        callKV(['SADD', 'custom_prod_deleted_skus', cleanSku]),
        callKV(['SET', 'custom_prod_version', version]),
      ]);
    } else {
      await Promise.all([
        callKV(['SET', `custom_prod:${cleanSku}`, JSON.stringify(product)]),
        callKV(['SADD', 'custom_prod_skus', cleanSku]),
        callKV(['SET', `custom_prod_slug:${cleanSlug}`, cleanSku]),
        product.id ? callKV(['SET', `custom_prod_id:${product.id.toLowerCase()}`, cleanSku]) : Promise.resolve(null),
        callKV(['SREM', 'custom_prod_deleted_skus', cleanSku]),
        callKV(['SET', 'custom_prod_version', version]),
      ]);
    }
  } catch (kvErr) {
    console.warn('[CustomStore] Cloud KV write notice:', kvErr);
  }
}

/**
 * Loads all durable custom products, merging disk, container cache, and Cloud KV.
 * Utilizes high-performance MGET single-batch queries and 60-second in-memory caching.
 */
export async function loadDurableCustomProducts(force = false): Promise<DurableProduct[]> {
  if (typeof window !== 'undefined') return [];
  const now = Date.now();
  if (!force && cachedDurableProducts && now < durableCacheExpiresAt) {
    return cachedDurableProducts;
  }

  const mergedMap = new Map<string, DurableProduct>();
  const deletedSkus = new Set<string>();

  const isCorruptedOrDeletedTombstone = (p: DurableProduct): boolean =>
    Boolean(p.isDeleted) || (p.isActive === false && (!p.name || !String(p.name).trim()));

  // Tier 1: Local disk baseline
  const diskProducts = readDiskProducts();
  for (const p of diskProducts) {
    if (p.sku) {
      const cleanSku = p.sku.toUpperCase();
      if (isCorruptedOrDeletedTombstone(p)) {
        deletedSkus.add(cleanSku);
      } else {
        mergedMap.set(cleanSku, p);
      }
    }
  }

  // Tier 2: Ephemeral container disk
  const tmpProducts = readTmpProducts();
  for (const p of tmpProducts) {
    if (p.sku) {
      const cleanSku = p.sku.toUpperCase();
      if (isCorruptedOrDeletedTombstone(p)) {
        deletedSkus.add(cleanSku);
        mergedMap.delete(cleanSku);
      } else if (!deletedSkus.has(cleanSku)) {
        mergedMap.set(cleanSku, p);
      }
    }
  }

  // Tier 3: Durable Cloud KV (authoritative) via single-batch MGET query
  try {
    const deletedInKv = await callKV<string[]>(['SMEMBERS', 'custom_prod_deleted_skus']);
    if (Array.isArray(deletedInKv)) {
      for (const d of deletedInKv) {
        deletedSkus.add(d.toUpperCase());
        mergedMap.delete(d.toUpperCase());
      }
    }

    const cloudSkus = await callKV<string[]>(['SMEMBERS', 'custom_prod_skus']);
    if (Array.isArray(cloudSkus) && cloudSkus.length > 0) {
      const validSkus = cloudSkus
        .map((s) => s.toUpperCase())
        .filter((sku) => !deletedSkus.has(sku));

      if (validSkus.length > 0) {
        // High-performance single-batch MGET
        const keys = validSkus.map((sku) => `custom_prod:${sku}`);
        const rawResults = await callKV<(string | null)[]>(['MGET', ...keys]);

        if (Array.isArray(rawResults)) {
          for (let i = 0; i < rawResults.length; i++) {
            const raw = rawResults[i];
            if (raw && typeof raw === 'string') {
              try {
                const parsed = JSON.parse(raw);
                if (parsed && parsed.sku) {
                  mergedMap.set(parsed.sku.toUpperCase(), parsed);
                }
              } catch {
                // ignore malformed entry
              }
            }
          }
        }
      }
    }
  } catch (kvErr) {
    console.warn('[CustomStore] Cloud KV read notice:', kvErr);
  }

  // Emit explicit tombstones for deleted SKUs so store.ts purges them from storeState.productsList
  const tombstones: DurableProduct[] = [];
  for (const del of deletedSkus) {
    mergedMap.delete(del);
    tombstones.push({
      id: del,
      sku: del,
      slug: del.toLowerCase(),
      isActive: false,
      isDeleted: true,
    } as DurableProduct);
  }

  const result = [...Array.from(mergedMap.values()), ...tombstones];
  cachedDurableProducts = result;
  durableCacheExpiresAt = now + DURABLE_CACHE_TTL_MS;
  return result;
}

/**
 * Direct targeted lookup by slug without loading the entire custom catalog
 * Real-time authoritative for product page instant updates and image replacements.
 */
export async function getCustomProductBySlugDurable(slug: string): Promise<DurableProduct | null> {
  const clean = slug.toLowerCase().trim();

  // 1. Direct single KV lookup (authoritative real-time, ~15ms)
  try {
    const sku = await callKV<string>(['GET', `custom_prod_slug:${clean}`]);
    if (sku && typeof sku === 'string') {
      const raw = await callKV<string>(['GET', `custom_prod:${sku.toUpperCase()}`]);
      if (raw && typeof raw === 'string') {
        const parsed = JSON.parse(raw);
        if (parsed && !parsed.isDeleted) return parsed;
      }
    }
  } catch {
    // fallback
  }

  // 2. Fast in-memory cache check
  if (cachedDurableProducts) {
    const found = cachedDurableProducts.find(
      (p) => Boolean(p) && String(p.slug ?? '').toLowerCase() === clean && !p.isDeleted
    );
    if (found) return found;
  }

  // 3. Fallback to full load
  const all = await loadDurableCustomProducts();
  return all.find((p) => Boolean(p) && String(p.slug ?? '').toLowerCase() === clean && !p.isDeleted) || null;
}

/**
 * Direct targeted lookup by ID or SKU without loading the entire custom catalog
 */
export async function getCustomProductByIdDurable(idOrSku: string): Promise<DurableProduct | null> {
  const clean = String(idOrSku ?? '').toLowerCase().trim();
  const cleanUpper = String(idOrSku ?? '').toUpperCase().trim();
  if (!clean) return null;

  // 1. Direct single KV lookup (authoritative real-time, ~15ms)
  try {
    let sku = await callKV<string>(['GET', `custom_prod_id:${clean}`]);
    if (!sku) {
      sku = cleanUpper;
    }
    if (sku && typeof sku === 'string') {
      const raw = await callKV<string>(['GET', `custom_prod:${sku.toUpperCase()}`]);
      if (raw && typeof raw === 'string') {
        const parsed = JSON.parse(raw);
        if (parsed && !parsed.isDeleted) return parsed;
      }
    }
  } catch {
    // fallback
  }

  // 2. Fast in-memory cache check
  if (cachedDurableProducts) {
    const found = cachedDurableProducts.find(
      (p) =>
        Boolean(p) &&
        (String(p.id ?? '').toLowerCase() === clean || String(p.sku ?? '').toUpperCase() === cleanUpper) &&
        !p.isDeleted
    );
    if (found) return found;
  }

  // 3. Fallback to full load
  const all = await loadDurableCustomProducts();
  return (
    all.find(
      (p) =>
        Boolean(p) &&
        (String(p.id ?? '').toLowerCase() === clean || String(p.sku ?? '').toUpperCase() === cleanUpper) &&
        !p.isDeleted
    ) || null
  );
}

/**
 * Check if a product SKU is marked as deleted in Cloud KV
 */
export async function isProductDeletedDurable(sku: string): Promise<boolean> {
  try {
    const isMember = await callKV<number>(['SISMEMBER', 'custom_prod_deleted_skus', sku.toUpperCase()]);
    return isMember === 1;
  } catch {
    return false;
  }
}

/**
 * Get current durable catalog version to coordinate cross-lambda synchronization
 */
export async function getCustomVersionDurable(): Promise<string> {
  try {
    const v = await callKV<string>(['GET', 'custom_prod_version']);
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}
