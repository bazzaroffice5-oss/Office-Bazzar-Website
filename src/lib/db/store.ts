import { devLog, devWarn } from '@/lib/logger';
import { cache } from 'react';
import {
  Product,
  Category,
  Brand,
  Coupon,
  Order,
  BulkRFQ,
  FilterParams,
  OrderStatus,
  Quotation,
  QuotationItem,
  QuotationStatus,
  NotificationLog,
} from '@/types';
import {
  CATEGORIES,
  BRANDS,
  INITIAL_PRODUCTS,
  COUPONS,
  resolveMainCategory,
  NINE_SUBCATEGORIES,
  ALL_SUBCATEGORIES,
  CATEGORY_MAP,
  isProductInSubcategory,
} from '@/lib/data/catalog';

// Re-export catalog definitions cleanly for backward compatibility across consumers
export {
  CATEGORIES,
  BRANDS,
  INITIAL_PRODUCTS,
  COUPONS,
  resolveMainCategory,
  NINE_SUBCATEGORIES,
  ALL_SUBCATEGORIES,
  CATEGORY_MAP,
  isProductInSubcategory,
};
import { getProductsFromZoho, getCachedProductBySlug, getCachedProductById, isZohoCacheSynced, getZohoDeletedSkus, recordZohoDeletedSku, isSkuOrIdDeleted, sanitizeProductOverride, updateProductInLiveCache } from '@/lib/zoho/products';
import {
  getAllQuotationsFromZoho,
  getQuoteByReferenceFromZoho,
  getCustomerQuotationsFromZoho,
} from '@/lib/zoho/quotes';
import { syncOrderToZohoSalesOrder, updateZohoSalesOrderStatus } from '@/lib/zoho/orders';
import { syncBulkRfqToZohoLead } from '@/lib/zoho/crm';
import {
  saveCustomProductDurable,
  loadDurableCustomProducts,
  getCustomProductBySlugDurable,
  getCustomProductByIdDurable,
  isProductDeletedDurable,
  getCustomVersionDurable,
} from '@/lib/products/custom-store';
import {
  saveDurableProductOverride,
  deleteDurableProductOverride,
  getDurableProductState,
  getDurableQuotationById,
} from '@/lib/durable-store';
import {
  isBoilerplateProductDescription,
  buildSimpleProductDescription,
  cleanProductName,
  isGenericSpecPlaceholder,
  getStandardizedProductSpecs,
  isValidProductImageUrl,
  normalizeProductImageUrl,
  prioritizeCloudinaryImages,
  normalizePackSize,
} from '@/lib/utils/image';

function extractValidStoreImages(raw: Partial<Product> | null | undefined): string[] {
  if (!raw || typeof raw !== 'object') return [];
  const candidates: unknown[] = [];
  if (Array.isArray(raw.images)) candidates.push(...raw.images);
  if ((raw as any).imageUrl) candidates.push((raw as any).imageUrl);
  if ((raw as any).image) candidates.push((raw as any).image);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of candidates) {
    if (typeof item !== 'string') continue;
    const norm = normalizeProductImageUrl(item);
    if (!norm || !isValidProductImageUrl(norm) || norm.includes('placeholder-product.svg') || norm.startsWith('blob:')) {
      continue;
    }
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

function getMaxStoreCloudinaryVersion(urls: string[]): number {
  let maxV = 0;
  for (const u of urls) {
    const m = u.match(/res\.cloudinary\.com\/[^/]+\/image\/upload\/v(\d+)\//i);
    if (m?.[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxV) maxV = n;
    }
  }
  return maxV;
}

function mergeValidStoreImages(
  existing: Partial<Product> | null | undefined,
  incoming: Partial<Product> | null | undefined,
  preferIncomingAuthoritative = false
): string[] {
  const existingValid = prioritizeCloudinaryImages(extractValidStoreImages(existing));
  const incomingValid = prioritizeCloudinaryImages(extractValidStoreImages(incoming));
  if (incomingValid.length === 0) return existingValid;
  if (existingValid.length === 0) return incomingValid;

  const existingHasCloudinary = existingValid.some((u) => u.includes('res.cloudinary.com'));
  const incomingHasCloudinary = incomingValid.some((u) => u.includes('res.cloudinary.com'));

  // Authoritative local disk / explicit admin saves always win when they carry a valid image
  if (preferIncomingAuthoritative) {
    if (existingHasCloudinary && !incomingHasCloudinary && incomingValid.every((u) => !/^https?:\/\//i.test(u))) {
      return existingValid;
    }
    return incomingValid;
  }

  const existingTs = existing?.updatedAt ? Date.parse(String(existing.updatedAt)) : 0;
  const incomingTs = incoming?.updatedAt ? Date.parse(String(incoming.updatedAt)) : 0;
  const validExistingTs = Number.isFinite(existingTs) ? existingTs : 0;
  const validIncomingTs = Number.isFinite(incomingTs) ? incomingTs : 0;
  const incomingExplicitlyNewer = validIncomingTs > 0 && validExistingTs > 0 && validIncomingTs > validExistingTs;
  const incomingOlderOrMissing = validExistingTs > 0 && (validIncomingTs === 0 || validIncomingTs < validExistingTs);
  const timestampsEqualOrMissing = validExistingTs === 0 || validIncomingTs === 0 || validIncomingTs === validExistingTs;

  const existingHasDurableRemote = existingValid.some((u) => /^https?:\/\//i.test(u));
  const incomingHasDurableRemote = incomingValid.some((u) => /^https?:\/\//i.test(u));
  const existingVer = getMaxStoreCloudinaryVersion(existingValid);
  const incomingVer = getMaxStoreCloudinaryVersion(incomingValid);

  // Strict Cloudinary precedence: never downgrade a live Cloudinary URL to a local/legacy asset
  if (existingHasCloudinary && !incomingHasCloudinary && !incomingHasDurableRemote) {
    return existingValid;
  }
  if (!existingHasCloudinary && incomingHasCloudinary) {
    return incomingValid;
  }

  // Never let an older or undated incoming payload roll back a newer timestamped record
  if (incomingOlderOrMissing) {
    if (existingHasCloudinary && incomingHasCloudinary && incomingVer > existingVer) {
      return incomingValid;
    }
    return existingValid;
  }

  // Never let a local/legacy path downgrade a durable external HTTPS URL (Cloudinary, ImageKit, CDN) unless incoming is strictly newer
  if (existingHasDurableRemote && !incomingHasDurableRemote && !incomingExplicitlyNewer) {
    return existingValid;
  }
  if (existingHasCloudinary && incomingHasCloudinary && !incomingExplicitlyNewer) {
    if (existingVer > incomingVer) {
      return existingValid;
    }
    if (timestampsEqualOrMissing && incomingVer > existingVer) {
      return incomingValid;
    }
    if (existingVer >= incomingVer && existingVer > 0) {
      return existingValid;
    }
  }
  return incomingValid;
}

// Shared store state attached to globalThis to prevent process/worker boundary divergence in Next.js
interface GlobalStoreState {
  productsList: Product[];
  ordersList: Order[];
  bulkRFQsList: BulkRFQ[];
  quotationsList: Quotation[];
  quotationCounter: number;
  notificationLogsList: NotificationLog[];
}

function loadCustomProductsFromDisk(): Array<Product & { isDeleted?: boolean }> {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      const pathsToCheck = [
        path.join(process.cwd(), 'src', 'lib', 'data', 'custom_products.json'),
        path.resolve(process.cwd(), '..', 'Product-Added-Admin-Panel', 'src', 'lib', 'data', 'custom_products.json'),
      ];
      for (const filePath of pathsToCheck) {
        if (fs.existsSync(/*turbopackIgnore: true*/ filePath)) {
          const raw = fs.readFileSync(/*turbopackIgnore: true*/ filePath, 'utf-8');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) return parsed;
        }
      }
    } catch {
      // ignore
    }
  }
  return [];
}

function persistCustomProductsToDisk(products: Array<Product & { isDeleted?: boolean }>) {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      const filePath = path.join(process.cwd(), 'src', 'lib', 'data', 'custom_products.json');
      fs.writeFileSync(filePath, JSON.stringify(products, null, 2), 'utf-8');
    } catch {
      // ignore
    }
  }
}

const globalForStore = globalThis as unknown as {
  __officeBazzarStore?: GlobalStoreState;
};

function isTombstoneRecord(p: { isDeleted?: boolean; isActive?: boolean; name?: string }): boolean {
  return Boolean(p.isDeleted) || (p.isActive === false && (!p.name || !String(p.name).trim()));
}

const bootDeletedKeys = new Set<string>();

if (!globalForStore.__officeBazzarStore) {
  const diskProducts = loadCustomProductsFromDisk();
  const initialById = new Map<string, Product>();
  const initialBySku = new Set<string>();

  // 1. Collect all delete tombstones from disk first
  for (const p of diskProducts) {
    if (isTombstoneRecord(p)) {
      if (p.sku) bootDeletedKeys.add(p.sku.toUpperCase());
      if (p.id) bootDeletedKeys.add(p.id.toUpperCase());
      if (p.slug) bootDeletedKeys.add(p.slug.toUpperCase());
    }
  }

  // 2. Load non-deleted custom products
  for (const p of diskProducts) {
    if (isTombstoneRecord(p)) continue;
    const sUpper = p.sku ? p.sku.toUpperCase() : '';
    if (sUpper && bootDeletedKeys.has(sUpper)) continue;
    if (p.id && bootDeletedKeys.has(p.id.toUpperCase())) continue;
    initialById.set(p.id, p);
    if (sUpper) initialBySku.add(sUpper);
  }

  // 3. Load baseline catalog excluding any tombstoned or overridden items
  for (const p of INITIAL_PRODUCTS) {
    const sUpper = p.sku ? p.sku.toUpperCase() : '';
    if (
      (sUpper && bootDeletedKeys.has(sUpper)) ||
      (p.id && bootDeletedKeys.has(p.id.toUpperCase())) ||
      (p.slug && bootDeletedKeys.has(p.slug.toUpperCase()))
    ) {
      continue;
    }
    if (!initialById.has(p.id) && (!sUpper || !initialBySku.has(sUpper))) {
      initialById.set(p.id, p);
      if (sUpper) initialBySku.add(sUpper);
    }
  }

  globalForStore.__officeBazzarStore = {
    productsList: Array.from(initialById.values()),
    ordersList: [],
    bulkRFQsList: [],
    quotationsList: [],
    quotationCounter: 1,
    notificationLogsList: [],
  };
}

const storeState = globalForStore.__officeBazzarStore;
let productsList: Product[] = storeState.productsList;
const ordersList: Order[] = storeState.ordersList;
const bulkRFQsList: BulkRFQ[] = storeState.bulkRFQsList;
const idempotencyStore = new Map<string, Order>();

// Quotation & Notification In-Memory & Durable State
let quotationCounter = storeState.quotationCounter;
const quotationsList: Quotation[] = storeState.quotationsList;
const quotationIdempotencyStore = new Map<string, Quotation>();
for (const q of quotationsList) {
  if (q.idempotencyKey) {
    quotationIdempotencyStore.set(q.idempotencyKey, q);
  }
}
const notificationLogsList: NotificationLog[] = storeState.notificationLogsList;

let lastSyncCustomTime = 0;
let lastKnownCustomVersion = '';
let inflightSyncCustomPromise: Promise<void> | null = null;
const SYNC_CUSTOM_THROTTLE_MS = 10 * 60 * 1000; // 10-minute throttle to minimize Fluid CPU & origin transfers

// Module-level TTL memoization for read-only active catalog pool & filter aggregations
const CATALOG_MEMO_TTL_MS = 5 * 60 * 1000; // 5 minutes
const LOCAL_MUTATION_WINDOW_MS = 2 * 60 * 1000; // 2 minutes: serve updated in-memory catalog immediately after Publish/Add/Delete
let memoizedActivePool: { products: Product[]; fetchedAt: number } | null = null;
let memoizedFilterMetadata: { data: CatalogFilterMetadata; fetchedAt: number } | null = null;
let localMutationAuthoritativeUntil = 0;
const localDeletedKeys = new Set<string>(bootDeletedKeys);
const localPublishOverrides = new Map<string, 'published' | 'draft' | 'unpublished'>();

// Legacy & dynamic slug/PID alias registry so renamed or Google-indexed legacy URLs never 404
const LEGACY_PRODUCT_ALIASES: Record<string, string> = {
  'pid-2005016299': 'kent-ks-12-lamination-machine',
  '2005016299': 'kent-ks-12-lamination-machine',
  'kent-kl320-lamination-machine': 'kent-ks-12-lamination-machine',
  'kent-kl320-lamination': 'kent-ks-12-lamination-machine',
  'kent-kl-320-lamination-machine': 'kent-ks-12-lamination-machine',
  'kent-ks12-lamination-machine': 'kent-ks-12-lamination-machine',
};
const dynamicSlugAliasMap = new Map<string, string>();

const SLUG_STOP_WORDS = new Set([
  'buy', 'online', 'wholesale', 'bulk', 'price', 'india', 'chennai', 'best',
  'corporate', 'b2b', 'for', 'with', 'and', 'the', 'of', 'in', 'pid', 'product', 'products',
]);

function extractSlugTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/pid-\d+/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !SLUG_STOP_WORDS.has(t) && !/^\d{6,}$/.test(t));
}

function findBestFuzzyProductMatch(rawSlug: string, pool: Product[], isEligible: (p: Product) => boolean): Product | null {
  const queryTokens = extractSlugTokens(rawSlug);
  if (queryTokens.length < 2) return null;

  let bestProduct: Product | null = null;
  let bestScore = 0;

  for (const p of pool) {
    if (!isEligible(p)) continue;
    const candidateTokens = new Set(extractSlugTokens(`${p.slug || ''} ${p.name || ''} ${p.brandName || ''} ${p.sku || ''}`));
    if (candidateTokens.size === 0) continue;

    let overlap = 0;
    for (const qt of queryTokens) {
      if (candidateTokens.has(qt)) {
        overlap++;
      } else if (qt.length >= 4) {
        for (const ct of candidateTokens) {
          if (ct.length >= 4 && (ct.startsWith(qt.slice(0, 5)) || qt.startsWith(ct.slice(0, 5)))) {
            overlap += 0.75;
            break;
          }
        }
      }
    }

    const queryCoverage = overlap / queryTokens.length;
    if (overlap >= 2 && queryCoverage >= 0.55) {
      const score = overlap * 10 + queryCoverage * 5;
      if (score > bestScore) {
        bestScore = score;
        bestProduct = p;
      }
    }
  }

  return bestProduct;
}

function isLocallyDeleted(p: { id?: string; sku?: string; slug?: string }): boolean {
  if (localDeletedKeys.size === 0) return false;
  return Boolean(
    (p.sku && localDeletedKeys.has(p.sku.toUpperCase())) ||
    (p.id && localDeletedKeys.has(p.id.toUpperCase())) ||
    (p.slug && localDeletedKeys.has(p.slug.toUpperCase()))
  );
}

export function invalidateCatalogCaches() {
  memoizedActivePool = null;
  memoizedFilterMetadata = null;
  lastSyncCustomTime = 0;
}

function invalidateCatalogMemoCaches() {
  memoizedActivePool = null;
  memoizedFilterMetadata = null;
}

function normalizeProductSlug(raw: string): string {
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)+/g, '');
}

function mergeProductSpecifications(
  baseSpecs?: Record<string, string | number>,
  overrideSpecs?: Record<string, string | number>,
  productContext?: {
    name?: string;
    brandName?: string;
    categoryId?: string;
    categoryName?: string;
    packSize?: string;
    description?: string | null;
  }
): Record<string, string> {
  const merged: Record<string, string> = {};
  if (baseSpecs && typeof baseSpecs === 'object') {
    for (const [k, v] of Object.entries(baseSpecs)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        merged[k] = String(v).trim();
      }
    }
  }
  if (overrideSpecs && typeof overrideSpecs === 'object') {
    for (const [k, v] of Object.entries(overrideSpecs)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        const nextVal = String(v).trim();
        const existingVal = merged[k];
        // Never let a stale generic placeholder overwrite a concrete product-specific value
        if (existingVal && !isGenericSpecPlaceholder(existingVal) && isGenericSpecPlaceholder(nextVal)) {
          continue;
        }
        merged[k] = nextVal;
      }
    }
  }

  // Re-derive any missing or generic standardized spec from the updated product context
  // without wiping explicit non-generic Admin-saved specifications.
  if (productContext) {
    const derived = getStandardizedProductSpecs({
      ...productContext,
      specifications: merged,
    });
    for (const key of [
      'Brand',
      'Model / Variant',
      'Material / Build',
      'Size / Capacity',
      'Pack Size / UOM',
    ] as const) {
      const current = merged[key];
      const next = derived[key];
      if (!current || isGenericSpecPlaceholder(current) || (key === 'Material / Build' && /\b\d+\s*(?:sheets?|pages?)\b/i.test(current))) {
        if (next) merged[key] = next;
      }
    }
  }

  return merged;
}

async function syncCustomProducts(force = false) {
  const now = Date.now();
  if (!force && now - lastSyncCustomTime < SYNC_CUSTOM_THROTTLE_MS && storeState.productsList.length > 0) {
    return;
  }
  if (!force && inflightSyncCustomPromise) {
    return inflightSyncCustomPromise;
  }

  const runSync = async () => {
    lastSyncCustomTime = Date.now();

  let remoteVersion = '';
  try {
    remoteVersion = await getCustomVersionDurable();
  } catch {
    // ignore
  }

  if (!force && remoteVersion && remoteVersion === lastKnownCustomVersion && storeState.productsList.length > 0) {
    return;
  }
  if (remoteVersion) {
    lastKnownCustomVersion = remoteVersion;
  }

  const disk = loadCustomProductsFromDisk();
  // Index authoritative disk overrides by SKU/ID so stale Cloudinary unpublishedSkus or Zoho Notes never revert explicit admin saves
  const diskByKey = new Map<string, Product & { isDeleted?: boolean }>();
  for (const d of disk) {
    if (d.sku) diskByKey.set(d.sku.toUpperCase(), d);
    if (d.id) diskByKey.set(d.id.toUpperCase(), d);
  }
  let durable: any[] = [];
  try {
    durable = await loadDurableCustomProducts(force);
  } catch {
    durable = [];
  }

  // 1. Apply Cloudinary raw JSON state store overlay FIRST (lower precedence than explicit local disk/in-memory admin saves)
  const cloudDeletedSet = new Set<string>();
  try {
    const cloudState = await getDurableProductState(force);
    if (cloudState && cloudState.products) {
      const deletedSet = new Set(cloudState.deletedSkus.map((s) => s.toUpperCase()));
      for (const ds of deletedSet) cloudDeletedSet.add(ds);
      const unpubSet = new Set(cloudState.unpublishedSkus.map((s) => s.toUpperCase()));

      for (const [skuKey, cp] of Object.entries(cloudState.products)) {
        if (!cp || typeof cp !== 'object') continue;
        const sUpper = (cp.sku || skuKey).toUpperCase();
        const idUpper = cp.id ? String(cp.id).toUpperCase() : '';
        if (deletedSet.has(sUpper) || localDeletedKeys.has(sUpper)) continue;

        const exIdx = storeState.productsList.findIndex(
          (p) => (Boolean(cp.id) && p.id === cp.id) || String(p?.sku ?? '').toUpperCase() === sUpper
        );
        const existingBaseline = exIdx !== -1 ? storeState.productsList[exIdx] : null;
        const sanitizedCp = sanitizeProductOverride(cp as Partial<Product>, existingBaseline);
        if (!sanitizedCp) continue;

        const explicitLocalOverride =
          localPublishOverrides.get(sUpper) ||
          (idUpper ? localPublishOverrides.get(idUpper) : undefined);
        const diskEntry = diskByKey.get(sUpper) || (idUpper ? diskByKey.get(idUpper) : undefined);

        const isUnpublished = explicitLocalOverride
          ? explicitLocalOverride !== 'published'
          : diskEntry && !diskEntry.isDeleted
            ? (diskEntry.publishStatus === 'unpublished' || diskEntry.publishStatus === 'draft' || (diskEntry.publishStatus !== 'published' && diskEntry.isActive === false))
            : (unpubSet.has(sUpper) ||
                (Boolean(idUpper) && unpubSet.has(idUpper)) ||
                sanitizedCp.publishStatus === 'unpublished' ||
                sanitizedCp.publishStatus === 'draft' ||
                (sanitizedCp.isActive === false &&
                  sanitizedCp.publishStatus !== 'published' &&
                  (sanitizedCp as any).status !== 'active'));

        const resolvedPublishStatus: 'published' | 'draft' | 'unpublished' =
          explicitLocalOverride ||
          (!isUnpublished
            ? 'published'
            : sanitizedCp.publishStatus === 'draft'
              ? 'draft'
              : 'unpublished');
        const resolved: Product = {
          ...(existingBaseline || {}),
          ...sanitizedCp,
          name: cleanProductName(sanitizedCp.name || existingBaseline?.name),
          sku: sUpper,
          isActive: resolvedPublishStatus === 'published',
          publishStatus: resolvedPublishStatus,
          status: resolvedPublishStatus === 'published' ? 'active' : resolvedPublishStatus,
        } as Product;

        if (exIdx !== -1) {
          const mergedImages = mergeValidStoreImages(storeState.productsList[exIdx], resolved);

        const mergedSpecs = mergeProductSpecifications(
          storeState.productsList[exIdx].specifications,
          resolved.specifications,
          {
            name: resolved.name || storeState.productsList[exIdx].name,
            brandName: resolved.brandName || storeState.productsList[exIdx].brandName,
            categoryId: resolved.categoryId || storeState.productsList[exIdx].categoryId,
            categoryName: resolved.categoryName || storeState.productsList[exIdx].categoryName,
            packSize: resolved.packSize || storeState.productsList[exIdx].packSize,
            description: resolved.description || storeState.productsList[exIdx].description,
          }
        );

        const canonicalZohoCat =
          resolveMainCategory(resolved.categoryId) ||
          resolveMainCategory(resolved.categoryName) ||
          resolveMainCategory(resolved.subcategoryId) ||
          resolveMainCategory(storeState.productsList[exIdx].categoryId) ||
          resolveMainCategory(storeState.productsList[exIdx].categoryName);

        storeState.productsList[exIdx] = {
            ...storeState.productsList[exIdx],
            ...resolved,
            ...(canonicalZohoCat ? { categoryId: canonicalZohoCat.id, categoryName: canonicalZohoCat.name } : {}),
            specifications: mergedSpecs,
            images: mergedImages,
            image: mergedImages[0] || '',
            imageUrl: mergedImages[0] || '',
          } as Product;
        } else {
          storeState.productsList.unshift(resolved);
        }
      }

      // Filter deleted from storeState
      if (deletedSet.size > 0) {
        storeState.productsList = storeState.productsList.filter(
          (p) => !deletedSet.has(p.sku.toUpperCase()) && (!p.id || !deletedSet.has(p.id.toUpperCase()))
        );
      }

      // Apply Cloudinary unpublished flags ONLY when no explicit local/disk publish status exists for this product
      if (unpubSet.size > 0) {
        for (const p of storeState.productsList) {
          const sUpper = p.sku.toUpperCase();
          const idUpper = p.id ? p.id.toUpperCase() : '';
          if (unpubSet.has(sUpper) || (idUpper && unpubSet.has(idUpper))) {
            const memOverride = localPublishOverrides.get(sUpper) || (idUpper ? localPublishOverrides.get(idUpper) : undefined);
            if (memOverride === 'published') continue;
            const diskEntry = diskByKey.get(sUpper) || (idUpper ? diskByKey.get(idUpper) : undefined);
            if (diskEntry && !diskEntry.isDeleted && (diskEntry.publishStatus === 'published' || diskEntry.isActive === true)) {
              continue;
            }
            p.isActive = false;
            (p as any).publishStatus = 'unpublished';
            (p as any).status = 'unpublished';
          }
        }
      }
    }
  } catch (cloudErr) {
    devWarn('[Store] Cloudinary state store sync notice:', cloudErr);
  }

  // 2. Apply durable (Cloud KV) next, then local disk (custom_products.json) LAST so explicit admin saves ALWAYS win
  const applyOverrideEntry = (dp: any, isAuthoritativeDisk: boolean) => {
    if (isTombstoneRecord(dp)) {
      const delSku = dp.sku ? String(dp.sku).toUpperCase() : '';
      const delId = dp.id ? String(dp.id).toUpperCase() : '';
      const delSlug = dp.slug ? String(dp.slug).toUpperCase() : '';
      if (delSku) localDeletedKeys.add(delSku);
      if (delId) localDeletedKeys.add(delId);
      if (delSlug) localDeletedKeys.add(delSlug);
      storeState.productsList = storeState.productsList.filter(
        (p) =>
          (!delId || p.id.toUpperCase() !== delId) &&
          (!delSku || p.sku.toUpperCase() !== delSku) &&
          (!delSlug || (p.slug || '').toUpperCase() !== delSlug)
      );
      return;
    }
    const idx = storeState.productsList.findIndex(
      (p) =>
        (Boolean(dp.id) && p.id === dp.id) ||
        (Boolean(dp.sku) && p.sku.toUpperCase() === dp.sku.toUpperCase())
    );
    const existingEntry = idx !== -1 ? storeState.productsList[idx] : null;
    const sanitizedDp = sanitizeProductOverride(dp, existingEntry);
    if (!sanitizedDp) return;

    const sUpper = (sanitizedDp.sku || existingEntry?.sku || '').toUpperCase();
    const idUpper = (sanitizedDp.id || existingEntry?.id || '').toUpperCase();
    const slugUpper = (sanitizedDp.slug || existingEntry?.slug || '').toUpperCase();

    // Never resurrect a SKU/ID/slug that was tombstoned in Cloudinary durable state or local deletions
    if (
      (sUpper && (cloudDeletedSet.has(sUpper) || localDeletedKeys.has(sUpper))) ||
      (idUpper && (cloudDeletedSet.has(idUpper) || localDeletedKeys.has(idUpper))) ||
      (slugUpper && (cloudDeletedSet.has(slugUpper) || localDeletedKeys.has(slugUpper)))
    ) {
      return;
    }
    const memOverride =
      (sUpper ? localPublishOverrides.get(sUpper) : undefined) ||
      (idUpper ? localPublishOverrides.get(idUpper) : undefined);

    const dpPublishStatus: 'published' | 'draft' | 'unpublished' =
      memOverride ||
      (sanitizedDp.publishStatus === 'published' || sanitizedDp.publishStatus === 'unpublished' || sanitizedDp.publishStatus === 'draft'
        ? sanitizedDp.publishStatus
        : sanitizedDp.isActive === false
          ? 'unpublished'
          : 'published');
    const dpIsActive = dpPublishStatus === 'published';

    if (idx !== -1 && existingEntry) {
      // For non-disk KV entries, do not overwrite a strictly newer existing entry; disk entries are always authoritative
      if (!isAuthoritativeDisk) {
        const existingTs = existingEntry.updatedAt ? Date.parse(existingEntry.updatedAt) : 0;
        const incomingTs = sanitizedDp.updatedAt ? Date.parse(sanitizedDp.updatedAt) : 0;
        if (existingTs > 0 && incomingTs > 0 && existingTs > incomingTs) {
          return;
        }
      }

      const mergedImages = mergeValidStoreImages(existingEntry, sanitizedDp, isAuthoritativeDisk);

      const mergedSpecs = mergeProductSpecifications(
        existingEntry.specifications,
        sanitizedDp.specifications,
        {
          name: cleanProductName(sanitizedDp.name || existingEntry.name),
          brandName: sanitizedDp.brandName || existingEntry.brandName,
          categoryId: sanitizedDp.categoryId || existingEntry.categoryId,
          categoryName: sanitizedDp.categoryName || existingEntry.categoryName,
          packSize: sanitizedDp.packSize || existingEntry.packSize,
          description: sanitizedDp.description || existingEntry.description,
        }
      );

      const canonicalDiskCat =
        resolveMainCategory(sanitizedDp.categoryId) ||
        resolveMainCategory(sanitizedDp.categoryName) ||
        resolveMainCategory(sanitizedDp.subcategoryId) ||
        resolveMainCategory(existingEntry.categoryId) ||
        resolveMainCategory(existingEntry.categoryName);

      storeState.productsList[idx] = {
        ...existingEntry,
        ...sanitizedDp,
        ...(canonicalDiskCat ? { categoryId: canonicalDiskCat.id, categoryName: canonicalDiskCat.name } : {}),
        name: cleanProductName(sanitizedDp.name || existingEntry.name),
        specifications: mergedSpecs,
        isActive: dpIsActive,
        publishStatus: dpPublishStatus,
        status: dpIsActive ? 'active' : dpPublishStatus,
        images: mergedImages,
        image: mergedImages[0] || '',
        imageUrl: mergedImages[0] || '',
      } as Product;
      if (isAuthoritativeDisk) {
        updateProductInLiveCache(storeState.productsList[idx]);
      }
    } else {
      const normalizedNewImages = extractValidStoreImages(sanitizedDp);
      const insertedProduct = {
        ...sanitizedDp,
        name: cleanProductName(sanitizedDp.name),
        isActive: dpIsActive,
        publishStatus: dpPublishStatus,
        status: dpIsActive ? 'active' : dpPublishStatus,
        images: normalizedNewImages,
        image: normalizedNewImages[0] || '',
        imageUrl: normalizedNewImages[0] || '',
      } as Product;
      storeState.productsList.unshift(insertedProduct);
      if (isAuthoritativeDisk) {
        updateProductInLiveCache(insertedProduct);
      }
    }
  };

  for (const dp of durable) {
    applyOverrideEntry(dp, false);
  }
  for (const dp of disk) {
    applyOverrideEntry(dp, true);
  }

  // 3. Final pass: enforce explicit in-memory admin publish overrides unconditionally
  if (localPublishOverrides.size > 0) {
    for (const p of storeState.productsList) {
      const sUpper = p.sku.toUpperCase();
      const idUpper = p.id ? p.id.toUpperCase() : '';
      const memOverride = localPublishOverrides.get(sUpper) || (idUpper ? localPublishOverrides.get(idUpper) : undefined);
      if (memOverride) {
        p.isActive = memOverride === 'published';
        (p as any).publishStatus = memOverride;
        (p as any).status = memOverride === 'published' ? 'active' : memOverride;
      }
    }
  }

  productsList = storeState.productsList;
  };

  inflightSyncCustomPromise = runSync().finally(() => {
    inflightSyncCustomPromise = null;
  });
  return inflightSyncCustomPromise;
}

/**
 * Returns the memoized, deterministically relevance-sorted active product pool.
 * Uses safe try/catch fallbacks so Zoho/Cloudinary/KV degradation never throws 500s.
 */
async function getMemoizedActiveProductPool(): Promise<Product[]> {
  const now = Date.now();
  if (memoizedActivePool && now - memoizedActivePool.fetchedAt < CATALOG_MEMO_TTL_MS) {
    return memoizedActivePool.products;
  }

  // Fast path: immediately after a Publish/Add/Delete, serve directly from the updated authoritative
  // in-memory storeState without triggering a slow 30-60s Zoho/KV/Cloudinary remote re-sync.
  const useFastLocalPool = storeState.productsList.length > 0 && now < localMutationAuthoritativeUntil;

  let deletedSkus = new Set<string>();
  if (!useFastLocalPool) {
    let refreshedFromZoho = false;
    try {
      const zohoProducts = await getProductsFromZoho();
      if (zohoProducts && zohoProducts.length > 0) {
        storeState.productsList = zohoProducts;
        refreshedFromZoho = true;
      }
    } catch (err) {
      devWarn('[Store] Non-blocking Zoho catalog fallback:', err instanceof Error ? err.message : err);
    }

    try {
      // Always re-apply authoritative custom/KV/Cloudinary overrides whenever Zoho refreshed productsList
      await syncCustomProducts(refreshedFromZoho);
    } catch (err) {
      devWarn('[Store] Non-blocking custom product sync fallback:', err instanceof Error ? err.message : err);
    }

    try {
      deletedSkus = await getZohoDeletedSkus();
    } catch {
      deletedSkus = new Set<string>();
    }
  }

  const active = storeState.productsList
    .filter(
      (p) =>
        p.isActive !== false &&
        !(p as any).isDeleted &&
        !isLocallyDeleted(p) &&
        !deletedSkus.has(p.sku.toUpperCase()) &&
        (!p.id || !deletedSkus.has(p.id.toUpperCase())) &&
        (!p.slug || !deletedSkus.has(p.slug.toUpperCase()))
    )
    .map((p) => {
      const cleanedName = cleanProductName(p.name);
      const normalizedPack = normalizePackSize(p.packSize);
      const descContext = {
        name: cleanedName,
        brandName: p.brandName,
        categoryName: p.categoryName,
        subcategoryName: p.subcategoryName,
        packSize: normalizedPack,
      };
      const nextDesc = isBoilerplateProductDescription(p.description, descContext)
        ? buildSimpleProductDescription(descContext)
        : p.description;
      return cleanedName !== p.name || nextDesc !== p.description || normalizedPack !== p.packSize
        ? {
            ...p,
            name: cleanedName,
            packSize: normalizedPack,
            description: nextDesc,
          }
        : p;
    });

  // Pre-sort once by deterministic relevance + SKU tie-breaker
  active.sort((a, b) => {
    if (a.bestseller && !b.bestseller) return -1;
    if (!a.bestseller && b.bestseller) return 1;
    if (a.featured && !b.featured) return -1;
    if (!a.featured && b.featured) return 1;
    const ratingDiff = (b.rating ?? 0) - (a.rating ?? 0);
    if (ratingDiff !== 0) return ratingDiff;
    return a.sku.localeCompare(b.sku);
  });

  memoizedActivePool = { products: active, fetchedAt: Date.now() };
  return active;
}

// ----------------------------------------------------------------------
// PRODUCT CATALOG METHODS (Primary Database: Zoho CRM Products Module)
// ----------------------------------------------------------------------

export async function getProducts(filters?: FilterParams): Promise<{ products: Product[]; total: number }> {
  const activePool = await getMemoizedActiveProductPool();
  const hasFilters = Boolean(
    filters?.query ||
      filters?.category ||
      filters?.subcategory ||
      filters?.brand ||
      filters?.minPrice !== undefined ||
      filters?.maxPrice !== undefined ||
      filters?.inStockOnly
  );
  const activeSort = filters?.sortBy || 'relevance';

  // Fast path: default relevance sort with no filters -> zero cloning, zero re-sorting across 1,948 products
  if (!hasFilters && activeSort === 'relevance') {
    const total = activePool.length;
    const page = Math.max(1, filters?.page || 1);
    const limit = Math.max(1, Math.min(filters?.limit ?? 50, 5000));
    const startIndex = (page - 1) * limit;
    return { products: activePool.slice(startIndex, startIndex + limit), total };
  }

  let result = hasFilters ? activePool : [...activePool];

  if (filters?.query) {
    const q = filters.query.toLowerCase().trim();
    result = result.filter(
      (p) =>
        String(p.name ?? '').toLowerCase().includes(q) ||
        String(p.sku ?? '').toLowerCase().includes(q) ||
        String(p.brandName ?? '').toLowerCase().includes(q) ||
        String(p.categoryName ?? '').toLowerCase().includes(q) ||
        String(p.subcategoryName ?? '').toLowerCase().includes(q) ||
        p.tags?.some((t) => String(t ?? '').toLowerCase().includes(q)) ||
        String(p.description ?? '').toLowerCase().includes(q)
    );
  }

  if (filters?.category) {
    const resolvedCat = resolveMainCategory(filters.category);
    if (resolvedCat) {
      result = result.filter((p) => {
        const pMain = resolveMainCategory(p.categoryId) || resolveMainCategory(p.subcategoryId) || resolveMainCategory(p.categoryName);
        if (pMain) {
          return pMain.id === resolvedCat.id || pMain.slug === resolvedCat.slug;
        }
        if (p.categoryId === resolvedCat.id || p.categoryId === resolvedCat.slug) return true;
        if (p.categoryName?.toLowerCase() === resolvedCat.name.toLowerCase()) return true;
        const mapped = CATEGORY_MAP[p.subcategoryId || ''] || CATEGORY_MAP[p.categoryId || ''];
        if (mapped && (mapped.mainId === resolvedCat.id || mapped.mainSlug === resolvedCat.slug)) {
          return true;
        }
        return false;
      });
    } else {
      const catLower = filters.category.toLowerCase().trim();
      result = result.filter((p) => {
        const pMain = resolveMainCategory(p.categoryId) || resolveMainCategory(p.subcategoryId) || resolveMainCategory(p.categoryName);
        if (pMain && (pMain.id === catLower || pMain.slug === catLower || pMain.name.toLowerCase() === catLower)) {
          return true;
        }
        return (
          p.categoryId?.toLowerCase() === catLower ||
          p.categoryName.toLowerCase().includes(catLower) ||
          p.subcategoryId?.toLowerCase() === catLower
        );
      });
    }
  }

  if (filters?.subcategory) {
    result = result.filter((p) => isProductInSubcategory(p, filters.subcategory!));
  }

  if (filters?.brand) {
    const bSlug = filters.brand.toLowerCase();
    result = result.filter(
      (p) =>
        p.brandId?.toLowerCase() === bSlug ||
        p.brandName?.toLowerCase() === bSlug ||
        p.brandName?.toLowerCase().replace(/\s+/g, '-') === bSlug
    );
  }

  if (filters?.minPrice !== undefined) {
    result = result.filter((p) => (p.price ?? 0) >= filters.minPrice!);
  }

  if (filters?.maxPrice !== undefined) {
    result = result.filter((p) => (p.price ?? 0) <= filters.maxPrice!);
  }

  if (filters?.inStockOnly) {
    result = result.filter((p) => (p.stockQuantity ?? 0) > 0);
  }

  // Always apply deterministic sorting with SKU tie-breaker (skip re-sort for 'relevance' since activePool is pre-sorted)
  switch (activeSort) {
    case 'price_asc':
    case 'price-low':
      result = [...result].sort((a, b) => {
        const diff = (a.price ?? 0) - (b.price ?? 0);
        if (diff !== 0) return diff;
        return a.sku.localeCompare(b.sku);
      });
      break;
    case 'price_desc':
    case 'price-high':
      result = [...result].sort((a, b) => {
        const diff = (b.price ?? 0) - (a.price ?? 0);
        if (diff !== 0) return diff;
        return a.sku.localeCompare(b.sku);
      });
      break;
    case 'rating':
      result = [...result].sort((a, b) => {
        const diff = (b.rating ?? 0) - (a.rating ?? 0);
        if (diff !== 0) return diff;
        return a.sku.localeCompare(b.sku);
      });
      break;
    case 'name':
      result = [...result].sort((a, b) => {
        const diff = a.name.localeCompare(b.name);
        if (diff !== 0) return diff;
        return a.sku.localeCompare(b.sku);
      });
      break;
    case 'newest':
      result = [...result].sort((a, b) => {
        const diff = b.id.localeCompare(a.id);
        if (diff !== 0) return diff;
        return a.sku.localeCompare(b.sku);
      });
      break;
    case 'relevance':
    default:
      // Already deterministically sorted in getMemoizedActiveProductPool()
      break;
  }

  const total = result.length;
  const page = Math.max(1, filters?.page || 1);
  const limit = Math.max(1, Math.min(filters?.limit ?? 50, 5000));
  const startIndex = (page - 1) * limit;
  const paginated = result.slice(startIndex, startIndex + limit);

  return { products: paginated, total };
}

export interface CatalogFilterMetadata {
  categoryCounts: Record<string, number>;
  subcategoryCounts: Record<string, number>;
  brandCounts: Record<string, number>;
  availableBrands: { id: string; name: string }[];
  totalActiveProducts: number;
}

export const getCatalogFilterMetadata = cache(async (): Promise<CatalogFilterMetadata> => {
  const now = Date.now();
  if (memoizedFilterMetadata && now - memoizedFilterMetadata.fetchedAt < CATALOG_MEMO_TTL_MS) {
    return memoizedFilterMetadata.data;
  }

  const pool = await getMemoizedActiveProductPool();

  const brandMap = new Map<string, { id: string; name: string }>();
  BRANDS.forEach((b) => {
    brandMap.set(b.id, { id: b.id, name: b.name });
  });

  const categoryCounts: Record<string, number> = {};
  const brandCounts: Record<string, number> = {};

  pool.forEach((p) => {
    const mainCat = resolveMainCategory(p.categoryId) || resolveMainCategory(p.subcategoryId) || resolveMainCategory(p.categoryName);
    if (mainCat) {
      categoryCounts[mainCat.id] = (categoryCounts[mainCat.id] || 0) + 1;
      categoryCounts[mainCat.slug] = categoryCounts[mainCat.id];
    } else if (p.categoryId) {
      categoryCounts[p.categoryId] = (categoryCounts[p.categoryId] || 0) + 1;
    }
    const bId = p.brandId || p.brandName?.toLowerCase().replace(/\s+/g, '-');
    if (bId) {
      brandCounts[bId] = (brandCounts[bId] || 0) + 1;
    }
    if (p.brandName) {
      const id = p.brandId || p.brandName.toLowerCase().replace(/\s+/g, '-');
      if (!brandMap.has(id)) {
        brandMap.set(id, { id, name: p.brandName });
      }
    }
  });

  const subcategoryCounts: Record<string, number> = {};
  ALL_SUBCATEGORIES.forEach((s) => {
    const count = pool.filter((p) => isProductInSubcategory(p, s.slug)).length;
    subcategoryCounts[s.slug] = count;
    subcategoryCounts[s.id] = count;
  });

  const availableBrands = Array.from(brandMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  const metadata: CatalogFilterMetadata = {
    categoryCounts,
    subcategoryCounts,
    brandCounts,
    availableBrands,
    totalActiveProducts: pool.length,
  };

  memoizedFilterMetadata = { data: metadata, fetchedAt: Date.now() };
  return metadata;
});

async function ensureCatalogSynced(force = false): Promise<Product[]> {
  if (force || !isZohoCacheSynced()) {
    const products = await getProductsFromZoho(force);
    if (products && products.length > 0) {
      storeState.productsList = products;
    }
  }
  return storeState.productsList;
}

export async function getAdminProducts(): Promise<Product[]> {
  const products = await getProductsFromZoho(true);
  const pool = products && products.length > 0 ? products : [...storeState.productsList];
  const deletedSkus = await getZohoDeletedSkus();
  return pool.filter(
    (p) =>
      !(p as any).isDeleted &&
      !deletedSkus.has(p.sku.toUpperCase()) &&
      (!p.id || !deletedSkus.has(p.id.toUpperCase())) &&
      (!p.slug || !deletedSkus.has(p.slug.toUpperCase()))
  );
}

export const getProductBySlug = cache(async (slug: string): Promise<Product | null> => {
  if (!slug) return null;
  let decoded = slug;
  try {
    decoded = decodeURIComponent(slug);
  } catch {}
  const rawLower = decoded.toLowerCase().trim();
  const strippedPid = rawLower.replace(/(?:\/|-)?pid-[a-z0-9_-]+$/i, '').trim() || rawLower;
  const aliasedSlug =
    dynamicSlugAliasMap.get(rawLower) ||
    dynamicSlugAliasMap.get(strippedPid) ||
    LEGACY_PRODUCT_ALIASES[rawLower] ||
    LEGACY_PRODUCT_ALIASES[strippedPid] ||
    strippedPid;
  const cleanSlug = aliasedSlug.toLowerCase().trim();
  const normalizedTarget = normalizeProductSlug(cleanSlug);
  const deletedSkus = await getZohoDeletedSkus().catch(() => new Set<string>());
  if (deletedSkus.has(cleanSlug.toUpperCase())) return null;

  const isPublicActive = (p: Product): boolean =>
    p.isActive !== false &&
    !(p as any).isDeleted &&
    p.publishStatus !== 'draft' &&
    p.publishStatus !== 'unpublished' &&
    !deletedSkus.has(p.sku.toUpperCase()) &&
    (!p.id || !deletedSkus.has(p.id.toUpperCase())) &&
    (!p.slug || !deletedSkus.has(p.slug.toUpperCase()));

  const matchesTarget = (p: Product): boolean => {
    const pSlug = (p.slug || '').toLowerCase().trim();
    const pSku = (p.sku || '').toLowerCase().trim();
    const pId = (p.id || '').toLowerCase().trim();
    return (
      pSlug === cleanSlug ||
      pSku === cleanSlug ||
      pId === cleanSlug ||
      (normalizedTarget.length > 0 &&
        (normalizeProductSlug(pSlug) === normalizedTarget ||
          normalizeProductSlug(pSku) === normalizedTarget ||
          normalizeProductSlug(pId) === normalizedTarget)) ||
      ((p as any).zohoProductId && String((p as any).zohoProductId).toLowerCase() === cleanSlug)
    );
  };

  // Fast path: if recently mutated locally, serve directly from authoritative in-memory storeState (< 2ms)
  if (localDeletedKeys.has(cleanSlug.toUpperCase())) return null;
  if (storeState.productsList.length > 0 && Date.now() < localMutationAuthoritativeUntil) {
    const fastMatch = storeState.productsList.find((p) => matchesTarget(p) && isPublicActive(p) && !isLocallyDeleted(p));
    if (fastMatch) {
      const descContext = {
        name: fastMatch.name,
        brandName: fastMatch.brandName,
        categoryName: fastMatch.categoryName,
        subcategoryName: fastMatch.subcategoryName,
        packSize: fastMatch.packSize,
      };
      return isBoilerplateProductDescription(fastMatch.description, descContext)
        ? { ...fastMatch, description: buildSimpleProductDescription(descContext) }
        : fastMatch;
    }
  }

  // 1. Authoritative: Ensure catalog & durable overrides are synced
  await ensureCatalogSynced(false);
  await syncCustomProducts(false);

  const normalizeDesc = (p: Product): Product => {
    const descContext = {
      name: p.name,
      brandName: p.brandName,
      categoryName: p.categoryName,
      subcategoryName: p.subcategoryName,
      packSize: p.packSize,
    };
    return isBoilerplateProductDescription(p.description, descContext)
      ? { ...p, description: buildSimpleProductDescription(descContext) }
      : p;
  };

  // 2. Authoritative in-memory pool FIRST (includes synced custom_products.json, Cloud KV, & Cloudinary Front/Back/Video/Specs overrides)
  const warmMatch = storeState.productsList.find((p) => matchesTarget(p) && isPublicActive(p) && !isLocallyDeleted(p));
  if (warmMatch) {
    if (warmMatch.sku && (await isProductDeletedDurable(warmMatch.sku))) return null;
    return normalizeDesc(warmMatch);
  }

  // 3. Fallback: O(1) in-memory index from Zoho CRM catalog
  const cached = getCachedProductBySlug(cleanSlug);
  if (cached && isPublicActive(cached) && !isLocallyDeleted(cached)) {
    if (cached.sku && (await isProductDeletedDurable(cached.sku))) return null;
    return normalizeDesc(cached);
  }

  // 4. Fallback: Durable custom product lookup (~15ms directly from KV)
  try {
    const durableMatch = await getCustomProductBySlugDurable(cleanSlug);
    if (durableMatch && isPublicActive(durableMatch)) {
      return normalizeDesc(durableMatch);
    }
  } catch {
    // continue to forced durable sync
  }

  // 5. Cold-container miss: force-sync durable Cloudinary overrides so newly published products NEVER 404
  try {
    await syncCustomProducts(true);
    const freshMatch = storeState.productsList.find((p) => matchesTarget(p) && isPublicActive(p));
    if (freshMatch) {
      if (freshMatch.sku && (await isProductDeletedDurable(freshMatch.sku))) return null;
      return normalizeDesc(freshMatch);
    }
  } catch {
    // ignore
  }

  // 6. Smart high-confidence fuzzy/model match for legacy Google-indexed slugs (e.g. kent-kl320-lamination -> kent-ks-12-lamination-machine)
  const fuzzyMatch = findBestFuzzyProductMatch(
    cleanSlug,
    storeState.productsList,
    (p) => isPublicActive(p) && !isLocallyDeleted(p)
  );
  if (fuzzyMatch) {
    if (fuzzyMatch.sku && (await isProductDeletedDurable(fuzzyMatch.sku))) return null;
    dynamicSlugAliasMap.set(rawLower, fuzzyMatch.slug.toLowerCase());
    return normalizeDesc(fuzzyMatch);
  }

  return null;
});

export const getProductById = cache(async (id: string): Promise<Product | null> => {
  if (!id || typeof id !== 'string') return null;
  const cleanId = id.trim();
  const cleanIdLower = cleanId.toLowerCase();
  const cleanIdUpper = cleanId.toUpperCase();
  if (localDeletedKeys.has(cleanIdUpper)) return null;

  // Fast path: check warm in-memory storeState immediately when recently mutated or already populated
  const fastWarm = storeState.productsList.find(
    (p) =>
      Boolean(p) &&
      (String(p.id ?? '').toLowerCase() === cleanIdLower ||
        String(p.sku ?? '').toLowerCase() === cleanIdLower ||
        String(p.slug ?? '').toLowerCase() === cleanIdLower ||
        ((p as any).zohoProductId && String((p as any).zohoProductId) === cleanId)) &&
      !(p as any).isDeleted &&
      !isLocallyDeleted(p)
  );
  if (fastWarm && Date.now() < localMutationAuthoritativeUntil) {
    return fastWarm;
  }

  const deletedSkus = await getZohoDeletedSkus();
  if (deletedSkus.has(cleanIdUpper)) return null;

  // 1. Authoritative: Ensure catalog has been synchronized with Zoho CRM Notes first
  await ensureCatalogSynced(false);

  // 2. Instant O(1) in-memory index from authoritative Zoho CRM catalog
  const cached = getCachedProductById(cleanId);
  if (cached && !(cached as any).isDeleted) {
    if (cached.sku) {
      if (deletedSkus.has(cached.sku.toUpperCase())) return null;
      const isDeleted = await isProductDeletedDurable(cached.sku);
      if (isDeleted) return null;
    }
    if (cached.id && deletedSkus.has(cached.id.toUpperCase())) return null;
    return cached;
  }

  // 3. Fallback: Durable custom product lookup
  try {
    const durableMatch = await getCustomProductByIdDurable(cleanId);
    if (durableMatch) {
      if (durableMatch.isDeleted) return null;
      if (deletedSkus.has(durableMatch.sku.toUpperCase())) return null;
      if (durableMatch.id && deletedSkus.has(durableMatch.id.toUpperCase())) return null;
      return durableMatch;
    }
  } catch {
    // continue
  }

  // 4. Fallback to active catalog pool
  const pool = storeState.productsList;

  const product = pool.find(
    (p) =>
      Boolean(p) &&
      (String(p.id ?? '').toLowerCase() === cleanIdLower ||
        String(p.sku ?? '').toLowerCase() === cleanIdLower ||
        String(p.slug ?? '').toLowerCase() === cleanIdLower ||
        ((p as any).zohoProductId && String((p as any).zohoProductId) === cleanId)) &&
      !(p as any).isDeleted &&
      !deletedSkus.has(String(p.sku ?? '').toUpperCase()) &&
      (!p.id || !deletedSkus.has(String(p.id).toUpperCase())) &&
      (!p.slug || !deletedSkus.has(String(p.slug).toUpperCase()))
  );

  if (product && product.sku) {
    const isDeleted = await isProductDeletedDurable(product.sku);
    if (isDeleted) return null;
  }

  return product || null;
});

export async function getCategories(): Promise<Category[]> {
  return CATEGORIES;
}

export async function getCategoryBySlug(slug: string): Promise<Category | null> {
  const resolved = resolveMainCategory(slug);
  if (resolved) return resolved;
  const cat = CATEGORIES.find((c) => c.slug === slug || c.id === slug);
  return cat || null;
}

export async function getBrands(): Promise<Brand[]> {
  return BRANDS;
}

export async function getBrandBySlug(slug: string): Promise<Brand | null> {
  const brand = BRANDS.find((b) => b.slug === slug);
  return brand || null;
}

export async function getFeaturedProducts(limit = 8): Promise<Product[]> {
  const { products } = await getProducts();
  const featured = products.filter((p) => p.featured);
  return featured.length > 0 ? featured.slice(0, limit) : products.slice(0, limit);
}

export async function getBestsellers(limit = 8): Promise<Product[]> {
  const { products } = await getProducts();
  const bestsellers = products.filter((p) => p.bestseller);
  return bestsellers.length > 0 ? bestsellers.slice(0, limit) : products.slice(0, limit);
}

export const getRelatedProducts = cache(async (productId: string, limit = 4): Promise<Product[]> => {
  // Always read from the live override-merged active pool (includes custom_products.json, Cloud KV,
  // and Cloudinary Admin image updates + delete tombstones) so Similar Procurement Products NEVER
  // serves stale unmerged Zoho/catalog.ts images.
  const [current, activePool] = await Promise.all([
    getProductById(productId),
    getMemoizedActiveProductPool(),
  ]);
  const pool = [...activePool].sort((a, b) => a.sku.localeCompare(b.sku));

  if (!current) return pool.slice(0, limit);

  // 1. Prefer products from same subcategory
  const sameSub = pool.filter(
    (p) => p.id !== productId && p.subcategoryId && p.subcategoryId === current.subcategoryId
  );

  // 2. Then products from same main category
  const sameCat = pool.filter(
    (p) => p.id !== productId && p.categoryId === current.categoryId && !sameSub.some((s) => s.id === p.id)
  );

  const combined = [...sameSub, ...sameCat];
  if (combined.length >= limit) {
    return combined.slice(0, limit);
  }

  // Fallback to other catalog products
  const remaining = pool.filter(
    (p) => p.id !== productId && !combined.some((c) => c.id === p.id)
  );

  return [...combined, ...remaining].slice(0, limit);
});

// ----------------------------------------------------------------------
// COUPON VERIFICATION
// ----------------------------------------------------------------------

export async function validateCoupon(
  code: string,
  cartTotal: number
): Promise<{ valid: boolean; coupon?: Coupon; error?: string }> {
  const cleanCode = code.trim().toUpperCase();
  const coupon = COUPONS.find((c) => c.code.toUpperCase() === cleanCode);
  if (!coupon) {
    return { valid: false, error: 'Invalid coupon code or promotional offer has expired.' };
  }
  if (cartTotal < coupon.minCartAmount) {
    return {
      valid: false,
      error: `Coupon "${coupon.code}" requires a minimum cart amount of ₹${coupon.minCartAmount}.`,
    };
  }
  return { valid: true, coupon };
}

// ----------------------------------------------------------------------
// ORDER CREATION & MANAGEMENT (Authoritative Database: Zoho CRM Sales_Orders)
// ----------------------------------------------------------------------

export async function createOrder(
  orderData: Omit<Order, 'id' | 'orderNumber' | 'createdAt'>
): Promise<Order> {
  // 1. Idempotency Check: Prevent duplicate order creation on network retries
  if (orderData.idempotencyKey) {
    const cachedOrder = idempotencyStore.get(orderData.idempotencyKey);
    if (cachedOrder) {
      return cachedOrder;
    }
  }

  const orderNumber = `OB-${new Date().getFullYear()}-${Math.floor(100000 + Math.random() * 900000)}`;
  const orderId = `ord-${Date.now()}`;
  const createdAt = new Date().toISOString();

  const newOrder: Order = {
    ...orderData,
    id: orderId,
    orderNumber,
    originalOrderNumber: orderNumber,
    createdAt,
    auditTrail: [
      {
        timestamp: createdAt,
        action: 'order_created',
        newValue: orderNumber,
        reason: 'Order placed by customer with immutable canonical reference',
        actor: 'store_checkout',
      },
    ],
  };

  // 2. Atomic Inventory Decrement in runtime memory
  for (const item of newOrder.items) {
    const prod = productsList.find((p) => p.id === item.productId || p.sku === item.sku);
    if (prod) {
      prod.stockQuantity = Math.max(0, prod.stockQuantity - item.quantity);
    }
  }

  ordersList.unshift(newOrder);
  // Cap in-memory orders to 500 to prevent unbounded server memory bloat
  if (ordersList.length > 500) {
    ordersList.length = 500;
  }
  if (orderData.idempotencyKey) {
    idempotencyStore.set(orderData.idempotencyKey, newOrder);
    // Keep idempotency store compact
    if (idempotencyStore.size > 200) {
      const firstKey = idempotencyStore.keys().next().value;
      if (firstKey) idempotencyStore.delete(firstKey);
    }
  }

  // 3. Authoritative Order Synchronization to Zoho CRM Sales_Orders Module
  syncOrderToZohoSalesOrder(newOrder)
    .then((res) => {
      if (res.salesOrderId) {
        newOrder.zohoSalesOrderId = res.salesOrderId;
      }
    })
    .catch((zohoErr) =>
      console.error(`[Order Service] Failed to sync Order #${orderNumber} to Zoho Sales Orders:`, zohoErr)
    );

  return newOrder;
}

export async function getOrderById(id: string): Promise<Order | null> {
  const order = ordersList.find((o) => o.id === id);
  return order || null;
}

export async function getOrderByNumber(orderNumber: string): Promise<Order | null> {
  const cleanNumber = orderNumber.trim().toUpperCase();
  const order = ordersList.find(
    (o) =>
      o.orderNumber.trim().toUpperCase() === cleanNumber ||
      (o.originalOrderNumber && o.originalOrderNumber.trim().toUpperCase() === cleanNumber)
  );
  return order || null;
}

export async function getAllOrders(limit = 50, offset = 0): Promise<Order[]> {
  if (limit <= 0) return ordersList;
  return ordersList.slice(offset, offset + limit);
}

/**
 * Customer Isolation: Retrieve only orders strictly belonging to a specific customer
 * identified by email address and optional phone number.
 */
export async function getOrdersByCustomer(email: string, phone?: string): Promise<Order[]> {
  if (!email && !phone) return [];
  const cleanEmail = email ? email.trim().toLowerCase() : '';
  const cleanPhone = phone ? phone.trim() : '';

  return ordersList.filter((o) => {
    const emailMatch = cleanEmail && o.customerEmail && o.customerEmail.trim().toLowerCase() === cleanEmail;
    const phoneMatch = cleanPhone && o.customerPhone && o.customerPhone.trim() === cleanPhone;
    return emailMatch || phoneMatch;
  });
}

export async function updateOrderStatus(
  orderId: string,
  status: OrderStatus,
  trackingNumber?: string,
  courierName?: string,
  actor = 'system'
): Promise<Order | null> {
  const order = ordersList.find((o) => o.id === orderId);
  if (!order) return null;
  const previousStatus = order.orderStatus;
  order.orderStatus = status;
  if (trackingNumber) order.trackingNumber = trackingNumber;
  if (courierName) order.courierName = courierName;
  const timestamp = new Date().toISOString();
  order.updatedAt = timestamp;

  if (!order.auditTrail) order.auditTrail = [];
  order.auditTrail.push({
    timestamp,
    action: 'status_updated',
    previousValue: previousStatus,
    newValue: status,
    reason: trackingNumber ? `Tracking added: ${trackingNumber} (${courierName || 'standard'})` : 'Status transition',
    actor,
  });

  // Sync update to Zoho CRM Sales_Orders
  updateZohoSalesOrderStatus(order.orderNumber, status, order.paymentStatus, order.paymentId, order.customerName).catch((e) =>
    devWarn(`[Order Service] Failed to update Zoho Sales Order status for ${order.orderNumber}:`, e)
  );

  return order;
}

// ----------------------------------------------------------------------
// ADMIN PRODUCT CATALOG MANAGEMENT
// ----------------------------------------------------------------------

export async function getAllAdminProducts(forceRefresh = false): Promise<Product[]> {
  const now = Date.now();
  const useFastLocal = !forceRefresh && storeState.productsList.length > 0 && now < localMutationAuthoritativeUntil;

  if (!useFastLocal) {
    let refreshedFromZoho = false;
    try {
      const zohoProducts = await getProductsFromZoho(forceRefresh);
      if (zohoProducts && zohoProducts.length > 0) {
        storeState.productsList = zohoProducts;
        refreshedFromZoho = true;
      }
    } catch (err) {
      devWarn('[Store] Non-blocking Zoho admin list fallback:', err instanceof Error ? err.message : err);
    }

    try {
      await syncCustomProducts(forceRefresh || refreshedFromZoho);
    } catch (err) {
      devWarn('[Store] Non-blocking custom sync admin fallback:', err instanceof Error ? err.message : err);
    }
  }

  let deletedSkus = new Set<string>();
  try {
    deletedSkus = await getZohoDeletedSkus();
  } catch {
    deletedSkus = new Set<string>();
  }

  return storeState.productsList
    .filter(
      (p) =>
        Boolean(p && typeof p === 'object') &&
        !isTombstoneRecord(p) &&
        !isLocallyDeleted(p) &&
        !deletedSkus.has(String(p.sku ?? '').toUpperCase()) &&
        (!p.id || !deletedSkus.has(String(p.id).toUpperCase())) &&
        (!p.slug || !deletedSkus.has(String(p.slug).toUpperCase()))
    )
    .map((p) => {
      const explicitStatus = (p as any).publishStatus;
      const canonicalPublishStatus: 'published' | 'draft' | 'unpublished' =
        explicitStatus === 'published' || explicitStatus === 'draft' || explicitStatus === 'unpublished'
          ? explicitStatus
          : p.isActive === false
            ? 'unpublished'
            : 'published';
      const canonicalActive = canonicalPublishStatus === 'published';
      return {
        ...p,
        name: cleanProductName(p.name),
        packSize: normalizePackSize(p.packSize),
        isActive: canonicalActive,
        publishStatus: canonicalPublishStatus,
        status: canonicalActive ? 'active' : canonicalPublishStatus,
      } as Product;
    });
}

export async function saveProduct(productData: Partial<Product>): Promise<Product> {
  invalidateCatalogMemoCaches();
  // Find existing product in store to preserve fields not included in partial update
  const incomingSkuUpper = String(productData.sku ?? '').toUpperCase();
  const existingInStore = storeState.productsList.find(
    (p) =>
      Boolean(p) &&
      ((productData.id && p.id === productData.id) ||
        (incomingSkuUpper && String(p.sku ?? '').toUpperCase() === incomingSkuUpper))
  );

  const generatedSlug =
    productData.slug ||
    existingInStore?.slug ||
    (productData.name
      ? String(productData.name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '')
      : `prod-${Date.now()}`);

  const generatedSku =
    productData.sku ||
    existingInStore?.sku ||
    `OB-${Math.floor(100000 + Math.random() * 900000)}`;

  // Preserve existing images when no new image is provided; otherwise replace canonically across images/image/imageUrl
  const resolvedImages =
    productData.images !== undefined && productData.images !== null && productData.images.length > 0
      ? productData.images
      : (existingInStore?.images || []);
  const primaryImage = resolvedImages[0] || '';

  // Canonically synchronize publishStatus, isActive, and status so Published never reverts to Unpublished
  const incomingPublishStatus = (productData as any).publishStatus as 'published' | 'draft' | 'unpublished' | undefined;
  const existingPublishStatus = (existingInStore as any)?.publishStatus as 'published' | 'draft' | 'unpublished' | undefined;
  const resolvedPublishStatus: 'published' | 'draft' | 'unpublished' =
    incomingPublishStatus === 'published' || incomingPublishStatus === 'draft' || incomingPublishStatus === 'unpublished'
      ? incomingPublishStatus
      : productData.isActive !== undefined
        ? (productData.isActive !== false ? 'published' : 'unpublished')
        : existingPublishStatus === 'published' || existingPublishStatus === 'draft' || existingPublishStatus === 'unpublished'
          ? existingPublishStatus
          : existingInStore?.isActive === false
            ? 'unpublished'
            : 'published';
  const resolvedIsActive = resolvedPublishStatus === 'published';
  const nowIso = new Date().toISOString();

  const resolvedCanonicalCat =
    resolveMainCategory(productData.categoryId) ||
    resolveMainCategory(productData.categoryName) ||
    resolveMainCategory(productData.subcategoryId) ||
    resolveMainCategory(existingInStore?.categoryId) ||
    resolveMainCategory(existingInStore?.categoryName) ||
    resolveMainCategory(existingInStore?.subcategoryId);

  // Build product by spreading existing values first so partial updates never erase untouched fields
  const newProduct: Product = {
    id: productData.id || existingInStore?.id || `prod-${Date.now()}`,
    name: cleanProductName(productData.name || existingInStore?.name || 'Untitled Product'),
    slug: generatedSlug,
    sku: generatedSku,
    categoryId: resolvedCanonicalCat?.id || 'office-stationery',
    categoryName: resolvedCanonicalCat?.name || 'Office Stationery',
    subcategoryId: productData.subcategoryId !== undefined ? productData.subcategoryId : existingInStore?.subcategoryId,
    subcategoryName: productData.subcategoryName !== undefined ? productData.subcategoryName : existingInStore?.subcategoryName,
    brandId: productData.brandId || existingInStore?.brandId || '',
    brandName: productData.brandName || existingInStore?.brandName || 'OfficeBazzar',
    description: productData.description !== undefined ? productData.description : (existingInStore?.description || ''),
    shortDescription: productData.shortDescription !== undefined ? productData.shortDescription : existingInStore?.shortDescription,
    highlights: productData.highlights !== undefined ? productData.highlights : existingInStore?.highlights,
    specifications: productData.specifications || existingInStore?.specifications || {},
    price: productData.price !== undefined ? productData.price : (existingInStore?.price !== undefined ? existingInStore.price : null),
    mrp: productData.mrp !== undefined ? productData.mrp : (existingInStore?.mrp !== undefined ? existingInStore.mrp : null),
    gstPercent: productData.gstPercent || existingInStore?.gstPercent || 18,
    hsnCode: productData.hsnCode || existingInStore?.hsnCode,
    stockQuantity: productData.stockQuantity !== undefined ? productData.stockQuantity : (existingInStore?.stockQuantity || 0),
    minOrderQuantity: productData.minOrderQuantity || existingInStore?.minOrderQuantity || 1,
    packSize: normalizePackSize(productData.packSize || existingInStore?.packSize),
    images: resolvedImages,
    image: primaryImage,
    imageUrl: primaryImage,
    videoUrl: productData.videoUrl !== undefined ? (productData.videoUrl || '').trim() || undefined : existingInStore?.videoUrl,
    featured: productData.featured !== undefined ? Boolean(productData.featured) : Boolean(existingInStore?.featured),
    bestseller: productData.bestseller !== undefined ? Boolean(productData.bestseller) : Boolean(existingInStore?.bestseller),
    rating: productData.rating !== undefined ? productData.rating : (existingInStore?.rating || null),
    reviewCount: productData.reviewCount !== undefined ? productData.reviewCount : (existingInStore?.reviewCount || 0),
    isPriceVerified: productData.isPriceVerified !== undefined ? Boolean(productData.isPriceVerified) : Boolean(existingInStore?.isPriceVerified),
    requiresManualReview: productData.requiresManualReview !== undefined ? Boolean(productData.requiresManualReview) : Boolean(existingInStore?.requiresManualReview ?? true),
    isActive: resolvedIsActive,
    publishStatus: resolvedPublishStatus,
    status: resolvedIsActive ? 'active' : resolvedPublishStatus,
    createdAt: productData.createdAt || existingInStore?.createdAt || nowIso,
    updatedAt: nowIso,
    zohoProductId: (productData as any).zohoProductId || (existingInStore as any)?.zohoProductId || undefined,
  } as Product;

  const newSkuUpper = String(newProduct.sku ?? '').toUpperCase();
  const newIdUpper = String(newProduct.id ?? '').toUpperCase();
  const newSlugLower = String(newProduct.slug ?? '').toLowerCase();
  const newSlugUpper = String(newProduct.slug ?? '').toUpperCase();

  const existingIdx = storeState.productsList.findIndex(
    (p) => Boolean(p) && (p.id === newProduct.id || (newSkuUpper && String(p.sku ?? '').toUpperCase() === newSkuUpper))
  );
  if (existingIdx !== -1) {
    storeState.productsList[existingIdx] = { ...storeState.productsList[existingIdx], ...newProduct };
  } else {
    storeState.productsList.unshift(newProduct);
  }
  productsList = storeState.productsList;

  // Preserve old slug -> new slug alias whenever an existing product's slug or name changes so indexed URLs never 404
  const existingSlugLower = String(existingInStore?.slug ?? '').toLowerCase();
  if (existingSlugLower && newSlugLower && existingSlugLower !== newSlugLower) {
    dynamicSlugAliasMap.set(existingSlugLower, newSlugLower);
  }
  if (existingInStore?.name && newSlugLower) {
    const oldNameSlug = normalizeProductSlug(existingInStore.name);
    if (oldNameSlug && oldNameSlug !== newSlugLower) {
      dynamicSlugAliasMap.set(oldNameSlug, newSlugLower);
    }
  }

  // Clear any prior delete tombstone, record authoritative in-memory publish state, and mark state authoritative immediately
  if (newSkuUpper) localDeletedKeys.delete(newSkuUpper);
  if (newIdUpper) localDeletedKeys.delete(newIdUpper);
  if (newSlugUpper) localDeletedKeys.delete(newSlugUpper);
  if (newSkuUpper) localPublishOverrides.set(newSkuUpper, resolvedPublishStatus);
  if (newIdUpper) localPublishOverrides.set(newIdUpper, resolvedPublishStatus);
  localMutationAuthoritativeUntil = Date.now() + LOCAL_MUTATION_WINDOW_MS;
  lastKnownCustomVersion = '';
  invalidateCatalogMemoCaches();

  // Persist synchronously to fast local custom_products.json (< 5ms)
  const custom = loadCustomProductsFromDisk();
  const cIdx = custom.findIndex(
    (c) => Boolean(c) && (c.id === newProduct.id || (newSkuUpper && String(c.sku ?? '').toUpperCase() === newSkuUpper))
  );
  if (cIdx !== -1) {
    custom[cIdx] = { ...custom[cIdx], ...newProduct, isDeleted: false };
  } else {
    custom.unshift({ ...newProduct, isDeleted: false });
  }
  persistCustomProductsToDisk(custom);

  // Offload remote Cloud KV & Cloudinary persistence strictly to non-blocking background promises
  // so Admin Publish/Add completes in < 1s instead of stalling 20-60s on remote network retries.
  void Promise.allSettled([
    saveCustomProductDurable(newProduct).catch((dErr) =>
      devWarn('[Store] Background KV custom product save notice:', dErr)
    ),
    saveDurableProductOverride(newProduct).catch((cErr) =>
      devWarn('[Store] Background Cloudinary product override save notice:', cErr)
    ),
  ]).then(() => {
    lastSyncCustomTime = 0;
    lastKnownCustomVersion = '';
  });

  return newProduct;
}

export async function deleteProduct(productId: string): Promise<boolean> {
  invalidateCatalogMemoCaches();
  const cleanId = productId.trim();
  const cleanUpper = cleanId.toUpperCase();
  const cleanLower = cleanId.toLowerCase();
  const initialLen = storeState.productsList.length;

  const existing = storeState.productsList.find(
    (p) =>
      (p.id || '').toLowerCase() === cleanLower ||
      (p.sku || '').toUpperCase() === cleanUpper ||
      (p.slug || '').toLowerCase() === cleanLower
  );
  const skuToTombstone = (existing?.sku || cleanUpper).toUpperCase();
  const slugToTombstone = (existing?.slug || cleanLower).toLowerCase();
  const idToTombstone = existing?.id || cleanId;

  // 1. Immediately remove from runtime storeState & record local tombstones (< 1ms)
  localDeletedKeys.add(skuToTombstone);
  if (idToTombstone) localDeletedKeys.add(idToTombstone.toUpperCase());
  if (slugToTombstone) localDeletedKeys.add(slugToTombstone.toUpperCase());
  storeState.productsList = storeState.productsList.filter(
    (p) =>
      (p.id || '').toLowerCase() !== (idToTombstone || '').toLowerCase() &&
      (p.sku || '').toUpperCase() !== skuToTombstone &&
      (p.slug || '').toLowerCase() !== slugToTombstone
  );
  productsList = storeState.productsList;
  localMutationAuthoritativeUntil = Date.now() + LOCAL_MUTATION_WINDOW_MS;
  lastKnownCustomVersion = '';
  invalidateCatalogMemoCaches();

  // 2. Mark tombstone in custom products on disk immediately (< 5ms)
  const custom = loadCustomProductsFromDisk();
  const cIdx = custom.findIndex(
    (c) =>
      (c.id && c.id.toLowerCase() === idToTombstone.toLowerCase()) ||
      (c.sku && c.sku.toUpperCase() === skuToTombstone) ||
      (c.slug && c.slug.toLowerCase() === slugToTombstone)
  );
  if (cIdx !== -1) {
    custom[cIdx] = { ...custom[cIdx], isActive: false, isDeleted: true };
  } else {
    custom.unshift({ id: idToTombstone, sku: skuToTombstone, slug: slugToTombstone, isActive: false, isDeleted: true } as any);
  }
  persistCustomProductsToDisk(custom);

  // 3. Offload remote tombstones across Cloud KV, Zoho registry, and Cloudinary strictly to non-blocking background promises
  const parallelDeletes: Promise<unknown>[] = [
    saveCustomProductDurable({ id: idToTombstone, sku: skuToTombstone, slug: slugToTombstone, isActive: false, isDeleted: true } as any).catch(
      (dErr) => devWarn('[Store] Background KV tombstone notice:', dErr)
    ),
    recordZohoDeletedSku(skuToTombstone, idToTombstone, slugToTombstone).catch(
      (zErr) => devWarn('[Store] Background Zoho deleted SKU notice:', zErr)
    ),
    deleteDurableProductOverride(skuToTombstone).catch(
      (cErr) => devWarn('[Store] Background Cloudinary delete override notice:', cErr)
    ),
  ];
  if (idToTombstone && idToTombstone.toUpperCase() !== skuToTombstone) {
    parallelDeletes.push(
      deleteDurableProductOverride(idToTombstone).catch(() => {})
    );
  }
  void Promise.allSettled(parallelDeletes).then(() => {
    lastSyncCustomTime = 0;
    lastKnownCustomVersion = '';
  });

  return storeState.productsList.length < initialLen || cIdx !== -1;
}

export async function createCategory(data: {
  name: string;
  slug?: string;
  description?: string;
  parentId?: string | null;
}): Promise<Category> {
  const slug =
    data.slug ||
    data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
  const id = `cat-${slug}`;

  const newCat: Category = {
    id,
    name: data.name.trim(),
    slug,
    description: data.description,
    subcategories: [],
  };
  CATEGORIES.push(newCat);
  return newCat;
}

export async function createBrand(data: {
  name: string;
  slug?: string;
  description?: string;
  logoUrl?: string;
}): Promise<Brand> {
  const slug =
    data.slug ||
    data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
  const id = `brand-${slug}`;

  const newBrand: Brand = {
    id,
    name: data.name.trim(),
    slug,
    description: data.description,
    logoUrl: data.logoUrl,
  };
  BRANDS.push(newBrand);
  return newBrand;
}

// ----------------------------------------------------------------------
// RFQ & BULK QUOTATION ENQUIRIES (Authoritative Database: Zoho CRM Leads)
// ----------------------------------------------------------------------

export async function createBulkRFQ(
  rfqData: Omit<BulkRFQ, 'id' | 'createdAt' | 'status'>
): Promise<BulkRFQ> {
  const newRFQ: BulkRFQ = {
    ...rfqData,
    id: `rfq-${Date.now()}`,
    createdAt: new Date().toISOString(),
    status: 'pending',
  };
  bulkRFQsList.unshift(newRFQ);

  // Synchronize Bulk RFQ directly to Zoho CRM Leads module
  syncBulkRfqToZohoLead({
    companyName: rfqData.companyName,
    contactPerson: rfqData.contactPerson,
    email: rfqData.email,
    phone: rfqData.phone,
    category: rfqData.category,
    requirements: rfqData.requirements,
    estimatedQuantity: rfqData.estimatedQuantity,
    deliveryLocation: rfqData.deliveryLocation,
    gstin: rfqData.gstin,
  }).catch((zohoErr) =>
    console.error(`[BulkRFQ Service] Failed to sync RFQ ${newRFQ.id} to Zoho CRM Leads:`, zohoErr)
  );

  return newRFQ;
}

export async function getBulkRFQs(): Promise<BulkRFQ[]> {
  return bulkRFQsList;
}

export async function updateBulkRFQStatus(
  rfqId: string,
  status: BulkRFQ['status']
): Promise<BulkRFQ | null> {
  const rfq = bulkRFQsList.find((r) => r.id === rfqId);
  if (!rfq) return null;
  rfq.status = status;
  return rfq;
}

// ----------------------------------------------------------------------
// CORPORATE QUOTATION (RFQ) METHODS (Authoritative Primary Database: Zoho CRM)
// ----------------------------------------------------------------------

function generateFallbackQuotationNumber(): string {
  const now = new Date();
  const y = String(now.getFullYear()).slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const prefix = `OB-RFQ-${y}${m}${d}-`;

  // Find highest existing sequence for today across all stored quotations to ensure uniqueness
  let maxSeq = 0;
  for (const q of quotationsList) {
    if (q.quotationNumber && q.quotationNumber.startsWith(prefix)) {
      const part = q.quotationNumber.slice(prefix.length);
      const num = parseInt(part, 10);
      if (!isNaN(num) && num > maxSeq) {
        maxSeq = num;
      }
    }
  }

  const nextSeq = Math.max(quotationCounter++, maxSeq + 1);
  return `${prefix}${String(nextSeq).padStart(4, '0')}`;
}

export async function createQuotation(
  quoteData: Omit<Quotation, 'id' | 'quotationNumber' | 'createdAt'> & { quotationNumber?: string }
): Promise<Quotation> {
  // 1. Idempotency check to prevent rapid double-clicks on identical submissions
  if (quoteData.idempotencyKey) {
    const existing = quotationIdempotencyStore.get(quoteData.idempotencyKey) ||
      quotationsList.find((q) => q.idempotencyKey === quoteData.idempotencyKey);
    if (
      existing &&
      existing.customerName.trim().toLowerCase() === quoteData.customerName.trim().toLowerCase() &&
      existing.email.trim().toLowerCase() === quoteData.email.trim().toLowerCase() &&
      existing.items.length === quoteData.items.length
    ) {
      quotationIdempotencyStore.set(quoteData.idempotencyKey, existing);
      return existing;
    }
  }

  // 2. Construct Quotation object with authoritative server pricing
  const quotationNumber = quoteData.quotationNumber?.trim() || generateFallbackQuotationNumber();
  const mappedItems = quoteData.items.map((item, idx) => ({
    ...item,
    id: item.id || `qitem-${Date.now()}-${idx}`,
    originalQuantity: item.originalQuantity ?? item.quantity,
    originalUnitPrice: item.originalUnitPrice ?? item.indicativeUnitPrice,
  }));

  const originalItems =
    quoteData.originalItems && quoteData.originalItems.length > 0
      ? quoteData.originalItems
      : mappedItems.map((it) => ({
        id: it.id,
        productId: it.productId,
        productName: it.productName,
        sku: it.sku,
        hsnCode: it.hsnCode,
        packSize: it.packSize,
        originalQuantity: it.quantity,
        indicativeUnitPrice: it.indicativeUnitPrice,
        gstPercent: it.gstPercent,
        indicativeTotalPrice: it.indicativeTotalPrice,
      }));

  const newQuote: Quotation = {
    ...quoteData,
    id: `quote-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    quotationNumber,
    status: quoteData.status || 'new',
    items: mappedItems,
    originalItems,
    subtotal: quoteData.indicativeSubtotal,
    discountPercent: 0,
    discountAmount: 0,
    gstPercent: 18,
    gstAmount: quoteData.indicativeGstAmount,
    deliveryCharges: 0,
    additionalCharges: 0,
    grandTotal: quoteData.indicativeTotal,
    version: 1,
    createdAt: new Date().toISOString(),
  };

  quotationsList.unshift(newQuote);
  if (quoteData.idempotencyKey) {
    quotationIdempotencyStore.set(quoteData.idempotencyKey, newQuote);
  }

  return newQuote;
}

export async function getQuotationById(id: string): Promise<Quotation | null> {
  // 1. Fast lookup in memory cache first
  const localQuote = quotationsList.find((q) => q.id === id || q.quotationNumber === id);
  if (localQuote) {
    return localQuote;
  }

  // 2. Lookup in Durable Store (Cloudinary & Upstash KV)
  try {
    const durable = await getDurableQuotationById(id);
    if (durable) {
      const idx = quotationsList.findIndex(
        (q) => q.id === durable.id || q.quotationNumber === durable.quotationNumber
      );
      if (idx !== -1) {
        quotationsList[idx] = durable;
      } else {
        quotationsList.unshift(durable);
      }
      return durable;
    }
  } catch {}

  // 3. Authoritative lookup in Zoho CRM
  try {
    const zohoQuote = await getQuoteByReferenceFromZoho(id);
    if (zohoQuote) {
      const idx = quotationsList.findIndex(
        (q) => q.id === zohoQuote.id || q.quotationNumber === zohoQuote.quotationNumber
      );
      if (idx !== -1) {
        quotationsList[idx] = zohoQuote;
      } else {
        quotationsList.unshift(zohoQuote);
      }
      return zohoQuote;
    }
  } catch {
    // Non-blocking fallback
  }

  return null;
}

export async function getQuotationByNumber(quotationNumber: string): Promise<Quotation | null> {
  const cleanNumber = quotationNumber.trim().toUpperCase();
  const localQuote = quotationsList.find((q) => q.quotationNumber.trim().toUpperCase() === cleanNumber);
  if (localQuote) {
    return localQuote;
  }

  // Lookup in Durable Store (Cloudinary & Upstash KV)
  try {
    const durable = await getDurableQuotationById(cleanNumber);
    if (durable) {
      return durable;
    }
  } catch {}

  // Authoritative lookup in Zoho CRM
  try {
    const zohoQuote = await getQuoteByReferenceFromZoho(cleanNumber);
    if (zohoQuote) {
      return zohoQuote;
    }
  } catch {
    // Non-blocking fallback
  }

  return null;
}

export async function getQuotationsByCustomer(customerIdOrEmail: string): Promise<Quotation[]> {
  const cleanParam = customerIdOrEmail.trim().toLowerCase();
  const zohoQuotes = await getCustomerQuotationsFromZoho(cleanParam);
  if (zohoQuotes.length > 0) {
    return zohoQuotes;
  }
  return quotationsList.filter(
    (q) =>
      (q.customerId && q.customerId === customerIdOrEmail) ||
      q.email.toLowerCase() === cleanParam
  );
}

export async function getAllQuotations(
  statusFilter?: QuotationStatus,
  limit = 50,
  offset = 0
): Promise<Quotation[]> {
  const zohoQuotes = await getAllQuotationsFromZoho();
  const mergedMap = new Map<string, Quotation>();

  for (const zq of zohoQuotes) {
    mergedMap.set(zq.quotationNumber, zq);
  }
  for (const mq of quotationsList) {
    if (!mergedMap.has(mq.quotationNumber)) {
      mergedMap.set(mq.quotationNumber, mq);
    }
  }

  const all = Array.from(mergedMap.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  const filtered = statusFilter ? all.filter((q) => q.status === statusFilter) : all;
  if (limit <= 0) return filtered;
  return filtered.slice(offset, offset + limit);
}

export async function updateQuotation(
  id: string,
  updates: Partial<Quotation>
): Promise<Quotation | null> {
  const quote = quotationsList.find((q) => q.id === id || q.quotationNumber === id);
  if (!quote) return null;

  Object.assign(quote, updates, { updatedAt: new Date().toISOString() });
  return quote;
}

// ----------------------------------------------------------------------
// NOTIFICATION LOGS METHODS (Runtime Store)
// ----------------------------------------------------------------------

export async function createNotificationLog(
  data: Omit<NotificationLog, 'id' | 'createdAt' | 'attempts' | 'lastAttemptAt'> & {
    attempts?: number;
    lastAttemptAt?: string;
  }
): Promise<NotificationLog> {
  const now = new Date().toISOString();

  const newLog: NotificationLog = {
    id: `notif-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`,
    quotationId: data.quotationId,
    quotationNumber: data.quotationNumber,
    channel: data.channel,
    recipient: data.recipient,
    status: data.status,
    attempts: data.attempts || 1,
    lastAttemptAt: data.lastAttemptAt || now,
    errorMessage: data.errorMessage,
    metadata: data.metadata,
    createdAt: now,
  };

  notificationLogsList.unshift(newLog);
  // Cap in-memory notification logs to 200 items to avoid server memory bloat
  if (notificationLogsList.length > 200) {
    notificationLogsList.length = 200;
  }
  return newLog;
}

export async function updateNotificationLog(
  id: string,
  updates: Partial<NotificationLog>
): Promise<NotificationLog | null> {
  const log = notificationLogsList.find((l) => l.id === id);
  if (!log) return null;

  if (updates.status !== undefined) log.status = updates.status;
  if (updates.attempts !== undefined) log.attempts = updates.attempts;
  if (updates.lastAttemptAt !== undefined) log.lastAttemptAt = updates.lastAttemptAt;
  if (updates.errorMessage !== undefined) log.errorMessage = updates.errorMessage;

  return log;
}

export async function getNotificationLogs(quotationId?: string, limit = 50): Promise<NotificationLog[]> {
  const pool = quotationId
    ? notificationLogsList.filter((l) => l.quotationId === quotationId)
    : notificationLogsList;
  if (limit <= 0) return pool;
  return pool.slice(0, limit);
}

/**
 * Prune old notification logs to reclaim server memory
 */
export function clearOldNotificationLogs(retentionDays = 7): number {
  const cutoff = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
  const initial = notificationLogsList.length;
  storeState.notificationLogsList = notificationLogsList.filter(
    (l) => new Date(l.createdAt).getTime() > cutoff
  );
  return initial - storeState.notificationLogsList.length;
}
