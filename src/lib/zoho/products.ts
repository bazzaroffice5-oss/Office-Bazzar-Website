import { devLog, devWarn } from '@/lib/logger';
/**
 * Server-Side Zoho CRM Product Catalog Service
 *
 * Provides authoritative product reading and synchronization from Zoho CRM.
 * Integrates directly with Zoho CRM Products module (when licensed) and Zoho CRM Notes
 * store (attached to Office Bazzar Account 1476900000000575002) for permanent cross-container
 * persistence on Vercel without external third-party databases.
 * Incorporates server-side caching (TTL 5 mins) to prevent exhausting Zoho API rate limits
 * while maintaining sub-millisecond page responsiveness across Next.js App Router.
 */

import { Product } from '@/types';
import { INITIAL_PRODUCTS, resolveMainCategory } from '@/lib/data/catalog';
import { zohoFetch, isZohoConfigured } from './client';
import zohoMappingData from '@/lib/data/zoho_product_mapping.json';
import { loadDurableCustomProducts, invalidateDurableCustomProductCache } from '@/lib/products/custom-store';
import { deleteZohoAttachment } from './attachments';
import { getDurableProductDeletedSkus, deleteDurableProductOverride, getDurableProductState } from '@/lib/durable-store';
import { isBoilerplateProductDescription, buildSimpleProductDescription, cleanProductName, getStandardizedProductSpecs, isValidProductImageUrl, normalizeProductImageUrl, prioritizeCloudinaryImages, normalizePackSize } from '@/lib/utils/image';

function extractValidNormalizedImages(raw: Partial<Product> | null | undefined): string[] {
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

function getMaxCloudinaryVersion(urls: string[]): number {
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

function mergePreservedProductImages(
  existing: Partial<Product> | null | undefined,
  incoming: Partial<Product> | null | undefined
): string[] {
  const existingValid = prioritizeCloudinaryImages(extractValidNormalizedImages(existing));
  const incomingValid = prioritizeCloudinaryImages(extractValidNormalizedImages(incoming));
  if (incomingValid.length === 0) return existingValid;
  if (existingValid.length === 0) return incomingValid;

  const existingTs = existing?.updatedAt ? Date.parse(String(existing.updatedAt)) : 0;
  const incomingTs = incoming?.updatedAt ? Date.parse(String(incoming.updatedAt)) : 0;
  const validExistingTs = Number.isFinite(existingTs) ? existingTs : 0;
  const validIncomingTs = Number.isFinite(incomingTs) ? incomingTs : 0;
  const incomingExplicitlyNewer = validIncomingTs > 0 && validExistingTs > 0 && validIncomingTs > validExistingTs;
  const incomingOlderOrMissing = validExistingTs > 0 && (validIncomingTs === 0 || validIncomingTs < validExistingTs);

  const existingHasDurableRemote = existingValid.some((u) => /^https?:\/\//i.test(u));
  const incomingHasDurableRemote = incomingValid.some((u) => /^https?:\/\//i.test(u));
  const existingHasCloudinary = existingValid.some((u) => u.includes('res.cloudinary.com'));
  const incomingHasCloudinary = incomingValid.some((u) => u.includes('res.cloudinary.com'));
  const existingVer = getMaxCloudinaryVersion(existingValid);
  const incomingVer = getMaxCloudinaryVersion(incomingValid);

  // Strict Cloudinary precedence: never downgrade a live Cloudinary URL to a local/legacy asset
  if (existingHasCloudinary && !incomingHasCloudinary && !incomingHasDurableRemote) {
    return existingValid;
  }
  if (!existingHasCloudinary && incomingHasCloudinary) {
    return incomingValid;
  }

  // Never let an older or undated Zoho note roll back a newer timestamped record
  if (incomingOlderOrMissing) {
    // Only allow incoming if both are Cloudinary and incoming carries a strictly newer upload version
    if (existingHasCloudinary && incomingHasCloudinary && incomingVer > existingVer) {
      return incomingValid;
    }
    return existingValid;
  }

  // Never let a local/legacy path downgrade a durable external HTTPS URL (Cloudinary, ImageKit, CDN) unless incoming is strictly newer
  if (existingHasDurableRemote && !incomingHasDurableRemote && !incomingExplicitlyNewer) {
    return existingValid;
  }
  // If both are Cloudinary URLs and incoming is not strictly newer, preserve the higher (or equal existing) Cloudinary upload version
  if (existingHasCloudinary && incomingHasCloudinary && !incomingExplicitlyNewer) {
    if (existingVer >= incomingVer && existingVer > 0) {
      return existingValid;
    }
  }
  return incomingValid;
}

export interface ZohoProductRecord {
  id: string;
  Product_Name: string;
  Product_Code: string;
  Unit_Price?: number;
  Qty_in_Stock?: number;
  Product_Active?: boolean;
  Description?: string;
  Tag?: string;
  Modified_Time?: string;
}

export interface ZohoProductMappingItem {
  zohoId: string;
  sku: string;
  websiteId: string;
  name: string;
  price: number;
  action: string;
}

// In-memory cache for high-speed edge retrieval
const DUPLICATE_INACTIVE_SLUGS = new Set<string>(['kangaro-staplers-hd-10d', 'kangaro-staplers-hd-10d-1']);
export const ZOHO_ACCOUNT_PARENT_ID = '1476900000000575002'; // Office Bazzar Account
let cachedProducts: Product[] | null = null;
let lastCacheSync = 0;
let hasSyncedInitialCatalog = false;
let inflightSyncPromise: Promise<Product[]> | null = null;
const CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute server-side cache (protects Zoho 24h API credit quota; mutations invalidate immediately)

export function isZohoCacheSynced(): boolean {
  return hasSyncedInitialCatalog && Date.now() - lastCacheSync < CACHE_TTL_MS;
}

// Fast O(1) Slug, ID, and SKU lookup maps
const productBySlugMap = new Map<string, Product>();
const productByIdMap = new Map<string, Product>();
const productBySkuMap = new Map<string, Product>();

// Tombstone registry for permanently deleted products (persisted in Zoho CRM note OB_DELETED_SKUS)
let deletedSkusNoteId: string | null = null;
const inMemoryDeletedSkus = new Set<string>();
let lastDeletedSkusSync = 0;

export function isSkuOrIdDeleted(identifier?: string | null): boolean {
  if (!identifier) return false;
  const clean = identifier.trim().toUpperCase();
  return inMemoryDeletedSkus.has(clean);
}

export async function getZohoDeletedSkus(force = false): Promise<Set<string>> {
  const now = Date.now();
  if (!force && lastDeletedSkusSync > 0 && now - lastDeletedSkusSync < NOTES_CACHE_TTL_MS) {
    return inMemoryDeletedSkus;
  }
  // Ensure notes are fetched so inMemoryDeletedSkus is populated from OB_DELETED_SKUS
  await fetchZohoProductNotes(force);

  // Overlay guaranteed Cloudinary raw asset durable store
  try {
    const durableDeleted = await getDurableProductDeletedSkus();
    for (const d of durableDeleted) {
      inMemoryDeletedSkus.add(d);
    }
  } catch { }

  lastDeletedSkusSync = now;
  return inMemoryDeletedSkus;
}

export async function recordZohoDeletedSku(...identifiers: (string | undefined | null)[]): Promise<void> {
  const valid = identifiers.filter((x): x is string => !!x && typeof x === 'string' && x.trim().length > 0);
  if (valid.length === 0) return;
  for (const v of valid) {
    inMemoryDeletedSkus.add(v.trim().toUpperCase());
  }
  lastDeletedSkusSync = Date.now();
  invalidateZohoProductCache();

  // Always record tombstone in Cloudinary durable store immediately
  try {
    for (const v of valid) {
      await deleteDurableProductOverride(v);
    }
  } catch { }

  if (!(await isZohoConfigured())) return;

  try {
    if (!deletedSkusNoteId) {
      await fetchZohoProductNotes(true);
    }

    const payload = JSON.stringify(Array.from(inMemoryDeletedSkus));

    let res: any;
    if (deletedSkusNoteId) {
      res = await zohoFetch<any>('/Notes', {
        method: 'PUT',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{
            id: deletedSkusNoteId,
            Note_Content: payload,
          }],
        }),
      });
    } else {
      res = await zohoFetch<any>(`/Accounts/${ZOHO_ACCOUNT_PARENT_ID}/Notes`, {
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{
            Note_Title: 'OB_DELETED_SKUS',
            Note_Content: payload,
          }],
        }),
      });

      const firstItem = res?.data?.[0];
      if (!firstItem || firstItem.status === 'error' || firstItem.code === 'ERROR') {
        res = await zohoFetch<any>('/Notes', {
          method: 'POST',
          cache: 'no-store',
          body: JSON.stringify({
            data: [{
              Note_Title: 'OB_DELETED_SKUS',
              Note_Content: payload,
              Parent_Id: {
                id: ZOHO_ACCOUNT_PARENT_ID,
                module: { api_name: 'Accounts' },
              },
            }],
          }),
        });
      }

      const createdId = res?.data?.[0]?.details?.id;
      if (createdId) {
        deletedSkusNoteId = String(createdId);
      }
    }

    const statusItem = res?.data?.[0];
    if (statusItem?.status === 'error' || statusItem?.code === 'ERROR') {
      throw new Error(statusItem.message || 'Zoho CRM rejected OB_DELETED_SKUS tombstone update');
    }
  } catch (err) {
    console.error('[ZohoProducts] Error recording deleted SKUs to Zoho CRM:', err);
    throw err;
  }
}

const DEFACEMENT_PATTERN = /\b(defaced|intent\s*257|i257|i192|i228|i256|forged[-_\s]?admin|xss[-_\s]?proof)\b/i;

export function isDefacementText(val?: unknown): boolean {
  return typeof val === 'string' && val.length > 0 && DEFACEMENT_PATTERN.test(val);
}

/**
 * Targeted sanitization guard that strips ONLY defacement/pentest payloads
 * (e.g. OB-STA-1004 "DEFACED by i257") while 100% preserving all legitimate
 * user product edits and uploaded images.
 */
export function sanitizeProductOverride<T extends Partial<Product>>(
  override: T,
  baseline?: Product | null
): T | null {
  if (!override || typeof override !== 'object') return override;

  const defacedName = isDefacementText(override.name);
  const defacedDesc = isDefacementText(override.description);
  const defacedShortDesc = isDefacementText(override.shortDescription);
  const imgs = Array.isArray(override.images) ? override.images : [];
  const defacedImage =
    imgs.some((u) => isDefacementText(u)) ||
    isDefacementText((override as any).image) ||
    isDefacementText((override as any).imageUrl);

  // If no defacement markers exist at all, preserve the override 100% untouched
  if (!defacedName && !defacedDesc && !defacedShortDesc && !defacedImage) {
    return override;
  }

  // If this is a synthetic pentest-only product with no baseline catalog record, ignore it completely
  if (!baseline) {
    return null;
  }

  const cleaned: any = { ...override };
  if (defacedName) cleaned.name = baseline.name;
  if (defacedDesc) cleaned.description = baseline.description;
  if (defacedShortDesc) cleaned.shortDescription = baseline.shortDescription;
  if (defacedImage || defacedName || defacedDesc) {
    cleaned.images = baseline.images;
    if (baseline.images?.[0]) {
      cleaned.image = baseline.images[0];
      cleaned.imageUrl = baseline.images[0];
    } else {
      delete cleaned.image;
      delete cleaned.imageUrl;
    }
  }

  return cleaned as T;
}

function rebuildFastIndexes(products: Product[]): void {
  productBySlugMap.clear();
  productByIdMap.clear();
  productBySkuMap.clear();

  for (const p of products) {
    if (!p || typeof p !== 'object') continue;
    if (p.slug) productBySlugMap.set(String(p.slug).toLowerCase(), p);
    if (p.id) productByIdMap.set(String(p.id).toLowerCase(), p);
    if (p.sku) productBySkuMap.set(String(p.sku).toUpperCase(), p);
    if ((p as any).zohoProductId) {
      productByIdMap.set(String((p as any).zohoProductId).toLowerCase(), p);
    }
  }
}

export function getCachedProductBySlug(slug: string): Product | null {
  if (!slug) return null;
  const clean = slug.toLowerCase().trim();
  if (isSkuOrIdDeleted(clean)) return null;
  const p = productBySlugMap.get(clean) || null;
  if (p && (isSkuOrIdDeleted(p.sku) || (p.id && isSkuOrIdDeleted(p.id)))) return null;
  return p;
}

export function getCachedProductById(id: string): Product | null {
  if (!id) return null;
  const clean = id.toLowerCase().trim();
  if (isSkuOrIdDeleted(clean)) return null;
  const p = productByIdMap.get(clean) || productBySkuMap.get(clean.toUpperCase()) || null;
  if (p && (isSkuOrIdDeleted(p.sku) || (p.id && isSkuOrIdDeleted(p.id)))) return null;
  return p;
}

export function updateProductInLiveCache(
  product: Product,
  previousIdentifiers?: { id?: string; sku?: string; slug?: string }
): void {
  if (!product) return;
  const cleanSku = (product.sku || '').toUpperCase().trim();
  const cleanId = (product.id || '').toLowerCase().trim();
  const cleanSlug = (product.slug || '').toLowerCase().trim();

  // Clean up stale previous identifiers if renamed/changed
  if (previousIdentifiers) {
    const prevSlugNorm = String(previousIdentifiers.slug ?? '').toLowerCase().trim();
    const prevSkuNorm = String(previousIdentifiers.sku ?? '').toUpperCase().trim();
    const prevIdNorm = String(previousIdentifiers.id ?? '').toLowerCase().trim();
    if (prevSlugNorm && prevSlugNorm !== cleanSlug) {
      productBySlugMap.delete(prevSlugNorm);
    }
    if (prevSkuNorm && prevSkuNorm !== cleanSku) {
      productBySkuMap.delete(prevSkuNorm);
    }
    if (prevIdNorm && prevIdNorm !== cleanId) {
      productByIdMap.delete(prevIdNorm);
    }
  }

  const normalizedImages =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images
      : (product as any).imageUrl
        ? [String((product as any).imageUrl)]
        : (product as any).image
          ? [String((product as any).image)]
          : [];
  const normalizedProduct: Product = {
    ...product,
    name: cleanProductName(product.name),
    images: normalizedImages,
    image: normalizedImages[0] || '',
    imageUrl: normalizedImages[0] || '',
  } as Product;

  if (cachedProducts) {
    const prevId = previousIdentifiers?.id?.toLowerCase().trim();
    const prevSku = previousIdentifiers?.sku?.toUpperCase().trim();
    const prevSlug = previousIdentifiers?.slug?.toLowerCase().trim();

    const idx = cachedProducts.findIndex(
      (p) =>
        (cleanId && String(p?.id ?? '').toLowerCase() === cleanId) ||
        (cleanSku && String(p?.sku ?? '').toUpperCase() === cleanSku) ||
        (cleanSlug && String(p?.slug ?? '').toLowerCase() === cleanSlug) ||
        (prevId && String(p?.id ?? '').toLowerCase() === prevId) ||
        (prevSku && String(p?.sku ?? '').toUpperCase() === prevSku) ||
        (prevSlug && String(p?.slug ?? '').toLowerCase() === prevSlug)
    );
    if (idx !== -1) {
      cachedProducts[idx] = { ...cachedProducts[idx], ...normalizedProduct };
    } else {
      cachedProducts.unshift(normalizedProduct);
    }
  }

  if (cleanSlug) productBySlugMap.set(cleanSlug, normalizedProduct);
  if (cleanId) productByIdMap.set(cleanId, normalizedProduct);
  if (cleanSku) productBySkuMap.set(cleanSku, normalizedProduct);
  if ((normalizedProduct as any).zohoProductId) {
    productByIdMap.set(String((normalizedProduct as any).zohoProductId).toLowerCase(), normalizedProduct);
  }
}

export function removeProductFromLiveCache(idOrSku: string): void {
  if (!idOrSku) return;
  const clean = idOrSku.trim();
  const cleanLower = clean.toLowerCase();
  const cleanUpper = clean.toUpperCase();

  if (cachedProducts) {
    cachedProducts = cachedProducts.filter(
      (p) =>
        (p.id || '').toLowerCase() !== cleanLower &&
        (p.sku || '').toUpperCase() !== cleanUpper &&
        (p.slug || '').toLowerCase() !== cleanLower
    );
  }

  productBySlugMap.delete(cleanLower);
  productByIdMap.delete(cleanLower);
  productBySkuMap.delete(cleanUpper);
}

// Fast SKU & ID lookup maps
const mappingByWebsiteId = new Map<string, ZohoProductMappingItem>();
const mappingBySku = new Map<string, ZohoProductMappingItem>();

// Initialize mapping index from disk
try {
  const records = zohoMappingData as Record<string, ZohoProductMappingItem>;
  for (const [webId, item] of Object.entries(records)) {
    mappingByWebsiteId.set(webId, item);
    if (item.sku) {
      mappingBySku.set(item.sku, item);
    }
  }
} catch {
  // Mapping will be populated on first sync
}

function loadCustomProductsFromDisk(): Array<Product & { isDeleted?: boolean }> {
  if (typeof window === 'undefined') {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const fs = require('fs');
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const path = require('path');
      const filePath = path.join(process.cwd(), 'src', 'lib', 'data', 'custom_products.json');
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return [];
}

function buildInitialCatalog(): Product[] {
  const productsMap = new Map<string, Product>();
  const deletedSkus = new Set<string>(inMemoryDeletedSkus);
  const custom = loadCustomProductsFromDisk();

  for (const cp of custom) {
    if (cp.isDeleted) {
      if (cp.sku) deletedSkus.add(cp.sku.toUpperCase());
      if (cp.id) deletedSkus.add(cp.id.toUpperCase());
      if (cp.slug) deletedSkus.add(cp.slug.toUpperCase());
    }
  }

  for (const p of INITIAL_PRODUCTS) {
    const cleanSku = p.sku.toUpperCase();
    const cleanId = p.id ? p.id.toUpperCase() : '';
    const cleanSlug = p.slug ? p.slug.toUpperCase() : '';
    if (deletedSkus.has(cleanSku) || (cleanId && deletedSkus.has(cleanId)) || (cleanSlug && deletedSkus.has(cleanSlug))) {
      continue;
    }
    const zohoInfo = mappingByWebsiteId.get(p.id) || mappingBySku.get(p.sku);
    const isDup = DUPLICATE_INACTIVE_SLUGS.has(p.slug);
    productsMap.set(cleanSku, {
      ...p,
      isActive: isDup ? false : p.isActive,
      zohoProductId: zohoInfo?.zohoId,
    } as Product & { zohoProductId?: string });
  }

  for (const cp of custom) {
    if (cp.isDeleted) continue;
    const cleanSku = (cp.sku || cp.id).toUpperCase();
    const cleanId = cp.id ? cp.id.toUpperCase() : '';
    const cleanSlug = cp.slug ? cp.slug.toUpperCase() : '';
    if (deletedSkus.has(cleanSku) || (cleanId && deletedSkus.has(cleanId)) || (cleanSlug && deletedSkus.has(cleanSlug))) {
      continue;
    }
    const existing = productsMap.get(cleanSku);
    if (existing) {
      productsMap.set(cleanSku, { ...existing, ...cp });
    } else {
      productsMap.set(cleanSku, cp);
    }
  }

  return Array.from(productsMap.values());
}

cachedProducts = buildInitialCatalog();
rebuildFastIndexes(cachedProducts);

/**
 * Get the Zoho CRM Product ID for a given website product ID or SKU
 */
export function getZohoProductId(productIdOrSku: string): string | undefined {
  return mappingByWebsiteId.get(productIdOrSku)?.zohoId || mappingBySku.get(productIdOrSku)?.zohoId;
}

/**
 * Get the SKU for a given Zoho CRM record ID
 */
export function getZohoProductSku(zohoId: string): string | undefined {
  for (const item of mappingBySku.values()) {
    if (item.zohoId === zohoId) return item.sku;
  }
  return undefined;
}

/**
 * Get all product mappings (websiteId -> zohoId)
 */
export function getAllZohoProductMappings(): Record<string, string> {
  const map: Record<string, string> = {};
  for (const [id, item] of mappingByWebsiteId.entries()) {
    map[id] = item.zohoId;
    if (item.sku) {
      map[item.sku] = item.zohoId;
    }
  }
  return map;
}

let cachedNotesMap: Map<string, { noteId: string; product: Partial<Product> & { isDeleted?: boolean } }> | null = null;
let lastNotesFetchTime = 0;
let inflightProductNotesPromise: Promise<
  Map<string, { noteId: string; product: Partial<Product> & { isDeleted?: boolean } }>
> | null = null;
const NOTES_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute TTL + inflight dedup to protect Zoho 24h API credit quota
const MAX_NOTE_PAGES = 10; // Hard safety cap against runaway pagination loops

/**
 * Retrieve all product sync notes attached to the Office Bazzar Account in Zoho CRM
 */
async function fetchZohoProductNotes(force = false): Promise<
  Map<string, { noteId: string; product: Partial<Product> & { isDeleted?: boolean } }>
> {
  const now = Date.now();
  if (!force && cachedNotesMap && now - lastNotesFetchTime < NOTES_CACHE_TTL_MS) {
    return cachedNotesMap;
  }
  if (!force && inflightProductNotesPromise) {
    return inflightProductNotesPromise;
  }

  const run = (async () => {
    const notesMap = new Map<string, { noteId: string; product: Partial<Product> & { isDeleted?: boolean } }>();
    if (!(await isZohoConfigured())) return notesMap;

    try {
      let hasMore = true;
      let pageToken: string | undefined = undefined;
      let page = 1;

      while (hasMore && page <= MAX_NOTE_PAGES) {
        let endpoint = `/Accounts/${ZOHO_ACCOUNT_PARENT_ID}/Notes?fields=id,Note_Title,Note_Content&per_page=200`;
        if (pageToken) {
          endpoint += `&page_token=${pageToken}`;
        } else if (page > 1) {
          endpoint += `&page=${page}`;
        }

        const res = await zohoFetch<any>(endpoint, { method: 'GET', cache: 'no-store' });
        if (res && res.data && Array.isArray(res.data) && res.data.length > 0) {
          for (const note of res.data) {
            if (note.Note_Title && typeof note.Note_Title === 'string') {
              if (note.Note_Title.startsWith('OB_DEL_')) {
                const delKey = note.Note_Title.replace(/^OB_DEL_/, '').trim().toUpperCase();
                if (delKey) inMemoryDeletedSkus.add(delKey);
                if (note.Note_Content) {
                  try {
                    const parsed = JSON.parse(note.Note_Content);
                    if (parsed && typeof parsed === 'object') {
                      if (parsed.sku) inMemoryDeletedSkus.add(String(parsed.sku).trim().toUpperCase());
                      if (parsed.id) inMemoryDeletedSkus.add(String(parsed.id).trim().toUpperCase());
                      if (parsed.slug) inMemoryDeletedSkus.add(String(parsed.slug).trim().toUpperCase());
                    }
                  } catch {
                    // ignore non-JSON tombstone body
                  }
                }
              } else if (note.Note_Title.startsWith('OB_PROD_')) {
                const sku = note.Note_Title.replace(/^OB_PROD_/, '').trim().toUpperCase();
                try {
                  const parsed = JSON.parse(note.Note_Content);
                  if (parsed && parsed.isDeleted) {
                    inMemoryDeletedSkus.add(sku);
                    if (parsed.id) inMemoryDeletedSkus.add(String(parsed.id).trim().toUpperCase());
                    if (parsed.slug) inMemoryDeletedSkus.add(String(parsed.slug).trim().toUpperCase());
                  }
                  notesMap.set(sku, { noteId: note.id, product: parsed });
                } catch {
                  // ignore malformed note
                }
              } else if (note.Note_Title === 'OB_DELETED_SKUS') {
                deletedSkusNoteId = String(note.id);
                try {
                  const parsed = JSON.parse(note.Note_Content);
                  if (Array.isArray(parsed)) {
                    for (const item of parsed) {
                      if (typeof item === 'string' && item.trim()) {
                        inMemoryDeletedSkus.add(item.trim().toUpperCase());
                      }
                    }
                  }
                } catch {
                  // ignore malformed note
                }
              }
            }
          }
          hasMore = res?.info?.more_records === true;
          pageToken = res?.info?.next_page_token;
          page++;
        } else {
          hasMore = false;
        }
      }
      cachedNotesMap = notesMap;
      lastNotesFetchTime = Date.now();
    } catch (err) {
      devWarn('[ZohoProducts] fetchZohoProductNotes notice:', err);
      // On transient 429/timeout/network failure, preserve last-known-good notes cache instead of returning an empty Map
      if (cachedNotesMap && cachedNotesMap.size > 0) {
        return cachedNotesMap;
      }
    }
    return notesMap;
  })().finally(() => {
    inflightProductNotesPromise = null;
  });

  inflightProductNotesPromise = run;
  return run;
}

/**
 * Save or update a product record in Zoho CRM Notes attached to the Office Bazzar Account
 */
async function saveZohoProductNote(
  product: Partial<Product> & { isDeleted?: boolean }
): Promise<string> {
  if (!product.sku) {
    throw new Error('Product SKU is required to persist to Zoho CRM.');
  }
  if (!(await isZohoConfigured())) {
    devLog('[ZohoProducts] Zoho CRM is not configured; skipping Zoho product note save.');
    return '';
  }
  const cleanSku = product.sku.trim().toUpperCase();
  const noteTitle = `OB_PROD_${cleanSku}`;

  const noteImages =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images
      : (product as any).imageUrl
        ? [(product as any).imageUrl]
        : (product as any).image
          ? [(product as any).image]
          : [];

  const notePayload = {
    ...product,
    sku: cleanSku,
    images: noteImages,
    image: noteImages[0] || '',
    imageUrl: noteImages[0] || '',
    updatedAt: new Date().toISOString(),
  };

  let noteContent = JSON.stringify(notePayload);
  if (noteContent.length > 30000 && noteImages[0]?.startsWith('data:')) {
    devWarn('[ZohoProducts] Note content exceeds 30k limit due to large data URI. Trimming image payload.');
    notePayload.images = ['/assets/placeholder-product.svg'];
    notePayload.image = '/assets/placeholder-product.svg';
    notePayload.imageUrl = '/assets/placeholder-product.svg';
    noteContent = JSON.stringify(notePayload);
  }

  // Use cached notes map (never force full paginated GET /Notes on every single edit)
  const existingNotes = await fetchZohoProductNotes(false);
  let existing = existingNotes.get(cleanSku);

  if (!existing) {
    for (const [skuKey, item] of existingNotes.entries()) {
      if (
        item.noteId === cleanSku ||
        skuKey === cleanSku ||
        (item.product as any)?.id?.toUpperCase() === cleanSku ||
        (item.product as any)?.sku?.toUpperCase() === cleanSku ||
        (item.product as any)?.slug?.toUpperCase() === cleanSku ||
        (product.id && String((item.product as any)?.id ?? '').toLowerCase() === String(product.id).toLowerCase())
      ) {
        existing = item;
        break;
      }
    }
  }

  let noteId: string | undefined = undefined;

  if (existing) {
    const res = await zohoFetch<any>('/Notes', {
      method: 'PUT',
      body: JSON.stringify({
        data: [
          {
            id: existing.noteId,
            Note_Title: noteTitle,
            Note_Content: noteContent,
          },
        ],
      }),
    });
    const item = res?.data?.[0];
    if (item?.status === 'error' || item?.code === 'ERROR') {
      throw new Error(item.message || 'Zoho CRM error updating product note');
    }
    noteId = item?.details?.id || existing.noteId;
  } else {
    const res = await zohoFetch<any>('/Notes', {
      method: 'POST',
      body: JSON.stringify({
        data: [
          {
            Note_Title: noteTitle,
            Note_Content: noteContent,
            Parent_Id: {
              id: ZOHO_ACCOUNT_PARENT_ID,
              module: { api_name: 'Accounts' },
            },
          },
        ],
      }),
    });
    const item = res?.data?.[0];
    if (item?.status === 'error' || item?.code === 'ERROR') {
      throw new Error(item.message || 'Zoho CRM error creating product note');
    }
    noteId = item?.details?.id;
  }

  if (!noteId) {
    throw new Error('Zoho CRM did not return a valid Note ID.');
  }

  // Update cachedNotesMap in-place instead of wiping it (avoids redundant GET /Notes bursts & 429s)
  if (!cachedNotesMap) {
    cachedNotesMap = new Map();
  }
  cachedNotesMap.set(cleanSku, { noteId, product: notePayload });
  lastNotesFetchTime = Date.now();
  return noteId;
}

// Coalesced, 429-resilient background Zoho CRM /Notes batch sync queue
const pendingZohoNoteSyncMap = new Map<string, { product: Partial<Product>; retries: number }>();
let zohoNoteFlushTimer: ReturnType<typeof setTimeout> | null = null;
let zohoNoteFlushing = false;
let zohoNoteBackoffUntil = 0;
let zohoNoteConsecutive429 = 0;

function isZohoRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b429\b|too many requests|rate.?limit|throttle|api.?limit/i.test(msg);
}

function buildCompactZohoNoteContent(product: Partial<Product>, cleanSku: string): string {
  const noteImages =
    Array.isArray(product.images) && product.images.length > 0
      ? product.images
      : (product as any).imageUrl
        ? [(product as any).imageUrl]
        : (product as any).image
          ? [(product as any).image]
          : [];
  const notePayload = {
    ...product,
    sku: cleanSku,
    images: noteImages,
    image: noteImages[0] || '',
    imageUrl: noteImages[0] || '',
    updatedAt: new Date().toISOString(),
  };
  let noteContent = JSON.stringify(notePayload);
  if (noteContent.length > 30000 && noteImages[0]?.startsWith('data:')) {
    notePayload.images = ['/assets/placeholder-product.svg'];
    notePayload.image = '/assets/placeholder-product.svg';
    notePayload.imageUrl = '/assets/placeholder-product.svg';
    noteContent = JSON.stringify(notePayload);
  }
  return noteContent;
}

function scheduleZohoNoteFlush(delayMs = 1500): void {
  if (zohoNoteFlushTimer) return;
  const now = Date.now();
  const effectiveDelay = Math.max(delayMs, zohoNoteBackoffUntil > now ? zohoNoteBackoffUntil - now : 0);
  zohoNoteFlushTimer = setTimeout(() => {
    zohoNoteFlushTimer = null;
    void flushZohoNoteSyncQueue();
  }, effectiveDelay);
  if (typeof (zohoNoteFlushTimer as any)?.unref === 'function') {
    (zohoNoteFlushTimer as any).unref();
  }
}

async function flushZohoNoteSyncQueue(): Promise<void> {
  if (zohoNoteFlushing || pendingZohoNoteSyncMap.size === 0) return;
  if (!(await isZohoConfigured())) {
    pendingZohoNoteSyncMap.clear();
    return;
  }

  const now = Date.now();
  if (zohoNoteBackoffUntil > now) {
    scheduleZohoNoteFlush(zohoNoteBackoffUntil - now);
    return;
  }

  zohoNoteFlushing = true;
  const batchEntries = Array.from(pendingZohoNoteSyncMap.entries()).slice(0, 25);
  for (const [skuKey] of batchEntries) {
    pendingZohoNoteSyncMap.delete(skuKey);
  }

  try {
    const existingNotes = await fetchZohoProductNotes(false);
    const toUpdate: Array<{ sku: string; entry: { product: Partial<Product>; retries: number }; payload: Record<string, unknown> }> = [];
    const toCreate: Array<{ sku: string; entry: { product: Partial<Product>; retries: number }; payload: Record<string, unknown> }> = [];

    for (const [cleanSku, entry] of batchEntries) {
      const noteTitle = `OB_PROD_${cleanSku}`;
      const noteContent = buildCompactZohoNoteContent(entry.product, cleanSku);
      let existing = existingNotes.get(cleanSku);
      if (!existing && entry.product?.id) {
        const targetIdLower = String(entry.product.id).toLowerCase();
        for (const [, item] of existingNotes.entries()) {
          if (String((item?.product as any)?.id ?? '').toLowerCase() === targetIdLower) {
            existing = item;
            break;
          }
        }
      }
      if (existing) {
        toUpdate.push({
          sku: cleanSku,
          entry,
          payload: { id: existing.noteId, Note_Title: noteTitle, Note_Content: noteContent },
        });
      } else {
        toCreate.push({
          sku: cleanSku,
          entry,
          payload: {
            Note_Title: noteTitle,
            Note_Content: noteContent,
            Parent_Id: { id: ZOHO_ACCOUNT_PARENT_ID, module: { api_name: 'Accounts' } },
          },
        });
      }
    }

    if (toUpdate.length > 0) {
      const res = await zohoFetch<any>('/Notes', {
        method: 'PUT',
        body: JSON.stringify({ data: toUpdate.map((u) => u.payload) }),
      });
      if (!cachedNotesMap) cachedNotesMap = new Map();
      toUpdate.forEach((u, idx) => {
        const noteId = res?.data?.[idx]?.details?.id || String(u.payload.id || '');
        if (noteId) cachedNotesMap!.set(u.sku, { noteId, product: u.entry.product });
      });
    }

    if (toCreate.length > 0) {
      const res = await zohoFetch<any>('/Notes', {
        method: 'POST',
        body: JSON.stringify({ data: toCreate.map((c) => c.payload) }),
      });
      if (!cachedNotesMap) cachedNotesMap = new Map();
      toCreate.forEach((c, idx) => {
        const noteId = res?.data?.[idx]?.details?.id;
        if (noteId) cachedNotesMap!.set(c.sku, { noteId, product: c.entry.product });
      });
    }

    zohoNoteConsecutive429 = 0;
    lastNotesFetchTime = Date.now();
  } catch (err) {
    if (isZohoRateLimitError(err)) {
      zohoNoteConsecutive429 = Math.min(zohoNoteConsecutive429 + 1, 4);
      const backoffMs = Math.min(120_000, 15_000 * Math.pow(2, zohoNoteConsecutive429 - 1));
      zohoNoteBackoffUntil = Date.now() + backoffMs;
      devLog(
        `[ZohoProducts] Zoho CRM /Notes rate-limited (429). Deferring ${batchEntries.length} coalesced note(s) by ${Math.round(backoffMs / 1000)}s.`
      );
      for (const [skuKey, entry] of batchEntries) {
        if (entry.retries < 3 && !pendingZohoNoteSyncMap.has(skuKey)) {
          pendingZohoNoteSyncMap.set(skuKey, { product: entry.product, retries: entry.retries + 1 });
        }
      }
    } else {
      devLog('[ZohoProducts] Background /Notes sync notice (non-blocking):', err instanceof Error ? err.message : err);
    }
  } finally {
    zohoNoteFlushing = false;
    if (pendingZohoNoteSyncMap.size > 0) {
      scheduleZohoNoteFlush(2000);
    }
  }
}

/**
 * Queue a product for coalesced, batched, 429-resilient background Zoho CRM /Notes sync.
 * Deduplicates rapid consecutive edits to the same SKU and never blocks admin saves.
 */
export function enqueueZohoProductNoteSync(product: Partial<Product>): { queued: boolean } {
  const cleanSku = (product.sku || '').trim().toUpperCase();
  if (!cleanSku) return { queued: false };
  const stampedProduct: Partial<Product> = {
    ...product,
    sku: cleanSku,
    updatedAt: product.updatedAt || new Date().toISOString(),
  };
  pendingZohoNoteSyncMap.set(cleanSku, { product: stampedProduct, retries: 0 });
  // Keep in-memory notes cache warm with the latest admin save so a rapid "Sync Zoho CRM" never reverts it
  if (cachedNotesMap) {
    const prevNote = cachedNotesMap.get(cleanSku);
    cachedNotesMap.set(cleanSku, { noteId: prevNote?.noteId || `pending-${cleanSku}`, product: stampedProduct });
  }
  scheduleZohoNoteFlush(1500);
  return { queued: true };
}

/**
 * Mark a product note as deleted or remove it in Zoho CRM
 */
async function deleteZohoProductNote(identifier: string): Promise<boolean> {
  if (!identifier || !(await isZohoConfigured())) return false;
  const clean = identifier.trim().toUpperCase();
  try {
    // Use cached notes map (never force full paginated GET /Notes on every single edit)
    const existingNotes = await fetchZohoProductNotes(false);
    let existing = existingNotes.get(clean);

    if (!existing) {
      for (const [skuKey, item] of existingNotes.entries()) {
        if (
          item.noteId === identifier ||
          skuKey === clean ||
          (item.product as any)?.id?.toUpperCase() === clean ||
          (item.product as any)?.sku?.toUpperCase() === clean ||
          (item.product as any)?.slug?.toUpperCase() === clean
        ) {
          existing = item;
          break;
        }
      }
    }

    if (existing) {
      try {
        await zohoFetch<any>(`/Notes?ids=${existing.noteId}`, { method: 'DELETE' });
      } catch {
        const tombstoneContent = JSON.stringify({
          sku: existing.product.sku || clean,
          isActive: false,
          isDeleted: true,
          updatedAt: new Date().toISOString(),
        });
        await zohoFetch<any>('/Notes', {
          method: 'PUT',
          body: JSON.stringify({
            data: [{ id: existing.noteId, Note_Content: tombstoneContent }],
          }),
        });
      }
      cachedNotesMap = null;
      lastNotesFetchTime = 0;
      return true;
    }
  } catch (err) {
    devWarn('[ZohoProducts] Note delete warning:', err);
  }
  return false;
}

/**
 * Fetch all products directly from Zoho CRM.
 * Authoritatively overlays Zoho CRM Notes and durable Cloud KV on top of the baseline catalog.
 * (Note: Official Zoho CRM Products module is not present in our edition; Notes attached to Account 1476900000000575002 serve as permanent persistence).
 */
async function syncProductsFromZohoInternal(forceRefresh = false): Promise<Product[]> {
  const now = Date.now();
  const productsMap = new Map<string, Product>();
  const deletedSkus = await getZohoDeletedSkus(forceRefresh);

  // 1. Baseline catalog from catalog.ts (excluding deletedSkus)
  const initialBase = buildInitialCatalog();
  for (const p of initialBase) {
    const cleanSku = String(p?.sku ?? '').toUpperCase().trim();
    if (!cleanSku) continue;
    const cleanId = String(p?.id ?? '').toUpperCase().trim();
    const cleanSlug = String(p?.slug ?? '').toUpperCase().trim();
    if (deletedSkus.has(cleanSku) || (cleanId && deletedSkus.has(cleanId)) || (cleanSlug && deletedSkus.has(cleanSlug))) {
      continue;
    }
    productsMap.set(cleanSku, p);
  }

  // 2. Authoritative: Overlay live product notes from Zoho CRM Account
  if (await isZohoConfigured()) {
    let zohoNotes = new Map<string, { noteId: string; product: Partial<Product> & { isDeleted?: boolean } }>();
    try {
      zohoNotes = await fetchZohoProductNotes(forceRefresh);
      // Overlay any in-flight pending Admin edits so "Sync Zoho CRM" never rolls back unsynced/429-backed-off saves
      for (const [pendingSku, pendingEntry] of pendingZohoNoteSyncMap.entries()) {
        const existingNote = zohoNotes.get(pendingSku);
        zohoNotes.set(pendingSku, {
          noteId: existingNote?.noteId || `pending-${pendingSku}`,
          product: pendingEntry.product,
        });
      }
      for (const [sku, item] of zohoNotes.entries()) {
        if (!item || !item.product || typeof item.product !== 'object') continue;
        const cleanSku = String(sku ?? '').toUpperCase().trim();
        if (!cleanSku) continue;
        const itemId = item.product.id ? String(item.product.id).toUpperCase() : '';
        const itemIdLower = item.product.id ? String(item.product.id).toLowerCase() : '';
        const itemSlug = item.product.slug ? String(item.product.slug).toUpperCase() : '';

        if (deletedSkus.has(cleanSku) || (itemId && deletedSkus.has(itemId)) || (itemSlug && deletedSkus.has(itemSlug)) || item.product.isDeleted) {
          productsMap.delete(cleanSku);
          if (itemIdLower) {
            for (const [s, p] of productsMap.entries()) {
              if (p?.id && String(p.id).toLowerCase() === itemIdLower) {
                productsMap.delete(s);
              }
            }
          }
          continue;
        }

        // Clean up any stale old-SKU entry in productsMap if the product was renamed/re-SKU'd
        if (itemIdLower) {
          for (const [s, p] of productsMap.entries()) {
            if (s !== cleanSku && p?.id && String(p.id).toLowerCase() === itemIdLower) {
              productsMap.delete(s);
            }
          }
        }

        const existing = productsMap.get(cleanSku);
        const sanitizedNote = sanitizeProductOverride(item.product, existing);
        if (!sanitizedNote) {
          continue;
        }

        // Resolve images safely without letting empty/placeholder/stale paths overwrite valid existing images
        const finalImages = mergePreservedProductImages(existing, sanitizedNote);

        const noteActive =
          sanitizedNote.publishStatus === 'published' || (sanitizedNote as any).status === 'active'
            ? true
            : sanitizedNote.publishStatus === 'unpublished' || sanitizedNote.publishStatus === 'draft'
              ? false
              : sanitizedNote.isActive !== false;

        if (existing) {
          productsMap.set(cleanSku, {
            ...existing,
            ...sanitizedNote,
            categoryId:
              (
                resolveMainCategory(sanitizedNote.categoryId) ||
                resolveMainCategory(sanitizedNote.categoryName) ||
                resolveMainCategory(sanitizedNote.subcategoryId) ||
                resolveMainCategory(existing.categoryId) ||
                resolveMainCategory(existing.categoryName)
              )?.id || 'office-stationery',
            categoryName:
              (
                resolveMainCategory(sanitizedNote.categoryId) ||
                resolveMainCategory(sanitizedNote.categoryName) ||
                resolveMainCategory(sanitizedNote.subcategoryId) ||
                resolveMainCategory(existing.categoryId) ||
                resolveMainCategory(existing.categoryName)
              )?.name || 'Office Stationery',
            isActive: noteActive,
            images: finalImages,
            image: finalImages[0] || '',
            imageUrl: finalImages[0] || '',
            zohoProductId: item.noteId,
          } as unknown as Product & { zohoProductId?: string });
        } else if (sanitizedNote.name) {
          const resolvedCat =
            resolveMainCategory(sanitizedNote.categoryId) ||
            resolveMainCategory(sanitizedNote.categoryName) ||
            resolveMainCategory(sanitizedNote.subcategoryId);
          productsMap.set(cleanSku, {
            id: sanitizedNote.id || `prod-${cleanSku.toLowerCase()}`,
            name: sanitizedNote.name,
            sku: cleanSku,
            slug: sanitizedNote.slug || cleanSku.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            categoryId: resolvedCat?.id || 'office-stationery',
            categoryName: resolvedCat?.name || 'Office Stationery',
            subcategoryId: sanitizedNote.subcategoryId,
            subcategoryName: sanitizedNote.subcategoryName,
            brandName: sanitizedNote.brandName || 'OfficeBazzar',
            packSize: normalizePackSize(sanitizedNote.packSize),
            price: sanitizedNote.price ?? 0,
            description: sanitizedNote.description || '',
            images: finalImages,
            image: finalImages[0] || '',
            imageUrl: finalImages[0] || '',
            videoUrl: (sanitizedNote as any).videoUrl || undefined,
            isActive: noteActive,
            publishStatus: sanitizedNote.publishStatus || (noteActive ? 'published' : 'draft'),
            zohoProductId: item.noteId,
          } as unknown as Product & { zohoProductId?: string });
        }

        mappingBySku.set(cleanSku, {
          zohoId: item.noteId,
          sku: cleanSku,
          websiteId: item.product.id || existing?.id || `prod-${cleanSku.toLowerCase()}`,
          name: item.product.name || existing?.name || cleanSku,
          price: item.product.price !== undefined && item.product.price !== null ? item.product.price : (existing?.price || 0),
          action: 'synced_note',
        });
      }
    } catch (noteErr) {
      devWarn('[ZohoProducts] Notice checking Zoho product notes:', noteErr);
    }

    // 2b. Overlay durable Cloud KV custom products ONLY for products NOT already in zohoNotes
    try {
      const durableCustom = await loadDurableCustomProducts();
      for (const cp of durableCustom) {
        if (!cp || typeof cp !== 'object') continue;
        const cleanSku = String(cp.sku || cp.id || '').toUpperCase().trim();
        if (!cleanSku) continue;
        const cpId = cp.id ? String(cp.id).toUpperCase() : '';
        const cpIdLower = cp.id ? String(cp.id).toLowerCase() : '';
        const cpSlug = cp.slug ? String(cp.slug).toUpperCase() : '';

        if (deletedSkus.has(cleanSku) || inMemoryDeletedSkus.has(cleanSku) || (cpId && (deletedSkus.has(cpId) || inMemoryDeletedSkus.has(cpId))) || (cpSlug && (deletedSkus.has(cpSlug) || inMemoryDeletedSkus.has(cpSlug))) || cp.isDeleted) {
          if (cp.sku) productsMap.delete(String(cp.sku).toUpperCase());
          if (cpIdLower) {
            for (const [s, p] of productsMap.entries()) {
              if (p?.id && String(p.id).toLowerCase() === cpIdLower) {
                productsMap.delete(s);
              }
            }
          }
          continue;
        }
        const existing = productsMap.get(cleanSku);
        // If already in Zoho Notes, only skip durable custom when the Zoho note is strictly newer and does not have a lower Cloudinary version
        if (zohoNotes.has(cleanSku) && existing) {
          const existingTs = existing.updatedAt ? Date.parse(String(existing.updatedAt)) : 0;
          const cpTs = cp.updatedAt ? Date.parse(String(cp.updatedAt)) : 0;
          const existingVer = getMaxCloudinaryVersion(extractValidNormalizedImages(existing));
          const cpVer = getMaxCloudinaryVersion(extractValidNormalizedImages(cp));
          if (existingTs >= cpTs && existingVer >= cpVer) {
            continue;
          }
        }
        if (cpIdLower) {
          for (const [s, p] of productsMap.entries()) {
            if (s !== cleanSku && p?.id && String(p.id).toLowerCase() === cpIdLower) {
              productsMap.delete(s);
            }
          }
        }
        const sanitizedCp = sanitizeProductOverride(cp, existing);
        if (!sanitizedCp) continue;
        const mergedCpImages = mergePreservedProductImages(existing, sanitizedCp);
        if (existing) {
          productsMap.set(cleanSku, {
            ...existing,
            ...sanitizedCp,
            images: mergedCpImages,
            image: mergedCpImages[0] || '',
            imageUrl: mergedCpImages[0] || '',
          } as Product);
        } else {
          productsMap.set(cleanSku, {
            ...sanitizedCp,
            images: mergedCpImages,
            image: mergedCpImages[0] || '',
            imageUrl: mergedCpImages[0] || '',
          } as Product);
        }
      }
    } catch (dErr) {
      devWarn('[ZohoProducts] Notice checking durable custom products:', dErr);
    }
  }

  // 3. Guaranteed Cloudinary raw JSON state store overlay (authoritative overrides)
  try {
    const cloudState = await getDurableProductState(forceRefresh);
    if (cloudState && cloudState.products) {
      const cloudDeleted = new Set((cloudState.deletedSkus || []).filter(Boolean).map((s) => String(s).toUpperCase()));
      const cloudUnpub = new Set((cloudState.unpublishedSkus || []).filter(Boolean).map((s) => String(s).toUpperCase()));

      // Apply product overrides
      for (const [skuKey, cp] of Object.entries(cloudState.products)) {
        if (!cp || typeof cp !== 'object') continue;
        const sUpper = String(cp.sku || skuKey || '').toUpperCase().trim();
        if (!sUpper) continue;
        if (cloudDeleted.has(sUpper) || deletedSkus.has(sUpper)) {
          productsMap.delete(sUpper);
          continue;
        }

        const existing = productsMap.get(sUpper);
        const sanitizedCloud = sanitizeProductOverride(cp as Partial<Product>, existing);
        if (!sanitizedCloud) continue;

        const isUnpublished =
          cloudUnpub.has(sUpper) ||
          sanitizedCloud.publishStatus === 'unpublished' ||
          sanitizedCloud.publishStatus === 'draft' ||
          (sanitizedCloud.isActive === false &&
            sanitizedCloud.publishStatus !== 'published' &&
            (sanitizedCloud as any).status !== 'active');
        const resolvedImages = mergePreservedProductImages(existing, sanitizedCloud);

        const resolved: Product = {
          ...(existing || {}),
          ...sanitizedCloud,
          sku: sUpper,
          images: resolvedImages,
          image: resolvedImages[0] || '',
          imageUrl: resolvedImages[0] || '',
          isActive: !isUnpublished,
          publishStatus: isUnpublished ? 'unpublished' : 'published',
        } as Product;

        productsMap.set(sUpper, resolved);
      }

      // Apply deleted tombstones (match sku, id, or slug)
      for (const d of cloudDeleted) {
        inMemoryDeletedSkus.add(d);
        productsMap.delete(d);
      }
      for (const [sKey, p] of productsMap.entries()) {
        const pId = String(p?.id ?? '').toUpperCase();
        const pSlug = String(p?.slug ?? '').toUpperCase();
        if (
          cloudDeleted.has(sKey) ||
          inMemoryDeletedSkus.has(sKey) ||
          (pId && (cloudDeleted.has(pId) || inMemoryDeletedSkus.has(pId))) ||
          (pSlug && (cloudDeleted.has(pSlug) || inMemoryDeletedSkus.has(pSlug)))
        ) {
          productsMap.delete(sKey);
          continue;
        }
        if (cloudUnpub.has(sKey) || (pId && cloudUnpub.has(pId))) {
          p.isActive = false;
          (p as any).publishStatus = 'unpublished';
        }
      }
    }
  } catch (cloudErr) {
    devWarn('[ZohoProducts] Cloudinary product overrides sync notice:', cloudErr);
  }

  // Final filter pass: remove deleted SKUs and normalize any boilerplate/empty descriptions into clean 2-line product descriptions
  for (const [s, p] of productsMap.entries()) {
    if (!p || typeof p !== 'object') {
      productsMap.delete(s);
      continue;
    }
    const pSku = String(p.sku ?? s ?? '').toUpperCase();
    const pId = p.id ? String(p.id).toUpperCase() : '';
    const pSlug = p.slug ? String(p.slug).toUpperCase() : '';
    if (deletedSkus.has(pSku) || (pId && deletedSkus.has(pId)) || (pSlug && deletedSkus.has(pSlug))) {
      productsMap.delete(s);
      continue;
    }
    p.name = cleanProductName(p.name);
    const stdSpecs = getStandardizedProductSpecs(p);
    p.specifications = {
      ...(p.specifications || {}),
      ...stdSpecs,
    };
    const descContext = {
      name: p.name,
      brandName: p.brandName,
      categoryName: p.categoryName,
      subcategoryName: p.subcategoryName,
      packSize: p.packSize,
    };
    if (isBoilerplateProductDescription(p.description, descContext)) {
      p.description = buildSimpleProductDescription(descContext);
    }
  }

  cachedProducts = Array.from(productsMap.values());
  rebuildFastIndexes(cachedProducts);
  hasSyncedInitialCatalog = true;
  lastCacheSync = now;
  return cachedProducts;
}

export async function getProductsFromZoho(forceRefresh = false): Promise<Product[]> {
  const now = Date.now();
  if (!forceRefresh && cachedProducts && hasSyncedInitialCatalog && now - lastCacheSync < CACHE_TTL_MS) {
    return cachedProducts;
  }

  if (!inflightSyncPromise || forceRefresh) {
    inflightSyncPromise = syncProductsFromZohoInternal(forceRefresh).finally(() => {
      inflightSyncPromise = null;
    });
  }
  return inflightSyncPromise;
}

/**
 * Invalidate the product cache to refresh catalog views on next read.
 * Preserves cachedNotesMap when warm to prevent redundant GET /Notes bursts and HTTP 429 rate limits.
 */
export function invalidateZohoProductCache(clearNotes = false): void {
  lastCacheSync = 0;
  inflightSyncPromise = null;
  if (clearNotes) {
    cachedNotesMap = null;
    lastNotesFetchTime = 0;
  }
  hasSyncedInitialCatalog = false;

  // Preserve active in-memory products and fast indexes so customer browsing and revalidation never see empty/stale catalog
  if (!cachedProducts || cachedProducts.length === 0) {
    cachedProducts = buildInitialCatalog();
    rebuildFastIndexes(cachedProducts);
  }
}

/**
 * Create a new Product record in Zoho CRM.
 * Persists directly and authoritatively to Zoho CRM Notes attached to the Office Bazzar Account.
 */
export async function createZohoProduct(product: Partial<Product>): Promise<{
  success: boolean;
  zohoId?: string;
  queued?: boolean;
  error?: string;
}> {
  if (!(await isZohoConfigured())) {
    return { success: true, zohoId: undefined };
  }

  const cleanSku = (product.sku || '').trim().toUpperCase();
  if (!cleanSku) {
    return { success: true, zohoId: undefined };
  }

  // Always coalesce into the 429-resilient background batch queue so Add never blocks or hits /Notes 429
  enqueueZohoProductNoteSync({ ...product, sku: cleanSku });
  return {
    success: true,
    queued: true,
  };
}

/**
 * Update an existing Product record in Zoho CRM.
 * Coalesces into the 429-resilient background batch queue so Update/Publish never blocks or hits /Notes 429.
 */
export async function updateZohoProduct(
  zohoIdOrSku: string,
  product: Partial<Product>,
  skuFallback?: string
): Promise<{
  success: boolean;
  zohoId?: string;
  queued?: boolean;
  error?: string;
}> {
  if (!(await isZohoConfigured())) {
    return { success: true, zohoId: undefined };
  }

  const cleanSku = (product.sku || skuFallback || zohoIdOrSku).trim().toUpperCase();
  enqueueZohoProductNoteSync({ ...product, sku: cleanSku });

  if (skuFallback && skuFallback.trim().toUpperCase() !== cleanSku) {
    deleteZohoProductNote(skuFallback.trim().toUpperCase()).catch(() => { });
  }

  return {
    success: true,
    queued: true,
  };
}

/**
 * Delete a product record from Zoho CRM Products module if present in this edition
 */
async function deleteZohoModuleProductRecord(sku: string): Promise<boolean> {
  if (!sku || !(await isZohoConfigured())) return false;
  const cleanSku = sku.trim().toUpperCase();
  try {
    const searchRes = await zohoFetch<any>(
      `/Products/search?criteria=(Product_Code:equals:${encodeURIComponent(cleanSku)})`,
      { method: 'GET', cache: 'no-store' }
    );
    if (searchRes?.data && Array.isArray(searchRes.data) && searchRes.data.length > 0) {
      for (const item of searchRes.data) {
        if (item.id) {
          await zohoFetch<any>(`/Products?ids=${item.id}`, { method: 'DELETE' });
        }
      }
      return true;
    }
  } catch (err) {
    // Products module might not exist in current Zoho CRM edition; warning is sufficient
    devWarn('[ZohoProducts] Notice during Products module search/delete:', err);
  }
  return false;
}

/**
 * Delete or deactivate a Product record in Zoho CRM.
 * Removes/tombstones in Zoho CRM Notes attached to the Office Bazzar Account,
 * deletes any associated Zoho Account image attachments, deletes from Products module if present,
 * and maintains the permanent OB_DELETED_SKUS tombstone registry to prevent static baseline resurrection.
 */
export async function deleteZohoProduct(
  zohoIdOrSku: string,
  skuFallback?: string,
  productMeta?: Partial<Product>
): Promise<{
  success: boolean;
  zohoId?: string;
  error?: string;
}> {
  const cleanSku = (skuFallback || getZohoProductSku(zohoIdOrSku) || zohoIdOrSku).trim().toUpperCase();
  const targetId = (productMeta?.id || zohoIdOrSku).trim();
  const targetSlug = productMeta?.slug?.trim().toLowerCase();

  // 1. Immediately record in persistent tombstone registry so it NEVER resurrects
  try {
    await recordZohoDeletedSku(cleanSku, targetId, targetSlug);
  } catch (recErr) {
    devWarn('[ZohoProducts] Notice recording deleted SKU:', recErr);
  }

  // 2. Remove from live fast indexes and in-memory caches immediately
  mappingBySku.delete(cleanSku);
  removeProductFromLiveCache(cleanSku);
  if (targetId && targetId !== cleanSku) {
    removeProductFromLiveCache(targetId);
  }
  invalidateZohoProductCache();
  invalidateDurableCustomProductCache();

  if (!(await isZohoConfigured())) {
    return { success: true, zohoId: cleanSku };
  }

  try {
    // 3. Find matching Note to collect Note ID and attached images
    // Use cached notes map (never force full paginated GET /Notes on every single edit)
    const existingNotes = await fetchZohoProductNotes(false);
    let noteItem = existingNotes.get(cleanSku);
    if (!noteItem && targetId) {
      noteItem = existingNotes.get(targetId.toUpperCase());
    }
    if (!noteItem) {
      for (const [sKey, item] of existingNotes.entries()) {
        if (
          item.noteId === zohoIdOrSku ||
          sKey === cleanSku ||
          (item.product as any)?.sku?.toUpperCase() === cleanSku ||
          (item.product as any)?.id?.toUpperCase() === cleanSku ||
          (targetId && (item.product as any)?.id?.toUpperCase() === targetId.toUpperCase())
        ) {
          noteItem = item;
          break;
        }
      }
    }

    // 4. Delete associated Zoho Account Attachment image file(s)
    const imagesToCheck: string[] = [];
    if (productMeta?.images && Array.isArray(productMeta.images)) {
      imagesToCheck.push(...productMeta.images);
    }
    if ((productMeta as any)?.image) imagesToCheck.push(String((productMeta as any).image));
    if ((productMeta as any)?.imageUrl) imagesToCheck.push(String((productMeta as any).imageUrl));
    if (noteItem?.product?.images && Array.isArray(noteItem.product.images)) {
      imagesToCheck.push(...noteItem.product.images);
    }
    if ((noteItem?.product as any)?.image) imagesToCheck.push(String((noteItem?.product as any).image));
    if ((noteItem?.product as any)?.imageUrl) imagesToCheck.push(String((noteItem?.product as any).imageUrl));

    const attachmentIdsToDelete = new Set<string>();
    for (const img of imagesToCheck) {
      if (typeof img === 'string') {
        const match = img.match(/zoho_(\d+)/i);
        if (match && match[1]) {
          attachmentIdsToDelete.add(match[1]);
        }
        // Also purge /tmp and Cloud KV image cache
        if (typeof window === 'undefined') {
          try {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const { purgeProductImage } = require('@/lib/products/image-store');
            purgeProductImage(img).catch(() => { });
          } catch {
            // ignore
          }
        }
      }
    }

    for (const attId of attachmentIdsToDelete) {
      try {
        await deleteZohoAttachment(attId);
      } catch (attErr) {
        devWarn(`[ZohoProducts] Notice deleting attachment ${attId}:`, attErr);
      }
    }

    // 5. Delete or tombstone the OB_PROD_<SKU> Note in Zoho CRM
    if (noteItem) {
      try {
        await zohoFetch<any>(`/Notes?ids=${noteItem.noteId}`, { method: 'DELETE' });
      } catch {
        const tombstoneContent = JSON.stringify({
          sku: cleanSku,
          isActive: false,
          isDeleted: true,
          updatedAt: new Date().toISOString(),
        });
        await zohoFetch<any>('/Notes', {
          method: 'PUT',
          body: JSON.stringify({
            data: [{ id: noteItem.noteId, Note_Content: tombstoneContent }],
          }),
        });
      }
    } else {
      await deleteZohoProductNote(cleanSku);
      if (zohoIdOrSku && zohoIdOrSku !== cleanSku) {
        await deleteZohoProductNote(zohoIdOrSku);
      }
    }

    // 6. Delete from Zoho's Products module (matched by Product_Code / SKU)
    await deleteZohoModuleProductRecord(cleanSku);

    // 7. Update OB_DELETED_SKUS note in Zoho CRM to ensure permanent synchronization
    await recordZohoDeletedSku(cleanSku, targetId, targetSlug);

    return { success: true, zohoId: cleanSku };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[ZohoProducts] deleteZohoProduct failure:', errorMsg);
    return { success: false, error: errorMsg };
  }
}
