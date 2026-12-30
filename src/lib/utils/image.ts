/**
 * Central Image URL Resolution & Versioning Utility
 *
 * Provides immutable CDN cache invalidation, format normalization,
 * and robust URL validation for all internal, CDN, external, and API-served product images.
 */

export const CATALOG_IMAGE_VERSION = '20261116_v32_durable_product_images';
export const FALLBACK_PRODUCT_IMAGE = '/assets/placeholder-product.svg';

/**
 * Normalizes a product name to its concise, clean core product title:
 * - Strips redundant leading SEO/filler words ("Wholesale", "Bulk", "Premium", "Best", etc.)
 *   while preserving genuine brand names such as "Best Print".
 * - Strips trailing dash/pipe extras, size/capacity/packaging suffixes, and category/SEO tags.
 * Example: "Wholesale Garbage Bag - Small - Housekeeping Material" -> "Garbage Bag"
 */
export function cleanProductName(rawName: string | null | undefined): string {
  if (!rawName || typeof rawName !== 'string') return '';
  const original = rawName.trim().replace(/\s+/g, ' ');
  if (!original) return '';

  let name = original;

  // 1. Strip pipe-separated SEO suffixes
  name = name.replace(/\s*\|\s*.*$/, '');

  // 2. Strip leading SEO / filler words (repeat in case of stacked prefixes like "Bulk Wholesale Online ...")
  // Note: negative lookahead preserves genuine brand name "Best Print"
  for (let i = 0; i < 4; i++) {
    const next = name
      .replace(/^(?:buy\s+online|order\s+online|shop\s+online|online|wholesaler\s*bazzar|wholesalerbazzar|wholesaler|wholesale|bulk|premium|buy|shop|genuine|original|high\s+quality|top\s+quality|cheapest|corporate|b2b|commercial\s+grade)\s+/i, '')
      .replace(/^best\s+(?!print\b)/i, '')
      .trim();
    if (next === name) break;
    name = next;
  }

  // 3. Strip dash-separated trailing extras (e.g. " - Small - Housekeeping Material", " - CH561ZZ", " - Office Stationery")
  name = name.replace(/\s+[-\u2013\u2014]\s+.*$/, '');

  // 4. Strip comma-separated packaging/capacity/spec/category tags
  name = name.replace(/,\s*(?:packaging\s*type|capacity|size|pack\s*of|set\s*of|color|colour|material|weight|grade|b2b|wholesale|housekeeping|office\s+stationery|packaging).*$/i, '');

  // 5. Strip parenthesized/bracketed product codes, SKU numbers, or size/variant/pack suffixes
  // e.g. "(OB-BOA-1046)", "[OB-SHR-1069]", "(SKU: 123)", "(1046)", "(All Size)"
  name = name
    .replace(/\s*[\(\[]\s*(?:sku\s*[:#-]?\s*)?ob-[a-z0-9_-]+\s*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*(?:sku|code|item|ref)\s*[:#-]?\s*[a-z0-9_-]+\s*[\)\]]/gi, '')
    .replace(/\s*[\(\[]\s*#?\d{3,}\s*[\)\]]\s*$/gi, '')
    .replace(
      /\s*\((?:[^)]*(?:all\s*size|small|medium|large|big|mini|xl|xxl|hard|soft|ml|ltr|litre|litres|liters|\bl\b|kg|gm|gms|pcs|pack|set|box|roll|sheet|size|color|colour|assorted|b2b|wholesale)[^)]*)\)\s*/gi,
      ' '
    );

  // 6. Strip trailing redundant SEO/category/wholesale phrases
  for (let i = 0; i < 3; i++) {
    const next = name
      .replace(/\s+(?:bulk\s+wholesale|wholesale\s+bundle|wholesale|bulk|b2b|housekeeping\s+materials?|housekeeping\s+supplies|office\s+stationery|packaging\s+supplies|packaging\s+materials?|printers\s*&\s*technology|corporate\s+supplies|chennai|india|online)$/i, '')
      .trim();
    if (next === name) break;
    name = next;
  }

  // 7. Strip standalone trailing size adjectives when preceded by a product noun (e.g. "Garbage Bag Small" -> "Garbage Bag")
  name = name.replace(/\s+(?:small|medium|large|extra\s+large|big)$/i, '');

  // 8. Clean stray trailing punctuation and collapse whitespace
  name = name.replace(/[-–—,|:/\s]+$/, '').replace(/\s+/g, ' ').trim();

  return name.length >= 2 ? name : original;
}

/**
 * Normalizes any product image path or URL cleanly for cross-browser rendering (Chrome, Edge, Safari, mobile):
 * - Converts Windows backslashes (`\`) to forward slashes (`/`)
 * - Strips accidental `public/` prefix (`public/assets/...` -> `/assets/...`)
 * - Ensures relative paths start with `/`
 * - Safely encodes raw spaces without breaking query strings or already-encoded URLs
 */
export function normalizeProductImageUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '';
  let trimmed = rawUrl
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]+/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  // Convert Windows backslashes to forward slashes on non-data URLs
  trimmed = trimmed.replace(/\\/g, '/');

  // Protocol-relative external URLs (e.g. //ik.imagekit.io/... or //res.cloudinary.com/...)
  if (/^\/\/[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:\/|$)/i.test(trimmed)) {
    trimmed = `https:${trimmed}`;
  }

  // Scheme-less external host URLs (e.g. ik.imagekit.io/..., res.cloudinary.com/..., www.domain.com/...)
  if (
    !/^https?:\/\//i.test(trimmed) &&
    !trimmed.startsWith('/') &&
    /^(?:www\.|[a-z0-9-]+\.(?:cloudinary\.com|imagekit\.io|amazonaws\.com|googleusercontent\.com|google\.com|officebazzar\.com|officebazzar\.co\.in|unsplash\.com|imgix\.net|cloudfront\.net|shopify\.com|media-amazon\.com|flixcart\.com))\//i.test(trimmed)
  ) {
    trimmed = `https://${trimmed}`;
  }

  // Convert Google Drive share/viewer URLs into directly renderable image URLs
  const gdriveFileMatch = trimmed.match(
    /^https?:\/\/drive\.google\.com\/(?:file\/d\/([a-zA-Z0-9_-]{10,})|open\?(?:[^#]*&)?id=([a-zA-Z0-9_-]{10,})|uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]{10,}))/i
  );
  if (gdriveFileMatch) {
    const fileId = gdriveFileMatch[1] || gdriveFileMatch[2] || gdriveFileMatch[3];
    if (fileId) {
      return `https://drive.google.com/thumbnail?id=${fileId}&sz=w1000`;
    }
  }

  // Upgrade external http:// URLs (non-localhost) to https:// to prevent CSP/mixed-content blocks
  if (/^http:\/\/(?!localhost\b|127\.0\.0\.1\b)/i.test(trimmed)) {
    trimmed = trimmed.replace(/^http:\/\//i, 'https://');
  }

  // Absolute HTTP(S) URLs: encode raw spaces cleanly
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/ /g, '%20');
  }

  // Strip accidental `public/` or `./public/` or `./` prefixes
  trimmed = trimmed.replace(/^\.?\/?public\//i, '/').replace(/^\.\//, '/');

  // Ensure leading forward slash for local asset paths
  if (!trimmed.startsWith('/')) {
    trimmed = `/${trimmed}`;
  }

  // Collapse accidental duplicate leading slashes (preserve protocol-relative none)
  trimmed = trimmed.replace(/^\/{2,}/, '/');

  return trimmed.replace(/ /g, '%20');
}

/**
 * Computes a deterministic short cache-busting token from a product's updatedAt/modifiedTime
 * so replacing an image in Admin immediately invalidates Chrome, Edge, and proxy caches.
 */
export function getProductImageVersionToken(
  product?: { updatedAt?: string | null; modifiedTime?: string | null; images?: unknown; imageUrl?: unknown; image?: unknown } | null
): string | undefined {
  const raw = product?.updatedAt || product?.modifiedTime;
  if (raw && typeof raw === 'string') {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms) && ms > 0) {
      return String(Math.floor(ms / 1000));
    }
    const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
    if (clean) return clean;
  }
  // Fallback: extract Cloudinary /upload/v<timestamp>/ version when updatedAt is missing
  const firstImg =
    (Array.isArray(product?.images) && typeof product.images[0] === 'string' ? product.images[0] : '') ||
    (typeof product?.imageUrl === 'string' ? product.imageUrl : '') ||
    (typeof product?.image === 'string' ? product.image : '');
  const cldMatch = firstImg.match(/res\.cloudinary\.com\/[^/]+\/image\/upload\/v(\d+)\//i);
  if (cldMatch?.[1]) {
    return cldMatch[1];
  }
  return undefined;
}

export function getVersionedImageUrl(
  url: string | null | undefined,
  versionToken?: string | number | null
): string {
  const normalized = normalizeProductImageUrl(url);
  const v = versionToken ? String(versionToken).trim() : CATALOG_IMAGE_VERSION;
  if (!normalized) return `${FALLBACK_PRODUCT_IMAGE}?v=${CATALOG_IMAGE_VERSION}`;
  if (normalized.startsWith('data:') || normalized.startsWith('blob:')) {
    return normalized;
  }

  const isRemote = normalized.startsWith('http://') || normalized.startsWith('https://');
  if (isRemote) {
    // Only append cache-buster on remote URLs when an explicit product versionToken is provided
    // and the URL does not carry signed query parameters (Signature, X-Amz-, token, sig).
    if (!versionToken) return normalized;
    if (/[?&](?:signature|x-amz-|token|sig)=/i.test(normalized)) return normalized;
    if (/[?&]v=/.test(normalized)) {
      return normalized.replace(/([?&])v=[^&]*/i, `$1v=${encodeURIComponent(v)}`);
    }
    const sep = normalized.includes('?') ? '&' : '?';
    return `${normalized}${sep}v=${encodeURIComponent(v)}`;
  }

  if (/[?&]v=/.test(normalized)) {
    return versionToken
      ? normalized.replace(/([?&])v=[^&]*/i, `$1v=${encodeURIComponent(v)}`)
      : normalized;
  }
  const sep = normalized.includes('?') ? '&' : '?';
  return `${normalized}${sep}v=${encodeURIComponent(v)}`;
}

/**
 * Verified HTTP 404 Cloudinary URLs (purged/deleted assets under res.cloudinary.com/dfrwayzr)
 * that previously hijacked images[0] for 19 catalog SKUs across Zoho/Cloudinary state.
 * Filtering these out centrally prevents dead 404s from overriding verified assets or new pasted URLs.
 */
const KNOWN_DEAD_CLOUDINARY_PUBLIC_IDS = new Set<string>([
  'ilwcuadahx4mzhepw9mn', // OB-158
  'v9lkxeoi8qihjjupuohl', // OB-159
  'nn6rh9g4jn5yyjuybdh6', // OB-160
  'gcu5gowvv2yr97ufmzm7', // OB-161
  'akxdoimr5nsngtuwcuhh', // OB-PAP-01
  'dhus2tsbvuz8tnsfgrsg', // OB-PAP-02
  'rgpvyy3eceksbbsnglc7', // OB-PAP-04
  'thuq4aiqcizqvekuwus8', // OB-PAP-06
  'r8ufz0wntfzsgclw146b', // OB-PAP-05
  'uq8ndvbxy4wus63haio9', // OB-PAP-10
  'a3l434wsrth5rb8khtez', // OB-PAP-09
  'xhoyxnncsjfduj2gyiot', // OB-PAP-12
  'gu7nvyhngdc2liezoloa', // OB-PAP-13
  'qankyyd0ae0bsxde8mf3', // OB-PAP-14
  'onkfqzfsvsgsdiegwigj', // OB-PAP-15
  'iq9vjfwe2ldgklop632b', // OB-FIL-30
  'ywvo7qopfobhkf6nozlb', // OB-FIL-32
  'z8nxeqpjal9l5ctmxoh4', // OB-PEN-38 (front)
  'uvhdcmobdampnw2rmuzh', // OB-PEN-38 (secondary)
  'l2fpmokwleentsw3razp', // OB-PEN-40 (front)
  'cod0zlpu6s4vgtaen5ny', // OB-PEN-40 (secondary)
]);

export function isKnownDeadProductImageUrl(url: string): boolean {
  if (!url || !url.includes('res.cloudinary.com/dfrwayzr/')) return false;
  const match = url.match(/\/office-bazzar-products\/([a-z0-9_-]+)\.[a-z0-9]+/i);
  return Boolean(match?.[1] && KNOWN_DEAD_CLOUDINARY_PUBLIC_IDS.has(match[1].toLowerCase()));
}

/**
 * Verified HTTP 200 image map for the 19 affected SKUs (used on read/render whenever no newer live URL exists,
 * and as a safe fallback if a pasted external URL fails). Does not mutate custom_products.json.
 */
export const VERIFIED_SKU_IMAGE_MAP: Record<string, readonly string[]> = {
  'OB-158': ['/assets/products/catalog_2026/OB-158.webp'],
  'OB-159': ['/assets/products/catalog_2026/OB-159.webp'],
  'OB-160': ['/assets/products/catalog_2026/OB-160.webp'],
  'OB-161': ['/assets/products/catalog_2026/OB-161.webp'],
  'OB-PAP-01': ['/assets/products/catalog_2026/OB-PAP-01.webp'],
  'OB-PAP-02': ['/assets/products/catalog_2026/OB-PAP-02.webp'],
  'OB-PAP-04': ['/assets/products/catalog_2026/OB-PAP-04.webp', '/assets/products/catalog_2026/OB-PAP-04-alt-1.webp'],
  'OB-PAP-05': ['/assets/products/catalog_2026/OB-PAP-05.webp', '/assets/products/catalog_2026/OB-PAP-05-alt-1.webp'],
  'OB-PAP-06': ['/assets/products/catalog_2026/OB-PAP-06.webp', '/assets/products/catalog_2026/OB-PAP-06-alt-1.webp'],
  'OB-PAP-09': ['/assets/products/catalog_2026/OB-PAP-09.webp', '/assets/products/catalog_2026/OB-PAP-09-alt-1.webp'],
  'OB-PAP-10': ['/assets/products/catalog_2026/OB-PAP-10.webp', '/assets/products/catalog_2026/OB-PAP-10-alt-1.webp'],
  'OB-PAP-12': ['/assets/products/catalog_2026/OB-PAP-12.webp', '/assets/products/catalog_2026/OB-PAP-12-alt-1.webp'],
  'OB-PAP-13': ['/assets/products/catalog_2026/OB-PAP-13.webp', '/assets/products/catalog_2026/OB-PAP-13-alt-1.webp'],
  'OB-PAP-14': ['/assets/products/catalog_2026/OB-PAP-14.webp', '/assets/products/catalog_2026/OB-PAP-14-alt-1.webp'],
  'OB-PAP-15': ['/assets/products/catalog_2026/OB-PAP-15.webp', '/assets/products/catalog_2026/OB-PAP-15-alt-1.webp'],
  'OB-FIL-30': ['/assets/products/catalog_2026/OB-FIL-30.webp'],
  'OB-FIL-32': ['/assets/products/catalog_2026/OB-FIL-32.webp'],
  'OB-PEN-38': ['/assets/products/catalog_2026/OB-PEN-38.webp'],
  'OB-PEN-40': ['/assets/products/catalog_2026/OB-PEN-40.webp'],
};

const VERIFIED_SLUG_TO_SKU_MAP: Record<string, string> = {
  'ob-158-diversey-taski-r5-air-freshener-concentrate': 'OB-158',
  'ob-159-diversey-taski-r6-toilet-bowl-cleaner': 'OB-159',
  'ob-160-diversey-taski-r7-floor-cleaner-concentrate': 'OB-160',
  'ob-161-diversey-taski-r9-hard-water-limescale-cleaner': 'OB-161',
  'ob-pap-01-jk-max-copier-paper-67-gsm-a4': 'OB-PAP-01',
  'ob-pap-02-jk-cmax-copier-paper-72-gsm-a4': 'OB-PAP-02',
  'ob-pap-04-jk-copier-paper-75-gsm-a4': 'OB-PAP-04',
  'ob-pap-05-jk-excel-bond-paper-70-80-90-100-gsm-a4': 'OB-PAP-05',
  'ob-pap-06-jk-cedar-copier-paper-80-100-gsm-a4': 'OB-PAP-06',
  'ob-pap-09-tnpl-copier-paper-70-gsm-a4': 'OB-PAP-09',
  'ob-pap-10-tnpl-platinum-copier-paper-75-gsm-a4': 'OB-PAP-10',
  'ob-pap-12-jk-max-copier-paper-67-gsm-a4-ekent-pack': 'OB-PAP-12',
  'ob-pap-13-koopee-premium-glossy-photo-paper-a4': 'OB-PAP-13',
  'ob-pap-14-royal-executive-bond-paper-a4': 'OB-PAP-14',
  'ob-pap-15-compu-color-a4-color-paper-200-gsm': 'OB-PAP-15',
  'ob-fil-30-a-to-z-alphabetical-file-separator': 'OB-FIL-30',
  'ob-fil-32-diamond-ring-binder-file-2302': 'OB-FIL-32',
  'ob-pen-38-rorito-045-classic-ballpoint-pen-pack': 'OB-PEN-38',
  'ob-pen-40-natraj-spark-ball-pen-set': 'OB-PEN-40',
};

export function getVerifiedSkuFallbackImages(
  product?: { sku?: unknown; slug?: unknown; id?: unknown } | null
): string[] {
  if (!product || typeof product !== 'object') return [];
  const rawSku = typeof product.sku === 'string' ? product.sku.trim().toUpperCase() : '';
  if (rawSku && VERIFIED_SKU_IMAGE_MAP[rawSku]) {
    return [...VERIFIED_SKU_IMAGE_MAP[rawSku]];
  }
  const rawSlug = typeof product.slug === 'string' ? product.slug.trim().toLowerCase() : '';
  if (rawSlug && VERIFIED_SLUG_TO_SKU_MAP[rawSlug]) {
    return [...VERIFIED_SKU_IMAGE_MAP[VERIFIED_SLUG_TO_SKU_MAP[rawSlug]]];
  }
  const rawId = typeof product.id === 'string' ? product.id.trim().toLowerCase().replace(/^prod-/, '') : '';
  if (rawId && VERIFIED_SLUG_TO_SKU_MAP[rawId]) {
    return [...VERIFIED_SKU_IMAGE_MAP[VERIFIED_SLUG_TO_SKU_MAP[rawId]]];
  }
  return [];
}

/**
 * Validates whether a given image source is a non-empty, renderable image path or URL.
 * Accepts:
 * - Relative URLs (/assets/..., /api/products/images/..., /images/..., /uploads/...)
 * - Absolute HTTPS / HTTP URLs (https://..., http://...)
 * - Data URIs (data:image/...)
 * - Blob URIs (blob:...)
 * Rejects:
 * - Null, undefined, empty strings, whitespace, known-dead 404 URLs, or the fallback placeholder itself.
 */
export function isValidProductImageUrl(url: unknown): url is string {
  const normalized = normalizeProductImageUrl(url);
  if (!normalized) return false;
  if (
    normalized === FALLBACK_PRODUCT_IMAGE ||
    normalized.startsWith('/assets/placeholder-product.svg') ||
    isKnownDeadProductImageUrl(normalized)
  ) {
    return false;
  }
  return (
    normalized.startsWith('/') ||
    normalized.startsWith('https://') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('data:image/') ||
    normalized.startsWith('blob:')
  );
}

/**
 * Resolves a product image URL, returning the versioned URL if valid, or the fallback placeholder.
 */
export function resolveProductImageUrl(
  url: unknown,
  fallback: string = FALLBACK_PRODUCT_IMAGE
): string {
  if (isValidProductImageUrl(url)) {
    return getVersionedImageUrl(url);
  }
  return getVersionedImageUrl(fallback);
}

/**
 * Resolves a list of product image URLs, returning an array of valid versioned URLs.
 * If no valid images exist, returns an array containing only the fallback placeholder.
 */
export function resolveProductImages(
  images: unknown,
  fallback: string = FALLBACK_PRODUCT_IMAGE
): string[] {
  if (Array.isArray(images)) {
    const valid = images
      .filter(isValidProductImageUrl)
      .map((img) => getVersionedImageUrl(img));
    if (valid.length > 0) return valid;
  }
  return [getVersionedImageUrl(fallback)];
}

/**
 * Single-source-of-truth canonical product image list for a product record.
 * Strictly reads ONLY that product's own images[] / image / imageUrl fields.
 */
export function getCanonicalProductImages(
  product: { images?: unknown; image?: unknown; imageUrl?: unknown; sku?: unknown; slug?: unknown; id?: unknown; updatedAt?: string | null; modifiedTime?: string | null } | null | undefined,
  fallback: string = FALLBACK_PRODUCT_IMAGE
): string[] {
  if (!product) return [getVersionedImageUrl(fallback)];
  const versionToken = getProductImageVersionToken(product);
  const candidates: string[] = [];
  if (Array.isArray(product.images)) {
    for (const img of product.images) {
      if (isValidProductImageUrl(img)) {
        const norm = normalizeProductImageUrl(img);
        if (norm && !norm.startsWith('blob:')) candidates.push(norm);
      }
    }
  }
  if (isValidProductImageUrl(product.imageUrl)) {
    const norm = normalizeProductImageUrl(product.imageUrl);
    if (norm && !norm.startsWith('blob:')) candidates.push(norm);
  }
  if (isValidProductImageUrl(product.image)) {
    const norm = normalizeProductImageUrl(product.image);
    if (norm && !norm.startsWith('blob:')) candidates.push(norm);
  }
  if (candidates.length === 0) {
    const verifiedFallback = getVerifiedSkuFallbackImages(product);
    if (verifiedFallback.length > 0) {
      return verifiedFallback.map((u) => getVersionedImageUrl(u, versionToken));
    }
  }
  if (candidates.length > 0) {
    const unique = Array.from(new Set(candidates));
    // Prioritize durable external HTTPS URLs (Cloudinary, ImageKit, CDN) equally while preserving
    // explicit admin slot order (images[0] first); only demote legacy /api/products/images/ proxy URLs.
    unique.sort((a, b) => {
      const score = (u: string) =>
        /^https?:\/\//i.test(u) ? 0 : u.startsWith('/api/products/images/') ? 2 : 1;
      return score(a) - score(b);
    });
    return unique.map((u) => getVersionedImageUrl(u, versionToken));
  }
  return [getVersionedImageUrl(fallback)];
}

/**
 * Builds a deterministic, strict new-image-only retry chain for client `<img>` / Next `<Image>`
 * error recovery across browsers (Chrome, Microsoft Edge, mobile):
 *   1. Primary canonical `images[0]` with deterministic `updatedAt` cache-buster
 *   2. One cache-busted retry (`r=1`) of that exact same `images[0]`
 *   3. Remaining explicit images in `product.images[1..]`
 *   4. NEVER reverts to a legacy `/assets/products/catalog_2026/<SKU>.webp` asset when an Admin/URL override exists
 *   5. Only after every explicit image on the product fails: `FALLBACK_PRODUCT_IMAGE`
 */
export function getProductImageFallbackChain(
  product: { images?: unknown; image?: unknown; imageUrl?: unknown; sku?: unknown; slug?: unknown; id?: unknown; updatedAt?: string | null; modifiedTime?: string | null } | null | undefined,
  primaryOverride?: string
): string[] {
  const chain: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !chain.includes(u)) chain.push(u);
  };

  const versionToken = getProductImageVersionToken(product);
  const canonical = getCanonicalProductImages(product);
  const first = primaryOverride && isValidProductImageUrl(primaryOverride)
    ? getVersionedImageUrl(primaryOverride, versionToken)
    : canonical[0];

  if (first && !first.includes('placeholder-product.svg')) {
    pushUnique(first);
    // If a versioned remote URL fails on a strict CDN, also try the clean un-queried base URL
    if (/^https?:\/\//i.test(first) && /[?&]v=/.test(first)) {
      const stripped = first
        .replace(/([?&])v=[^&]*&?/i, '$1')
        .replace(/[?&]$/, '');
      if (stripped && stripped !== first) {
        pushUnique(stripped);
      }
    }
    // Add one deterministic cache-busted retry for transient Edge/network hiccups
    if (!first.startsWith('data:') && !first.startsWith('blob:')) {
      const retrySep = first.includes('?') ? '&' : '?';
      pushUnique(`${first}${retrySep}r=1`);
    }
  }

  for (const img of canonical) {
    if (!img.includes('placeholder-product.svg')) {
      pushUnique(img);
      if (/^https?:\/\//i.test(img) && /[?&]v=/.test(img)) {
        const stripped = img
          .replace(/([?&])v=[^&]*&?/i, '$1')
          .replace(/[?&]$/, '');
        if (stripped && stripped !== img) {
          pushUnique(stripped);
        }
      }
    }
  }

  // Append verified SKU map fallback if present (so even if an external URL fails, the verified 200 image renders)
  for (const verifiedUrl of getVerifiedSkuFallbackImages(product)) {
    pushUnique(getVersionedImageUrl(verifiedUrl, versionToken));
  }

  pushUnique(getVersionedImageUrl(FALLBACK_PRODUCT_IMAGE));
  return chain;
}

/**
 * Advances an HTMLImageElement to the next candidate URL in a fallback chain
 * when an image fails to load or finishes with naturalWidth === 0 (including SSR hydration races).
 * Bounded by data-ob-fallback-idx / data-ob-fallback-final so it can never loop.
 */
export function advanceImageFallbackOnElement(
  el: HTMLImageElement | null,
  fallbackChain: readonly string[]
): void {
  if (!el || fallbackChain.length === 0) return;
  const currentIdx = Number.parseInt(el.dataset.obFallbackIdx || '0', 10);
  const safeIdx = Number.isFinite(currentIdx) && currentIdx >= 0 ? currentIdx : 0;
  const nextIdx = safeIdx + 1;
  if (nextIdx < fallbackChain.length) {
    el.dataset.obFallbackIdx = String(nextIdx);
    const nextSrc = fallbackChain[nextIdx];
    if (nextSrc && el.getAttribute('src') !== nextSrc) {
      el.src = nextSrc;
    }
    return;
  }
  const finalFallback = getVersionedImageUrl(FALLBACK_PRODUCT_IMAGE);
  if (el.dataset.obFallbackFinal !== '1') {
    el.dataset.obFallbackFinal = '1';
    if (!el.src.includes('placeholder-product.svg')) {
      el.src = finalFallback;
    }
  }
}

/**
 * Resolves the exact canonical absolute HTTPS image URL for OpenGraph, Twitter Cards,
 * and Schema.org structured data so search/social thumbnails never pick another product's image.
 */
export function getAbsoluteProductImageUrl(
  product: { images?: unknown; image?: unknown; imageUrl?: unknown; sku?: unknown; slug?: unknown; id?: unknown } | null | undefined,
  siteUrl: string,
  fallbackPath: string = '/images/officebazzar-logo-transparent.webp'
): string {
  const cleanSiteUrl = siteUrl.replace(/\/+$/, '');
  const rawCandidates: string[] = [];
  if (product) {
    if (Array.isArray(product.images)) {
      for (const img of product.images) {
        if (isValidProductImageUrl(img)) rawCandidates.push(normalizeProductImageUrl(img));
      }
    }
    if (isValidProductImageUrl(product.image)) {
      rawCandidates.push(normalizeProductImageUrl(product.image));
    }
    if (isValidProductImageUrl(product.imageUrl)) {
      rawCandidates.push(normalizeProductImageUrl(product.imageUrl));
    }
    if (rawCandidates.length === 0) {
      rawCandidates.push(...getVerifiedSkuFallbackImages(product));
    }
  }
  const uniqueCandidates = Array.from(new Set(rawCandidates));
  uniqueCandidates.sort((a, b) => {
    const score = (u: string) =>
      /^https?:\/\//i.test(u) ? 0 : u.startsWith('/api/products/images/') ? 2 : 1;
    return score(a) - score(b);
  });
  const chosen = uniqueCandidates[0];
  if (!chosen) {
    return `${cleanSiteUrl}${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
  }
  if (/^https?:\/\//i.test(chosen)) {
    return chosen;
  }
  if (chosen.startsWith('data:') || chosen.startsWith('blob:')) {
    return `${cleanSiteUrl}${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
  }
  return `${cleanSiteUrl}${chosen.startsWith('/') ? chosen : `/${chosen}`}`;
}

const BOILERPLATE_DESC_REGEX =
  /supplied by office\s*bazzar|for corporate offices,\s*enterprises,\s*and\s*(?:facility|procurement)\s*managers\s*across\s*india|annual rate contracts|input tax credit|regional fulfillment hubs/i;

const LEGACY_MISMATCHED_AUTO_REGEX =
  /is a practical desk tool built for smooth, reliable paper fastening|Pack \/ Unit: .+SKU:/i;

/**
 * Returns true if a product description is empty, contains old generic filler boilerplate,
 * or is a legacy mismatched auto-generated template.
 */
export function isBoilerplateProductDescription(
  desc?: string | null,
  context?: {
    name?: string;
    brandName?: string;
    categoryName?: string;
    subcategoryName?: string;
    packSize?: string;
    sku?: string;
    url?: string;
  }
): boolean {
  if (!desc || typeof desc !== 'string') return true;
  const trimmed = desc.trim();
  if (!trimmed) return true;
  if (BOILERPLATE_DESC_REGEX.test(trimmed)) return true;

  if (LEGACY_MISMATCHED_AUTO_REGEX.test(trimmed)) {
    if (!context?.name) return true;
    const expected = buildSimpleProductDescription(context);
    if (expected && trimmed !== expected) {
      return true;
    }
  }

  return false;
}

function extractTitleHintFromUrl(url?: string): string {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  try {
    const pathPart = trimmed.startsWith('http') ? new URL(trimmed).pathname : trimmed.split('?')[0];
    const seg = (pathPart.split('/').filter(Boolean).pop() || '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/^OB-[A-Z0-9]+-\d+[-_]?/i, '')
      .replace(/[-_]+[a-f0-9]{6,}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (seg.length >= 3 && !/^\d+$/.test(seg)) {
      return seg.replace(/\b\w/g, (c) => c.toUpperCase());
    }
  } catch {
    // ignore malformed URL
  }
  return '';
}

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function extractProductSpecsSnippet(name: string): { size?: string; material?: string } {
  const sizeMatch = name.match(
    /\b(\d+(?:\.\d+)?\s*(?:ml|ltr|litre|litres|l|kg|gm|gms|g|gsm|mm|cm|inch|inches|ft|ply|sheets|pcs|pieces|pack|litre|liters)|A[345]|F\/S|FS|Legal|Letter)\b/i
  );
  const matMatch = name.match(
    /\b(stainless\s*steel|steel|abs|plastic|cardboard|kraft|corrugated|cotton|microfiber|rubber|copper|glass|wooden|mesh|acrylic|leather|nylon|poly|foam|metal|aluminum|aluminium)\b/i
  );
  return {
    size: sizeMatch ? sizeMatch[0].trim() : undefined,
    material: matMatch ? matMatch[0].trim().toLowerCase() : undefined,
  };
}

function buildPackNote(packSize: string | undefined, variant: number): string {
  const pack = (packSize || '').trim();
  if (!pack) return '';
  const forms = [
    `Supplied in ${pack} for straightforward inventory planning.`,
    `Packed as ${pack} to support routine workplace restocking.`,
    `Available in ${pack} for convenient team distribution.`,
    `Offered in ${pack} for consistent volume replenishment.`,
    `Unit pack: ${pack}.`,
  ];
  return forms[variant % forms.length];
}

function matchVariedProductCopy(
  text: string,
  displayName: string,
  packSize: string | undefined,
  seed: number,
  specs: { size?: string; material?: string }
): [string, string] | null {
  const v = seed % 5;
  const packNote = buildPackNote(packSize, seed);
  const specPhrase = specs.size ? ` (${specs.size})` : '';
  const matPhrase = specs.material ? `${specs.material} ` : '';

  // 1. Dish Wash Liquid / Gel / Bar
  if (/\b(dish\s*wash|dishwash|utensil\s*cleaner|vim|pril)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} breaks down stubborn grease and food residue on mugs, plates, and pantry cookware.`,
        `Concentrated formula rinses clean without residue, keeping office kitchens spotless. ${packNote}`.trim(),
      ],
      [
        `Formulated for busy workplace pantries, ${displayName} lifts oil and stains quickly in every wash.`,
        `Gentle on hands during frequent dishwashing while maintaining high kitchen hygiene. ${packNote}`.trim(),
      ],
      [
        `Keep cafeteria and breakroom utensils gleaming with ${displayName}${specPhrase}.`,
        `Fast-acting degreasing power reduces scrubbing time and stretches further per bottle. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 2. Hand Wash / Sanitizer / Soap
  if (/\b(hand\s*wash|handwash|sanitizer|sanitiser|hand\s*soap|liquid\s*soap|soap\s*bar|dettol|lifebuoy|savlon)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} provides dependable everyday hand hygiene for washrooms, reception desks, and shared stations.`,
        `Skin-friendly cleansing action supports workplace wellness standards without over-drying. ${packNote}`.trim(),
      ],
      [
        `Support daily hygiene compliance across high-traffic restrooms with ${displayName}${specPhrase}.`,
        `Rich, easy-rinse formulation ensures fresh, thorough hand cleansing throughout the workday. ${packNote}`.trim(),
      ],
      [
        `Designed for frequent staff and visitor use, ${displayName} delivers gentle, reliable germ protection.`,
        `Clean dispensing and balanced pH make it a practical washroom staple. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 3. Air / Room Freshener / Diffuser
  if (/\b(air\s*freshener|room\s*freshener|room\s*spray|odonil|freshener|deodorizer|deodoriser|diffuser|aroma)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} neutralizes stale odors and maintains a welcoming fragrance in cabins, lobbies, and washrooms.`,
        `Long-lasting scent dispersion keeps shared interiors fresh across full business hours. ${packNote}`.trim(),
      ],
      [
        `Refresh conference rooms and restroom zones effortlessly with ${displayName}${specPhrase}.`,
        `Consistent odor control helps uphold clean facility ambiance with minimal upkeep. ${packNote}`.trim(),
      ],
      [
        `Built for continuous indoor freshness, ${displayName} masks tough washroom and pantry odors reliably.`,
        `Simple to place or refill as part of scheduled housekeeping rounds. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 4. Garbage Bags / Trash Liners
  if (/\b(garbage\s*bag|garbage\s*bags|trash\s*bag|trash\s*bags|bin\s*liner|waste\s*bag)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} offers tear-resistant containment for wet and dry workplace waste collection.`,
        `Fits neatly inside office and pantry bins for clean, drip-free disposal. ${packNote}`.trim(),
      ],
      [
        `Built with durable seam strength, ${displayName}${specPhrase} handles heavy daily refuse without splitting.`,
        `Speeds up housekeeping bin changes while keeping waste stations sanitary. ${packNote}`.trim(),
      ],
      [
        `Keep floor bins lined and odor-controlled using ${displayName}.`,
        `Reliable puncture resistance makes routine waste handling faster and cleaner. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 5. Toilet / Floor / Glass / Surface / Drain Cleaners & Hygiene Chemicals
  if (
    /\b(toilet\s*cleaner|floor\s*cleaner|glass\s*cleaner|surface\s*cleaner|drain\s*cleaner|sanitary\s*cube|sanitary\s*cubes|naphthalene|urinal\s*screen|harpic|lizol|colin|domex|phenyl|bleach|disinfectant|detergent|cleaning\s*chemical|cleaning\s*chemicals|bathroom\s*cleaner|multipurpose\s*cleaner|taski|diversey)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} targets tough grime, scale, and bacteria across commercial floors, tiles, and washroom fixtures.`,
        `Leaves treated surfaces hygienically clean with a fresh finish after every shift. ${packNote}`.trim(),
      ],
      [
        `Engineered for routine facility sanitation, ${displayName}${specPhrase} cuts through stubborn stains quickly.`,
        `Consistent dilution performance helps housekeeping teams maintain high cleanliness benchmarks. ${packNote}`.trim(),
      ],
      [
        `Maintain streak-free, disinfected work areas with ${displayName}.`,
        `Dependable cleaning strength reduces manual effort across restrooms, corridors, and workfloors. ${packNote}`.trim(),
      ],
      [
        `Trusted for daily commercial upkeep, ${displayName} removes buildup and neutralizes odors at the source.`,
        `Formulated for safe, effective results on regular maintenance schedules. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 6. Tissue / Napkin / Toilet Roll / Paper Towel
  if (/\b(tissue|napkin|napkins|toilet\s*roll|kitchen\s*roll|paper\s*towel|facial\s*tissue|c-fold|m-fold|hrt\s*roll)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} combines soft texture with high absorbency for quick hand drying and spill cleanup.`,
        `Well suited for washroom dispensers, meeting tables, and pantry counters. ${packNote}`.trim(),
      ],
      [
        `Reduce paper waste with ${displayName}${specPhrase}, offering strong wet strength per sheet.`,
        `Clean, hygienic dispensing supports everyday comfort for staff and visitors. ${packNote}`.trim(),
      ],
      [
        `A dependable hygiene consumable, ${displayName} delivers lint-free wiping across desks and dining areas.`,
        `Neatly folded and easy to restock in standard holders and dispensers. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 7. Dustbin / Waste Bin / Wringer Trolley / Caddy Basket
  if (/\b(dust\s*bin|dustbin|waste\s*bin|pedal\s*bin|swing\s*bin|wheeled\s*bin|wringer\s*trolley|caddy\s*basket)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `Built with rugged ${matPhrase}construction, ${displayName}${specPhrase} withstands heavy daily facility use.`,
        `Designed for hygienic waste segregation and smooth handling across corridors and utility zones. ${packNote}`.trim(),
      ],
      [
        `${displayName} keeps workfloors, washrooms, and pantries clutter-free with durable commercial build quality.`,
        `Easy-to-clean surfaces and practical capacity simplify routine housekeeping rounds. ${packNote}`.trim(),
      ],
      [
        `Engineered for high-footfall areas, ${displayName} delivers stable, long-service waste management.`,
        `Ergonomic design minimizes mess and speeds up daily emptying and sanitization. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 8. Dispensers & Hand Dryers
  if (/\b(dispenser|hand\s*dryer)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `Crafted with durable ${matPhrase}housing, ${displayName} delivers reliable, hygienic washroom performance.`,
        `Wall-mountable build allows fast refilling and neat presentation in busy restrooms. ${packNote}`.trim(),
      ],
      [
        `${displayName} promotes controlled, touch-friendly hygiene in high-traffic office washrooms.`,
        `Sturdy commercial construction minimizes maintenance downtime and keeps stations tidy. ${packNote}`.trim(),
      ],
      [
        `Upgrade restroom efficiency with ${displayName}, engineered for steady daily operation.`,
        `Smooth dispensing and easy-wipe exterior help teams uphold facility hygiene standards. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 9. Mops / Brooms / Brushes / Wipers / Cloths / Gloves / Scrub Pads
  if (
    /\b(mop|broom|toilet\s*brush|cleaning\s*brush|scrubbing\s*pad|scrub\s*pad|scotch\s*brite|table\s*wiper|floor\s*wiper|glass\s*wiper|wiper|duster|banian\s*cloth|checked\s*cloth|microfiber|sponge|rubber\s*gloves|hand\s*gloves|gloves|apron)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} is built with resilient ${matPhrase}materials for thorough daily surface care and scrubbing.`,
        `Holds up to repeated wash cycles and heavy janitorial shifts without losing effectiveness. ${packNote}`.trim(),
      ],
      [
        `Equip housekeeping staff with ${displayName} for streak-free wiping, sweeping, and deep corner reach.`,
        `Ergonomic grip and dependable wear resistance speed up daily facility cleaning. ${packNote}`.trim(),
      ],
      [
        `Designed for demanding commercial upkeep, ${displayName} tackles dust, spills, and tough grime efficiently.`,
        `Practical, reusable build lowers replacement frequency across maintenance teams. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 10. Paper Shredders
  if (/\b(shredder|paper\s*shredder)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName} protects confidential records by shredding documents quickly with low-jam precision.`,
        `Reliable motor performance and easy-empty bin suit daily finance, HR, and admin desks. ${packNote}`.trim(),
      ],
      [
        `Safeguard sensitive paperwork on-site using ${displayName}, built for smooth continuous feeding.`,
        `Quiet operation and durable cutting blades keep document disposal effortless. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 11. Printers / Toners / Cartridges / Laminators / Binding Machines / Tech
  if (
    /\b(printer|toner|cartridge|drum\s*unit|laminator|laminating|binding\s*machine|scanner|calculator|keyboard|mouse|usb\s*drive|pen\s*drive|cable|adapter|ups|battery|extension\s*board|extension\s*cord|tripod)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} delivers crisp, consistent output and dependable hardware performance for daily office workflows.`,
        `Engineered for smooth compatibility, quick setup, and steady productivity across workgroups. ${packNote}`.trim(),
      ],
      [
        `Keep desk operations running without interruption using ${displayName}${specPhrase}.`,
        `Durable build quality and reliable operation reduce downtime in busy admin environments. ${packNote}`.trim(),
      ],
      [
        `Designed for everyday commercial reliability, ${displayName} supports clean, accurate task execution.`,
        `Easy integration with existing office setups makes replenishment straightforward. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 12. Packaging Supplies (Boxes, Cartons, Tapes, Bubble Wrap, Stretch Film, Courier Bags)
  if (
    /\b(corrugated|shipping\s*box|carton\s*box|carton|bopp\s*tape|packing\s*tape|masking\s*tape|cellotape|cello\s*tape|brown\s*tape|floor\s*marking|bubble\s*wrap|stretch\s*film|strapping\s*roll|courier\s*bag|poly\s*bag|zip\s*lock|packaging|adhesive|glue|fevistick|fevicol)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} provides strong transit protection and secure sealing for warehouse dispatches and parcels.`,
        `Consistent tensile strength and clean adhesion keep shipments intact from packing bench to delivery. ${packNote}`.trim(),
      ],
      [
        `Built for fast-paced dispatch teams, ${displayName}${specPhrase} simplifies wrapping, bundling, and carton closure.`,
        `Reliable commercial-grade construction minimizes transit damage and rework. ${packNote}`.trim(),
      ],
      [
        `Secure stockroom inventory and outbound orders with ${displayName}.`,
        `Dependable grip and tear resistance support efficient, high-volume packing lines. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 13. Files, Folders, Binders, Clipboards
  if (
    /\b(tag\s*file|box\s*file|report\s*file|stick\s*file|expanding\s*file|ring\s*binder|lever\s*arch|punch\s*folder|l\s*folder|button\s*folder|card\s*folder|document\s*folder|clipboard|sheet\s*protector|index\s*divider|cobra\s*file|flat\s*file|file|folder|binder|name\s*plate)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName}${specPhrase} keeps invoices, project sheets, and records neatly grouped and crease-free.`,
        `Sturdy ${matPhrase}construction withstands frequent desk handling and long-term cabinet archiving. ${packNote}`.trim(),
      ],
      [
        `Organize daily paperwork cleanly with ${displayName}, sized for fast document sorting and retrieval.`,
        `Smooth edges and reliable fastening help teams maintain tidy workstations and shelves. ${packNote}`.trim(),
      ],
      [
        `Built for structured filing workflows, ${displayName} protects loose pages from tearing and dust.`,
        `A practical archival essential for accounts, HR, and front-desk administration. ${packNote}`.trim(),
      ],
      [
        `Streamline document presentation and storage using ${displayName}${specPhrase}.`,
        `Durable spine and clean finish support repeated reference without wear. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 14. Staplers, Punches, Clips, Pins, Scissors, Cutters
  if (
    /\b(stapler|staplers|staple\s*pin|staple\s*pins|staples|punching\s*machine|paper\s*punch|scissor|scissors|paper\s*cutter|gem\s*clip|gem\s*clips|binder\s*clip|binder\s*clips|push\s*pin|push\s*pins|board\s*pin|all\s*pin|thumb\s*tack|paper\s*pin|stamp\s*pad)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} delivers smooth, jam-free fastening and crisp alignment for multi-sheet paperwork.`,
        `Solid ${matPhrase}mechanism handles routine desk binding with comfortable everyday ergonomics. ${packNote}`.trim(),
      ],
      [
        `Built for steady workstation use, ${displayName} keeps reports, vouchers, and packets securely held.`,
        `Precision construction ensures clean action and long service life at every desk. ${packNote}`.trim(),
      ],
      [
        `Speed through daily document prep with ${displayName}, engineered for reliable grip and effortless operation.`,
        `Compact, durable design fits neatly into desk organizers and supply drawers. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 15. Writing Instruments
  if (
    /\b(ball\s*pen|gel\s*pen|roller\s*pen|fountain\s*pen|pen|pens|pencil|pencils|marker|markers|highlighter|highlighters|refill|refills|eraser|sharpener|correction\s*pen|correction\s*tape|whitener|sketch\s*pen)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName} lays down smooth, consistent ink for legible notes, approvals, and daily sign-offs.`,
        `Ergonomic barrel grip reduces hand fatigue during extended writing and meeting sessions. ${packNote}`.trim(),
      ],
      [
        `Designed for smudge-free clarity, ${displayName} offers dependable tip durability from first line to last.`,
        `A reliable desk essential for reception counters, conference rooms, and team kits. ${packNote}`.trim(),
      ],
      [
        `Keep everyday documentation crisp and effortless with ${displayName}.`,
        `Quick-drying ink flow and balanced weight support fast, clean writing across paper types. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 16. Paper, Notebooks, Diaries, Sticky Notes, Envelopes
  if (
    /\b(copy\s*paper|copier\s*paper|a4\s*paper|a3\s*paper|notebook|notebooks|diary|diaries|register|notepad|writing\s*pad|sticky\s*note|sticky\s*notes|post-it|envelope|envelopes|ream|bond\s*paper|thermal\s*roll)\b/i.test(
      text
    )
  ) {
    const templates: [string, string][] = [
      [
        `${displayName}${specPhrase} features bright, smooth sheet finish for sharp print contrast and clean writing.`,
        `Consistent thickness helps prevent printer jams and ink bleed during daily office runs. ${packNote}`.trim(),
      ],
      [
        `Ideal for meeting notes, records, and routine printouts, ${displayName} delivers dependable paper quality.`,
        `Cleanly cut edges and uniform texture support neat presentation and archiving. ${packNote}`.trim(),
      ],
      [
        `Stock workstations with ${displayName} for crisp documentation, mailing, and organized daily logs.`,
        `Reliable paper grade handles pens, markers, and high-speed printers smoothly. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  // 17. Bottles, Flasks, Cups, Pantry Utilities
  if (/\b(water\s*bottle|copper\s*bottle|flask|coffee\s*mug|paper\s*cup|kettle|serving\s*tray|lunch\s*box|tea|coffee|sugar|biscuit)\b/i.test(text)) {
    const templates: [string, string][] = [
      [
        `${displayName}${specPhrase} brings practical convenience to office desks, breakrooms, and client hospitality.`,
        `Easy to handle and clean for dependable everyday pantry service. ${packNote}`.trim(),
      ],
      [
        `Crafted for daily refreshment routines, ${displayName} pairs neat presentation with sturdy ${matPhrase}durability.`,
        `Well suited for meeting rooms, workstations, and staff cafeterias. ${packNote}`.trim(),
      ],
    ];
    return templates[seed % templates.length];
  }

  return null;
}

/**
 * Builds a tailored, varied 2-line professional B2B product description strictly about the product's
 * real purpose, build, size/capacity, and workplace use-case.
 * Rotates writing angles deterministically by SKU/name hash + optional variationIndex so consecutive
 * products never share repetitive phrasing or uniform tone.
 */
export function buildSimpleProductDescription(input: {
  name?: string;
  brandName?: string;
  categoryName?: string;
  subcategoryName?: string;
  packSize?: string;
  sku?: string;
  url?: string;
  variationIndex?: number;
}): string {
  const rawName = (input.name || '').trim() || extractTitleHintFromUrl(input.url);
  if (!rawName) return '';

  const brand = (input.brandName || '').trim();
  const hasBrand =
    Boolean(brand) &&
    brand.toLowerCase() !== 'officebazzar' &&
    brand.toLowerCase() !== 'generic' &&
    !rawName.toLowerCase().includes(brand.toLowerCase());
  const displayName = hasBrand ? `${brand} ${rawName}` : rawName;

  const seed = stableHash(`${input.sku || ''}:${rawName.toLowerCase()}`) + (input.variationIndex || 0);
  const specs = extractProductSpecsSnippet(rawName);

  // Priority 1: Match strictly against the product's own name first
  const nameMatch = matchVariedProductCopy(rawName, displayName, input.packSize, seed, specs);
  if (nameMatch) {
    return `${nameMatch[0]}\n${nameMatch[1]}`;
  }

  // Priority 2: Match against subcategory name if product name is a model/code
  if (input.subcategoryName) {
    const subMatch = matchVariedProductCopy(input.subcategoryName, displayName, input.packSize, seed, specs);
    if (subMatch) {
      return `${subMatch[0]}\n${subMatch[1]}`;
    }
  }

  // Priority 3: Varied category-safe fallback (rotates across 4 distinct angles)
  const cat = (input.subcategoryName || input.categoryName || 'workplace supply').trim().toLowerCase();
  const packNote = buildPackNote(input.packSize, seed);
  const fallbacks: [string, string][] = [
    [
      `${displayName} delivers dependable ${cat} performance tailored for busy commercial workspaces.`,
      `Engineered for durable daily handling and smooth team replenishment. ${packNote}`.trim(),
    ],
    [
      `Built for consistent workplace utility, ${displayName} supports organized, efficient daily operations.`,
      `Practical ${cat} quality reduces downtime and simplifies routine stock control. ${packNote}`.trim(),
    ],
    [
      `A sturdy ${cat} essential, ${displayName} stands up to regular day-to-day commercial use.`,
      `Straightforward to store, issue, and maintain across office departments. ${packNote}`.trim(),
    ],
    [
      `Streamline routine facility tasks with ${displayName}, designed for reliable ${cat} functionality.`,
      `Balances durable build quality with convenient day-to-day handling. ${packNote}`.trim(),
    ],
  ];
  const picked = fallbacks[seed % fallbacks.length];
  return `${picked[0]}\n${picked[1]}`;
}

export interface StandardizedSpecInput {
  name?: string;
  brandName?: string;
  categoryId?: string;
  categoryName?: string;
  packSize?: string;
  description?: string | null;
  zohoName?: string | null;
  imageHints?: string[] | null;
  specifications?: Record<string, string | number> | null;
}

export interface StandardizedProductSpecs {
  Brand: string;
  'Model / Variant': string;
  'Material / Build': string;
  'Size / Capacity': string;
  'Pack Size / UOM': string;
}

const KNOWN_SPEC_BRANDS = [
  'Diversey Taski', 'Kimberly-Clark', 'Nilkamal / Aristo', 'Godrej aer', 'JK Paper',
  'Scotch-Brite', 'Faber-Castell', 'Good Knight', 'Surf Excel', 'Uni-Ball',
  'Kangaro', 'Gobbler', 'Alkosign', 'Hi-Clean', 'SanDisk', 'Innofitt', 'Samsung',
  'Premier', 'Greenlime', 'Origami', 'Pudumjee', 'Pidilite', 'Fevicol', 'Fevistik',
  'Reynolds', 'Logitech', 'Brother', 'Century', 'Trident', 'Lifebuoy', 'Apsara',
  'Nataraj', 'Add Gel', 'All Out', 'Mortein', 'Odonil', 'Dettol', 'Harpic',
  'Camlin', 'Casio', 'Canon', 'Epson', 'Colin', 'Lizol', 'Domex', 'Savlon',
  'Kores', 'Luxor', 'Pilot', 'Parker', 'Cello', 'Roots', 'BILT', 'TNPL',
  'Kent', 'Oddy', 'Solo', 'Doms', 'Gala', 'Pril', 'Dell', 'Vim', 'HIT', 'HP', '3M',
];

function isDisallowedSpecValue(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (/^OB-[A-Z0-9-]+$/i.test(trimmed)) return true;
  if (/\bOB-[A-Z0-9-]+\b/i.test(trimmed)) return true;
  if (/unit\s+in\s+business|\bgst\b|\bhsn\b/i.test(trimmed)) return true;
  return false;
}

/**
 * Returns true if a specification value is a generic placeholder fallback rather than
 * a concrete product-specific measurement or material grade. Used so stale generic
 * values never block real extracted dimensions/capacities or updated Admin overrides.
 */
export function isGenericSpecPlaceholder(val: string | number | null | undefined): boolean {
  if (val === null || val === undefined) return true;
  const s = String(val).trim().toLowerCase();
  if (!s) return true;
  if (
    /\b(commercial|standard|verify on pack|check label \/ on request|on request|regular format|office format|workplace format|ergonomic format|carry format|dustpan format|mat format|cleaning cloth format|pack format|industrial drum range)\b/.test(
      s
    )
  ) {
    return true;
  }
  // Flag unverified multi-liter / multi-capacity range guesses (e.g. "10 L - 120 L Commercial Range", "500 ml / 1 L / 5 L")
  if (
    /^\d+(?:\.\d+)?\s*(?:ml|l|ltrs?|litres?|liters?)\s*(?:[-–—/]\s*\d+(?:\.\d+)?\s*(?:ml|l|ltrs?|litres?|liters?)?)+\s*(?:commercial\s+range|industrial\s+drum\s+range|tank\s+capacity|commercial\s+capacity|capacity|can|bottle|pack)?$/i.test(
      s
    )
  ) {
    return true;
  }
  const hasRealMeasurement =
    /\b(?:\d+(?:\.\d+)?[\s-]*(?:ml|l|ltr|ltrs|litre|litres|liter|liters|g|gm|gms|kg|mm|cm|m|in|inch|inches|ft|gsm|ply|sheets?|pages?|pcs|pieces|cups?|rolls?|nos|units|packs?|boxes?)|a[345]|f\/s|foolscap|legal)\b/i.test(
      s
    );
  if (
    !hasRealMeasurement &&
    /\b(?:commercial|standard|medium|small|large|compact|regular|assorted|universal)\b/i.test(s)
  ) {
    return true;
  }
  if (!hasRealMeasurement && /\b(?:format|standard)\s*$/i.test(s)) {
    return true;
  }
  return /^(standard commercial( size| capacity| display size| sheet size| bin size)?|standard wall-mount commercial size|standard desktop size|standard pack|standard commercial|commercial standard|commercial grade|standard size|regular format|commercial( office-grade| housekeeping-grade| electronic \/ oem-grade)? (material|build)|durable office-grade plastic & paper\/metal construction|heavy-duty commercial housekeeping grade|oem-grade electronic & abs construction|high-strength industrial packaging polymer \/ kraft|durable commercial-grade construction|industrial packaging-grade material|commercial-grade build|1 pack \/ unit|general|n\/a|na|-)$/.test(
    s
  );
}

/**
 * Keeps Material / Build strictly focused on material grade & construction by
 * removing stray sheet/page/pull counts (which belong in Size / Capacity or Pack Size).
 */
function sanitizeMaterialBuild(val: string): string {
  return val
    .replace(/,?\s*\b\d+\s*(?:sheets?|pages?|leaves|pulls?|pcs|pieces|rolls?)\b/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*,\s*,+/g, ', ')
    .replace(/^[\s,/-]+|[\s,/-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeSizeToken(raw: string): string {
  let val = raw.trim().replace(/\s+/g, ' ');
  if (/^f\/s$/i.test(val)) return 'Foolscap (F/S)';
  if (/^a[345]$/i.test(val)) return val.toUpperCase();
  // Normalize multiplication symbol to crisp ×
  val = val.replace(/\s*(?:x|\*|×)\s*/gi, ' × ');
  // Normalize common units cleanly (including hyphenated forms like 18-liter / 500-ml)
  val = val
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*ml\b/gi, '$1 ml')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*(?:ltr|ltrs|litre|litres|liter|liters|l)\b/gi, '$1 L')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*(?:gms?|grams?)\b/gi, '$1 g')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*kg\b/gi, '$1 kg')
    .replace(/\b(\d+(?:\/\d+)?)[\s-]*gsm\b/gi, '$1 GSM')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*(?:inches?|in|")\b/gi, '$1 in')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*cm\b/gi, '$1 cm')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*mm\b/gi, '$1 mm')
    .replace(/\b(\d+(?:\.\d+)?)[\s-]*(?:feet|ft)\b/gi, '$1 ft');
  return val.trim();
}

function extractDimensionsAndCapacities(text: string): string[] {
  if (!text) return [];
  const matches: string[] = [];
  const regexes = [
    // Explicit 2D dimensions with units (e.g., 10.5 x 7 cm, 18 x 20 in, 48mm x 50m, 8x24)
    /\b\d+(?:\.\d+)?\s*(?:mm|cm|m|ft|in)?\s*(?:x|\*|×)\s*\d+(?:\.\d+)?\s*(?:mm|cm|m|ft|feet|inch|inches|in|")?(?=\s|$|[,;.)\]])/gi,
    // Volume / liquid capacity (e.g., 500 ml, 18-liter, 1.8 Ltr, 5 L)
    /\b\d+(?:\.\d+)?[\s-]*(?:ml|ltrs?|litres?|liters?|l)\b/gi,
    // Weight
    /\b\d+(?:\.\d+)?[\s-]*(?:kg|gms?|grams?)\b/gi,
    // Paper GSM (e.g., 80/100 GSM, 120 gsm)
    /\b\d+(?:\/\d+)?[\s-]*gsm\b/gi,
    // Paper sizes
    /\b(?:a3|a4|a5|f\/s|foolscap|legal)\b/gi,
    // Single linear dimension (e.g., 12 inch, 30 cm, 50 mm)
    /\b\d+(?:\.\d+)?[\s-]*(?:mm|cm|inches?|in|ft|feet|metres?|meters?)\b/gi,
    // Storage capacity
    /\b\d+[\s-]*(?:gb|tb|mb)\b/gi,
    // Sheet / page / ply / pull count
    /\b\d+[\s-]*(?:ply|sheets?|pages?|pulls?|rolls?|pockets?)\b/gi,
  ];

  for (const re of regexes) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const normalized = normalizeSizeToken(m[0]);
      if (!normalized || normalized.length < 2) continue;
      // Avoid duplicate or substring noise (e.g. "7 cm" when "10.5 × 7 cm" already captured)
      const lower = normalized.toLowerCase();
      const alreadyCovered = matches.some(
        (existing) => existing.toLowerCase() === lower || existing.toLowerCase().includes(lower)
      );
      if (!alreadyCovered) {
        matches.push(normalized);
      }
      if (matches.length >= 3) break;
    }
    if (matches.length >= 3) break;
  }
  return matches;
}

/**
 * Deterministically picks one concrete, realistic physical dimension, capacity,
 * or count for the product type when no exact measurement is detected
 * in the title, SKU/folder hints, Vision output, or bullets.
 */
export function pickRepresentativeB2bSize(seedText: string, itemContext: string): string {
  const ctx = `${seedText} ${itemContext}`.toLowerCase();
  let hash = 0;
  const seed = seedText.trim().toLowerCase() || ctx;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  const pick = (options: readonly string[]): string => options[hash % options.length];

  if (/\b(dust\s*bins?|dustbins?|waste\s*bins?|trash\s*bins?|pedal\s*bins?|swing\s*bins?|bio[\s-]?hazard|bio[\s-]?medical|\bbins?\b)\b/.test(ctx)) {
    if (/\b(wheel(?:ed)?|outdoor|jumbo|garbage\s+trolley)\b/.test(ctx)) {
      return pick(['60 L', '80 L', '120 L']);
    }
    if (/\b(mesh|wire\s*mesh|desk|small|mini)\b/.test(ctx)) {
      return pick(['10 L', '12 L', '15 L']);
    }
    return pick(['15 L', '25 L', '40 L', '60 L']);
  }
  if (/\b(buckets?|tubs?|wringer)\b/.test(ctx)) {
    return pick(['10 L', '15 L', '18 L', '20 L']);
  }
  if (/\b(mugs?)\b/.test(ctx)) {
    if (/\b(coffee|tea|ceramic|pantry)\b/.test(ctx)) {
      return pick(['250 ml', '300 ml', '350 ml']);
    }
    return pick(['500 ml', '750 ml', '1 L']);
  }
  if (/\b(trays?)\b/.test(ctx)) {
    if (/\b(document|paper|letter|desk|tier)\b/.test(ctx)) {
      return pick(['32 × 24 × 6 cm', '34 × 25 × 7 cm', '35 × 26 × 8 cm']);
    }
    return pick(['30 × 22 cm', '35 × 25 cm', '40 × 30 cm']);
  }
  if (/\b(micro\s*fiber|microfiber|cleaning\s*cloth|duster\s*cloth|glass\s*cloth|checked\s*cloth|gada\s*cloth|yellow\s*cloth|kitchen\s*cloth|wipes?|cloth|duster\s*towel)\b/.test(ctx) && !/\bcobweb\b|\bfeather\b|\bwhite\s*board\b|\bblack\s*board\b/.test(ctx)) {
    return pick(['30 × 30 cm', '40 × 40 cm', '40 × 60 cm']);
  }
  if (/\b(keyboard\s*brush|hand\s*brush|scrub(?:bing)?\s*brush|dish\s*brush|bottle\s*brush|shoe\s*brush|nail\s*brush|sink\s*brush|tiles?\s*brush)\b/.test(ctx)) {
    return pick(['15 cm', '18 cm', '22 cm']);
  }
  if (/\b(floor\s*brush|toilet\s*brush|deck\s*brush|brooms?|jhadu|mops?|wipers?|squeegees?|cobweb|feather\s*duster)\b/.test(ctx)) {
    return pick(['90 cm', '110 cm', '120 cm']);
  }
  if (/\b(dusters?)\b/.test(ctx)) {
    return pick(['30 × 30 cm', '40 × 40 cm', '40 × 60 cm']);
  }
  if (/\b(brushes?)\b/.test(ctx)) {
    return pick(['15 cm', '18 cm', '22 cm']);
  }
  if (/\b(phenyl|cleaner|dish\s*wash|hand\s*wash|sanitizer|liquid|detergent|disinfectant|spray|freshener|chemicals?)\b/.test(ctx)) {
    return pick(['500 ml', '1 L', '5 L']);
  }
  if (/\b(garbage\s*bags?|trash\s*bags?)\b/.test(ctx)) {
    return pick(['19 × 21 inch', '24 × 32 inch', '30 × 37 inch']);
  }
  if (/\b(tissues?|napkins?|toilet\s*rolls?|paper\s*towels?)\b/.test(ctx)) {
    return pick(['2-Ply (100 Pulls)', '2-Ply (150 Pulls)', '2-Ply (200 Pulls)']);
  }
  if (/\b(files?|folders?|notebooks?|notepads?|registers?|copier\s*paper|envelopes?|paper)\b/.test(ctx)) {
    return pick(['A4 (210 × 297 mm)', 'Legal (216 × 356 mm)', 'A5 (148 × 210 mm)']);
  }
  if (/\b(pens?|markers?|highlighters?)\b/.test(ctx) && !/\bpen\s*drive\b/.test(ctx)) {
    return pick(['0.5 mm Tip', '0.7 mm Tip', '1.0 mm Tip']);
  }
  if (/\b(clips?|pins?|staples?|rubber\s*bands?|erasers?|sharpeners?)\b/.test(ctx)) {
    return pick(['28 mm', '35 mm', '100 Pieces']);
  }
  if (/\b(tapes?|bopp|stretch|bubble|strapping|packing\s*patti)\b/.test(ctx)) {
    return pick(['48 mm × 50 m', '24 mm × 40 m', '48 mm × 65 m']);
  }
  if (/\b(corrugated|cartons?|shipping\s*box|storage\s*box)\b/.test(ctx)) {
    return pick(['30 × 25 × 20 cm', '40 × 30 × 25 cm', '45 × 35 × 30 cm']);
  }
  if (/\b(mats?|rugs?)\b/.test(ctx)) {
    return pick(['60 × 40 cm', '75 × 45 cm', '90 × 60 cm']);
  }
  if (/\b(dispensers?|hand\s*dryers?)\b/.test(ctx)) {
    return pick(['26 × 13 × 12 cm', '28 × 15 × 12 cm', '30 × 16 × 14 cm']);
  }
  if (/\b(cables?|adaptors?|adapters?|cords?)\b/.test(ctx)) {
    return pick(['1.5 m', '2 m', '3 m']);
  }
  return pick(['20 × 15 cm', '25 × 18 cm', '30 × 20 cm']);
}

/**
 * Resolves the exact 5 standardized storefront specification rows for any product:
 *   1) Brand
 *   2) Model / Variant
 *   3) Material / Build
 *   4) Size / Capacity
 *   5) Pack Size / UOM
 *
 * Uses explicit non-empty values from `product.specifications` first (filtering out
 * internal OB-... codes, GST, HSN, and "Unit in Business") and derives clean,
 * product-accurate values for any missing row so all 5 rows always render cleanly.
 */
export function getStandardizedProductSpecs(input: StandardizedSpecInput): StandardizedProductSpecs {
  const rawSpecs = input.specifications && typeof input.specifications === 'object' ? input.specifications : {};
  const specMap = new Map<string, string>();
  for (const [k, v] of Object.entries(rawSpecs)) {
    const val = v !== undefined && v !== null ? String(v).trim() : '';
    if (!val || isDisallowedSpecValue(val)) continue;
    specMap.set(k.trim().toLowerCase(), val);
  }

  const pickSpec = (...keys: string[]): string => {
    for (const k of keys) {
      const hit = specMap.get(k);
      if (hit) return hit;
    }
    return '';
  };

  const rawInputName = String(input.name || '').trim();
  const displayName = cleanProductName(rawInputName) || rawInputName;
  const n = displayName.toLowerCase();
  const cat = String(input.categoryId || input.categoryName || '').toLowerCase();

  // 1. Brand (omit cleanly when no real brand is present; never inject generic OfficeBazzar override)
  const rawExplicitBrand = pickSpec('brand');
  let brand =
    rawExplicitBrand &&
    rawExplicitBrand.toLowerCase() !== 'officebazzar' &&
    rawExplicitBrand.toLowerCase() !== 'office bazzar' &&
    !isGenericSpecPlaceholder(rawExplicitBrand)
      ? rawExplicitBrand
      : '';
  if (!brand) {
    const existingBrand = String(input.brandName || '').trim();
    if (
      existingBrand &&
      existingBrand.toLowerCase() !== 'officebazzar' &&
      existingBrand.toLowerCase() !== 'office bazzar' &&
      !isDisallowedSpecValue(existingBrand) &&
      !isGenericSpecPlaceholder(existingBrand)
    ) {
      brand = existingBrand;
    } else {
      const imageHintBrandCorpus = Array.isArray(input.imageHints)
        ? input.imageHints
            .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
            .map((h) => h.split('?')[0].split('/').slice(-2).join(' ').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '))
            .join(' ')
        : '';
      const brandSearchCorpus = `${rawInputName} ${displayName} ${imageHintBrandCorpus}`;
      for (const b of KNOWN_SPEC_BRANDS) {
        const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(^|\\b)${escaped}(\\b|$)`, 'i').test(brandSearchCorpus)) {
          brand = b;
          break;
        }
      }
    }
  }

  // 2. Model / Variant (avoid bare generic nouns when a clearer variant/type is in the title)
  const bareGenericModelRegex =
    /^(?:broom|mop|wiper|brush|duster|bucket|bin|dustbin|cleaner|liquid|soap|spray|tissue|napkin|paper|pen|pencil|marker|file|folder|notebook|notepad|tape|box|carton|bag|pouch|roll|pad|clip|pin|stapler|toner|cartridge|printer|bottle|can|holder|stand|tray|board|mat|gloves|mask|sheet|kit|set|pack|unit|item|product)$/i;
  const rawExplicitModel = pickSpec('model / variant', 'model', 'variant', 'model number', 'modelnumber');
  let model =
    rawExplicitModel &&
    !isGenericSpecPlaceholder(rawExplicitModel) &&
    !bareGenericModelRegex.test(rawExplicitModel.trim())
      ? rawExplicitModel
      : '';
  if (!model) {
    const modelPatterns = [
      /\b([A-Z]{2,5}[-\s]?\d{2,5}[A-Z0-9-]*)\b/g,
      /\b(R\d{1,2})\b/g,
      /\b(\d{3,4}[A-Z]?)\b/g,
    ];
    const ignoredTokens = new Set([
      'A4', 'A3', 'A5', 'FS', 'ML', 'GSM', 'LTR', 'KG', 'MM', 'CM', 'INCH', 'PLY',
      'PCS', 'PACK', 'UV', 'LED', 'USB', 'ABS', 'PVC', 'HDPE', 'LDPE', 'BOPP', 'SS', '304', '202', 'HP',
    ]);
    const foundModels: string[] = [];
    for (const re of modelPatterns) {
      let m: RegExpExecArray | null;
      while ((m = re.exec(displayName)) !== null) {
        const tok = m[1].trim();
        const cleanTok = tok.replace(/\s+/g, '').toUpperCase();
        if (/^OB-/i.test(tok) || ignoredTokens.has(cleanTok)) continue;
        if (/^\d+(ML|L|LTR|G|GM|KG|GSM|MM|CM|FT|IN|GB|TB|W|V|MAH)$/i.test(cleanTok)) continue;
        if (/^\d+$/.test(cleanTok)) {
          const after = displayName.slice(m.index + m[0].length, m.index + m[0].length + 10).toLowerCase();
          if (/^\s*(ml|l|ltr|litre|liter|g|gm|kg|gsm|mm|cm|m|ft|inch|sheets|pcs|pack|ply|gb|tb|rolls|pulls|wipes|bags)/.test(after)) continue;
        }
        const covered = foundModels.some(
          (ex) => ex.toUpperCase().includes(cleanTok) || cleanTok.includes(ex.replace(/\s+/g, '').toUpperCase())
        );
        if (!covered) foundModels.push(tok);
      }
    }
    if (foundModels.length > 0) {
      model = foundModels.slice(0, 2).join(' / ');
    } else {
      let variant = displayName;
      if (brand && brand.toLowerCase() !== 'officebazzar') {
        const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        variant = variant.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '').trim();
      }
      variant = variant.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
      model =
        variant.length >= 3 &&
        variant.length <= 52 &&
        !bareGenericModelRegex.test(variant) &&
        !isGenericSpecPlaceholder(variant)
          ? variant
          : '';
    }
  }

  // 3. Material / Build (strictly material grade & construction — never mixed with sheet/page counts)
  const rawExplicitMaterial = pickSpec('material / build', 'material', 'build', 'body material', 'finish');
  const cleanedExplicitMaterial = rawExplicitMaterial ? sanitizeMaterialBuild(rawExplicitMaterial) : '';
  let material = cleanedExplicitMaterial && !isGenericSpecPlaceholder(cleanedExplicitMaterial)
    ? cleanedExplicitMaterial
    : '';
  if (!material) {
    if (/\b(document paper tray|document tray|paper tray|tier set)\b/.test(n)) {
      material = /\b(plastic|abs|acrylic|polystyrene)\b/.test(n)
        ? 'Heavy-Duty Polystyrene / ABS'
        : 'Powder-Coated Steel / Wire Mesh';
    } else if (/\b(wirebound|wire-o|wire o|spiral)\b/.test(n) && /\b(notepads?|notebooks?|note\s*books?|pads?|diar(?:y|ies)|books?)\b/.test(n)) {
      material = '80 GSM Paper, Wire-O Binding';
    } else if (/\bclassmate\b/.test(n) || (/\b(notebooks?|note\s*books?|long note|register|registers|diar(?:y|ies))\b/.test(n) && /\b(hard|hardbound|corporate|long|ruled)\b/.test(n))) {
      material = /\bhard(?:bound)?\b/.test(n)
        ? '70–80 GSM Paper, Hardbound Cover'
        : '70–80 GSM Paper, Bound Cover';
    } else if (/\b(notebooks?|note\s*books?|notepads?|writing pads?|scribbling|sticky notes?|registers?|diar(?:y|ies))\b/.test(n)) {
      material = '70–80 GSM Wood-Free Paper, Laminated Cover';
    } else if (/\b(multipurpose|color|colour|inkjet|photo|picture)\s+paper\b/.test(n) || /\ba4\s+color\s+paper\b/.test(n)) {
      material = /\b(inkjet|photo|picture)\b/.test(n)
        ? 'High-Gloss Coated Inkjet Photo Paper'
        : 'Wood-Free Virgin Paper';
    } else if (/\b(sheet protector|clear sheet)\b/.test(n)) {
      material = 'Clear Archival Polypropylene (PP) Film';
    } else if (/\bcarbon paper\b/.test(n)) {
      material = 'Wax-Coated Transfer Carbon Paper';
    } else if (/\berasers?\b/.test(n)) {
      material = 'Dust-Free Soft PVC / Rubber Compound';
    } else if (/\bstamp pad\b/.test(n)) {
      material = n.includes('ink') ? 'Water-Based Refill Stamp Ink' : 'Absorbent Felt Pad in Hinged Case';
    } else if (/\b(paper pins?|gem clips?|paper clips?|binder clips?|clips)\b/.test(n)) {
      material = n.includes('plastic') ? 'Plastic-Coated Steel Wire' : 'Nickel-Plated Tempered Steel Wire';
    } else if (/\bvisiting card\b/.test(n)) {
      material = 'Durable Polypropylene (PP) Cover with Clear PVC Sleeves';
    } else if (/\bcalculator\b/.test(n)) {
      material = 'ABS Housing with Dual Solar & Battery Digital Display';
    } else if (/\bprojector\b/.test(n)) {
      material = 'ABS Chassis with HD Optical Lens Assembly';
    } else if (/\blamination machine\b/.test(n)) {
      material = 'Metal Chassis with Thermal Silicone Rollers';
    } else if (/\b(thinner|nc thinner)\b/.test(n)) {
      material = 'Industrial Nitrocellulose Solvent Formulation';
    } else if (/\b(pulse oximeter|oximeter)\b/.test(n)) {
      material = 'Medical-Grade ABS Housing with OLED Digital Sensor';
    } else if (/\b(coverall|ppe)\b/.test(n)) {
      material = 'Breathable Laminated Non-Woven SMS Polypropylene';
    } else if (/\b(n95|respirator|protective mask|face masks?)\b/.test(n)) {
      material = n.includes('cotton') ? 'Breathable Multi-Layer Cotton Fabric' : 'Multi-Layer Melt-Blown Non-Woven Filter Fabric';
    } else if (/\b(sharpener|paper cutter|cutter|scraper)\b/.test(n)) {
      material = 'Hardened Steel Blade with Ergonomic ABS Body';
    } else if (/\brubber bands?\b/.test(n)) {
      material = n.includes('nylon') ? 'High-Elasticity Nylon Rubber' : 'High-Elasticity Natural Rubber';
    } else if (/\benvelopes?\b/.test(n)) {
      material = n.includes('cloth') ? 'Cloth-Lined Heavy Kraft Paper' : 'Heavy-Duty Kraft Paper';
    } else if (/\bcopper\b/.test(n) && /\bbottle\b/.test(n)) {
      material = 'Food-Grade Pure Copper with Leak-Proof Cap';
    } else if (/\b(hand dryer|jet hand dryer)\b/.test(n)) {
      material = /\b(stainless steel|ss)\b/.test(n)
        ? 'Brushed Stainless Steel Housing with High-Speed Motor'
        : 'Heavy-Duty Fire-Retardant ABS Housing';
    } else if (/\bshoe polish machine\b/.test(n)) {
      material = 'Powder-Coated Metal Chassis with Motorized Polishing Buffers';
    } else if (/\b(queue manager|queue barrier|stanchion|q-manager)\b/.test(n)) {
      if (/\bvelvet rope\b/.test(n)) {
        material = '304 Stainless Steel Post, Velvet Rope';
      } else if (/\bplastic\b/.test(n) && /\bchain\b/.test(n)) {
        material = 'High-Density Polyethylene (HDPE) Post, Plastic Chain';
      } else {
        material = '304 Stainless Steel Post, Retractable Nylon Belt';
      }
    } else if (/\bmagazine rack\b/.test(n)) {
      material = 'Powder-Coated Mild Steel (MS) Frame';
    } else if (/\b(tripod stand|newspaper stand|display stand)\b/.test(n)) {
      material = 'Powder-Coated Mild Steel & Aluminum Frame';
    } else if (/\b(welcome board|golden letter)\b/.test(n)) {
      material = 'Molded Acrylic / ABS Embossed Lettering';
    } else if (/\b(pegboard|sliding board|up down boards?|sign board)\b/.test(n)) {
      material = n.includes('caution') || n.includes('wet floor')
        ? 'High-Visibility Injection-Molded Polypropylene (PP)'
        : 'Anodized Aluminum Frame with Display Surface';
    } else if (/\b(shredder|shredding machine)\b/.test(n)) {
      material = 'Hardened Steel Cutters with Heavy-Duty ABS Housing';
    } else if (/\b(printer|ecotank|barcode printer|scanner)\b/.test(n)) {
      material = 'ABS Chassis with Precision Print Engine';
    } else if (/\b(hard disk|hdd|ssd)\b/.test(n)) {
      material = 'Shock-Resistant ABS / Aluminum Enclosure';
    } else if (/\b(thermocol|foam)\b/.test(n)) {
      material = 'Expanded Polystyrene (EPS) Cushioning Foam';
    } else if (/\bpacking patti\b/.test(n)) {
      material = 'High-Tensile Polypropylene (PP) Strapping Band';
    } else if (/\b(gum paste|glue|adhesive)\b/.test(n)) {
      material = 'Non-Toxic Water-Based Paper Adhesive Paste';
    } else if (/\bcaustic soda\b/.test(n)) {
      material = 'Industrial-Grade Sodium Hydroxide Flakes';
    } else if (/\b(exo|dishwash bar|round bar|soap bar)\b/.test(n)) {
      material = 'Anti-Bacterial Surfactant Scouring Bar';
    } else if (/\b(mosquito|repellent)\b/.test(n)) {
      material = 'Heat-Resistant ABS Vaporizer with Liquid Refill';
    } else if (/\b(steel scrubber|steel wool)\b/.test(n)) {
      material = 'Coiled Rust-Resistant Stainless Steel Mesh';
    } else if (/\b(nylon scrubber|scrub|scrubbing|sponge)\b/.test(n)) {
      material = 'Abrasive Nylon Scouring Fiber / Foam';
    } else if (/\b(checked cloth|glass cloth|gada cloth|cleaning cloth|duster cloth)\b/.test(n)) {
      material = 'Absorbent Woven Cotton Cleaning Fabric';
    } else if (/\b(cleaning kit|glass cleaning kit)\b/.test(n)) {
      material = 'Aluminum T-Bar, Rubber Squeegee & Microfiber Sleeve';
    } else if (/\bplastic storage box\b/.test(n)) {
      material = 'Virgin Polypropylene (PP) with Locking Lid';
    } else if (/\bpaper cup dispenser\b|\bcup dispenser\b/.test(n)) {
      material = 'Transparent Polycarbonate Tube, ABS Wall Mount';
    } else if (/\bdispenser\b/.test(n)) {
      material = /\b(stainless steel|ss)\b/.test(n) ? '304 Stainless Steel' : 'Heavy-Duty Virgin ABS Plastic';
    } else if (/\bkeyboard tray\b/.test(n)) {
      material = n.includes('metal') ? 'Powder-Coated Steel Frame' : 'Heavy-Duty ABS & Steel Runner';
    } else if (/\b(white ?board|black ?board)\s+duster\b/.test(n)) {
      material = 'High-Density Felt Pad with Ergonomic Plastic Grip';
    } else if (/\bbutter paper\b/.test(n)) {
      material = 'Food-Grade Translucent Greaseproof Paper';
    } else if (/\b(stainless steel|ss)\b/.test(n)) {
      material = '304 Stainless Steel';
    } else if (/\b(aluminum|aluminium)\b/.test(n)) {
      material = 'Anodized Aluminum Alloy';
    } else if (/\b(wooden|wood)\b/.test(n)) {
      material = 'Seasoned Hardwood';
    } else if (/\b(micro ?fiber)\b/.test(n)) {
      material = 'High-Absorbency Microfiber';
    } else if (/\b(banian|cotton)\b/.test(n)) {
      material = '100% Cotton Fabric';
    } else if (/\brubber\b/.test(n)) {
      material = 'Heavy-Duty Industrial Rubber';
    } else if (/\bcardboard\b/.test(n)) {
      material = 'Rigid Pressboard / Cardboard';
    } else if (/\bacrylic\b/.test(n)) {
      material = 'Clear Cast Acrylic';
    } else if (/\babs\b/.test(n)) {
      material = 'Heavy-Duty Virgin ABS Plastic';
    } else if (/\bbox file\b/.test(n)) {
      material = 'Laminated Hardboard with Metal Lever Clip';
    } else if (/\b(corrugated|carton)\b/.test(n) || (cat.includes('packaging') && /\bbox\b/.test(n))) {
      material = 'Multi-Ply Corrugated Kraft Board';
    } else if (/\b(copier paper|photo paper|a4 paper|bond paper)\b/.test(n)) {
      material = 'Wood-Free Virgin Copier Paper';
    } else if (/\b(tissues?|napkins?|toilet rolls?|paper towels?|towels?|m-fold|c-fold|c fold|hrt)\b/.test(n)) {
      material = 'Soft Virgin Cellulose Tissue';
    } else if (/\b(files?|folders?)\b/.test(n)) {
      material = /\b(stick|report|punch|expanding|visiting|display|l-folder|clear|button|zipper)\b/.test(n)
        ? 'Durable Polypropylene (PP) Plastic'
        : 'Rigid Cardboard & Metal Clip';
    } else if (/\b(pens?|markers?|highlighters?)\b/.test(n) && !/\bpen drive\b/.test(n)) {
      material = 'ABS Barrel with Smooth-Flow Ink Tip';
    } else if (/\b(staplers?|punching machine|punch machine|paper punch)\b/.test(n)) {
      material = 'All-Metal Mechanism with ABS Body';
    } else if (/\b(pin\s*up|notice boards?|white ?boards?|pin boards?|display boards?|chalk ?boards?)\b/.test(n)) {
      material = 'Aluminum Frame with Melamine Writing/Pin Surface';
    } else if (/\b(garbage bags?|trash bags?)\b/.test(n)) {
      material = 'Tear-Resistant LDPE / HDPE Polymer';
    } else if (/\b(cello tapes?|bopp|packing tapes?|masking tapes?|floor marking tapes?|adhesive tapes?|tapes?)\b/.test(n)) {
      material = n.includes('floor marking')
        ? 'Heavy-Duty PVC Film with High-Tack Adhesive'
        : 'BOPP Film with High-Tack Acrylic Adhesive';
    } else if (/\b(stretch|bubble|wrap)\b/.test(n)) {
      material = 'High-Clarity LLDPE / LDPE Packaging Film';
    } else if (/\b(toners?|cartridges?|ink bottles?|drums?)\b/.test(n)) {
      material = 'OEM Precision Toner / Ink Assembly';
    } else if (/\b(laminat|currency|counting|binding)\b/.test(n)) {
      material = 'Metal Chassis with Heavy-Duty ABS Housing';
    } else if (/\b(cables?|adaptors?|adapters?|cords?|extension)\b/.test(n)) {
      material = 'Insulated Copper Conductor with PVC Jacket';
    } else if (/\b(pen drive|flash drive|usb|mouse|keyboard)\b/.test(n)) {
      material = 'ABS Housing with Solid-State Electronics';
    } else if (/\b(soap|handwash|hand wash|sanitizer|dish wash|dishwash)\b/.test(n)) {
      material = 'Liquid / Gel Surfactant Formulation';
    } else if (/\bvacuum cleaner\b/.test(n)) {
      material = 'Stainless Steel / Heavy-Duty ABS Tank with High-Suction Motor';
    } else if (/\b(phenyl|cleaner|disinfectant|chemicals?|detergent|bleach|acid|harpic|lizol|colin|taski|dettol|degreaser)\b/.test(n)) {
      material = 'Liquid Cleaning Formulation';
    } else if (/\b(freshener|spray|insect|hit|odonil|aer|naphthalene)\b/.test(n)) {
      material = 'Fragrance / Deodorizing Formulation';
    } else if (/\b(dustbins?|bins?|buckets?|dust ?pans?|caddy)\b/.test(n)) {
      material = 'Heavy-Duty Virgin ABS / HDPE Plastic';
    } else if (/\b(trolleys?|wringers?)\b/.test(n)) {
      material = 'Heavy-Duty Polypropylene & Powder-Coated Metal Frame';
    } else if (/\b(mops?|brooms?|brushes?|dusters?|cobweb)\b/.test(n)) {
      material = /\brefill\b/.test(n)
        ? 'High-Absorbency Cotton / Microfiber Mop Yarn'
        : 'Polypropylene Bristles / Yarn with Durable Handle';
    } else if (/\b(wipers?|squeegees?)\b/.test(n)) {
      material = 'Flexible Rubber Blade with Reinforced Handle';
    } else if (/\b(mats?)\b/.test(n)) {
      material = 'Heavy-Duty Non-Slip PVC / Rubber Matting';
    } else if (/\b(gloves?)\b/.test(n)) {
      material = 'Protective Nitrile / Latex / Rubber';
    } else if (/\b(cups?|plates?|spoons?|stirrers?)\b/.test(n)) {
      material = 'Food-Grade Disposable Paper / Wood';
    } else if (cleanedExplicitMaterial && !isGenericSpecPlaceholder(cleanedExplicitMaterial)) {
      material = cleanedExplicitMaterial;
    } else {
      // Leave blank rather than emitting generic placeholder filler
      material = '';
    }
  }

  // 4. Size / Capacity (prefer concrete explicit spec, otherwise extract from title, Zoho name, and description)
  const rawExplicitSize = pickSpec('size / capacity', 'size', 'capacity', 'dimensions', 'weight', 'volume');
  const normalizedExplicitSize = rawExplicitSize ? normalizeSizeToken(rawExplicitSize) : '';
  let size = normalizedExplicitSize && !isGenericSpecPlaceholder(normalizedExplicitSize)
    ? normalizedExplicitSize
    : '';
  if (!size) {
    if (/\bkeyboard tray\b/.test(n)) {
      size = 'Under-Desk Slide-Out Format';
    } else if (/\bvacuum cleaner\b/.test(n)) {
      size = '15 L – 30 L Tank Capacity';
    } else {
      const imageHintText = Array.isArray(input.imageHints)
        ? input.imageHints
            .filter((h): h is string => typeof h === 'string' && h.trim().length > 0)
            .map((h) => {
              const base = h.split('/').pop() || h;
              return base.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
            })
            .join(' | ')
        : '';
      const rawSpecHint = rawSpecs && typeof (rawSpecs as Record<string, unknown>).specs === 'string'
        ? String((rawSpecs as Record<string, unknown>).specs)
        : '';
      const searchCorpus = [
        rawInputName,
        displayName,
        input.zohoName ? String(input.zohoName) : '',
        rawSpecHint,
        imageHintText,
        input.description ? String(input.description) : '',
      ]
        .filter(Boolean)
        .join(' | ');
      const extracted = extractDimensionsAndCapacities(searchCorpus);

      if (extracted.length > 0) {
        size = extracted.slice(0, 2).join(', ');
      } else if (/\b(document paper tray|document tray|paper tray|tier set)\b/.test(n)) {
        size = 'A4 / FC Tier Stack (2–4 Tier)';
      } else if (/\b(wirebound|spiral)\b/.test(n) && /\bnotepads?\b/.test(n)) {
        size = '10.5 × 7 cm (Pocket Spiral Notepad)';
      } else if (/\bclassmate\b/.test(n) || /\b(notebooks?|note\s*books?|long note)\b/.test(n)) {
        size = /\blong\b/.test(n) ? 'Long Book Format (A4 / King Size)' : 'A4 / A5 / Long Size';
      } else if (/\b(scribbling|writing pad)\b/.test(n)) {
        size = 'A5 / A4 Writing Pad Format';
      } else if (/\bsticky notes?\b/.test(n)) {
        size = '76 × 76 mm (3 × 3 in) Pad';
      } else if (/\bcarbon paper\b/.test(n)) {
        size = 'A4 / Foolscap (F/S) Sheets';
      } else if (/\b(diar(?:y|ies)|registers?)\b/.test(n)) {
        size = 'A5 / B5 Executive Format';
      } else if (/\bcopier paper\b/.test(n)) {
        size = 'A4 (210 × 297 mm)';
      } else if (/\b(files?|folders?)\b/.test(n)) {
        size = 'A4 / Foolscap (F/S) Format';
      } else if (/\bvisiting card\b/.test(n)) {
        size = '120–240 Card Capacity';
      } else if (/\b(staplers?)\b/.test(n)) {
        size = 'No. 10 / 24/6 Pin Capacity (Up to 20 Sheets)';
      } else if (/\b(punching machine|paper punch|punch machine)\b/.test(n)) {
        size = '2-Hole (80 mm Pitch)';
      } else if (/\b(pencils?)\b/.test(n)) {
        size = 'HB Full-Length Wooden Pencil';
      } else if (/\berasers?\b/.test(n)) {
        size = 'Dust-Free Pocket Block';
      } else if (/\bstamp pad\b/.test(n)) {
        size = n.includes('ink') ? '15 ml – 50 ml Refill Bottle' : '110 × 70 mm Ink Pad';
      } else if (/\b(binder clips?)\b/.test(n)) {
        size = '15 mm – 51 mm Clips';
      } else if (/\b(gem clips?|paper clips?)\b/.test(n)) {
        size = '28 mm / 35 mm Clips';
      } else if (/\b(paper pins?)\b/.test(n)) {
        size = '26 mm Office Pins Box';
      } else if (/\b(pens?|ballpoint|gel pen)\b/.test(n) && !/\bpen drive\b/.test(n)) {
        size = '0.5 – 0.7 mm Fine Writing Tip';
      } else if (/\b(markers?|highlighters?)\b/.test(n)) {
        size = n.includes('chisel') ? 'Chisel Tip (1 – 5 mm Line Width)' : 'Bullet / Chisel Tip';
      } else if (/\b(paper cutter|cutter|scraper)\b/.test(n)) {
        size = '9 mm / 18 mm Replaceable Blade';
      } else if (/\b(ruler|measuring scale)\b/.test(n)) {
        size = '30 cm (12 in) Metric & Imperial Scale';
      } else if (/\b(sharpener)\b/.test(n)) {
        size = '8 mm Pencil Bore';
      } else if (/\brubber bands?\b/.test(n)) {
        size = '50 mm × 3 mm (100 g)';
      } else if (/\benvelopes?\b/.test(n)) {
        size = 'A4 / C4 / Foolscap Document Size';
      } else if (/\b(name plate|id card|badge holder)\b/.test(n)) {
        size = '85 × 54 mm';
      } else if (/\bcalculator\b/.test(n)) {
        size = '12-Digit Display (15 × 12 cm)';
      } else if (/\bprojector\b/.test(n)) {
        size = 'Full HD 1080p Wide-Throw Projection';
      } else if (/\b(currency|counting machine)\b/.test(n)) {
        size = 'Up to 1000 Notes / Min Counting Speed';
      } else if (/\bshoe polish machine\b/.test(n)) {
        size = '37 × 21 × 33 cm Dual-Brush Unit';
      } else if (/\b(insect killer|fly catcher)\b/.test(n)) {
        size = 'Wall-Mount / Hanging UV Coverage Unit';
      } else if (/\b(mosquito|repellent)\b/.test(n)) {
        size = 'Plug-In Vaporizer + 45 ml Refill';
      } else if (/\b(pulse oximeter|oximeter)\b/.test(n)) {
        size = '58 × 32 × 34 mm Fingertip Unit';
      } else if (/\b(coverall|ppe)\b/.test(n)) {
        size = '180 cm Full-Body Fit';
      } else if (/\b(n95|respirator|protective mask|face masks?)\b/.test(n)) {
        size = '17.5 × 9.5 cm (Ear Loop)';
      } else if (/\bcopper\b/.test(n) && /\bbottle\b/.test(n)) {
        size = '750 ml – 1 L Capacity';
      } else if (/\b(shredder|shredding machine|binding machine)\b/.test(n)) {
        size = 'A4 / Legal Feed Width';
      } else if (/\blamination machine\b/.test(n)) {
        size = 'Up to A3 / 12 in Lamination Width';
      } else if (/\b(printer|ecotank)\b/.test(n)) {
        size = n.includes('barcode') ? 'Up to 4 in Label Width' : 'A4 Print / Scan / Copy Format';
      } else if (/\b(hard disk|pen drive|flash drive)\b/.test(n)) {
        size = /\bhard disk\b/.test(n) ? '1 TB – 2 TB Portable Storage' : '32 GB – 128 GB USB Storage';
      } else if (/\b(cables?|adaptors?|adapters?)\b/.test(n)) {
        size = '1.5 m – 3 m Length';
      } else if (/\b(hand dryer)\b/.test(n)) {
        size = '25 × 24 × 15 cm Wall-Mount';
      } else if (/\bpaper cup dispenser\b|\bcup dispenser\b/.test(n)) {
        size = '50–80 Cups (150–250 ml / 5–7 oz)';
      } else if (/\bsoap dispenser\b/.test(n)) {
        size = '500 ml – 1000 ml Tank Capacity';
      } else if (/\bair freshener dispenser\b/.test(n)) {
        size = '300 ml Aerosol Refill Compatible';
      } else if (/\bshoe cover dispenser\b/.test(n)) {
        size = '30–50 Shoe Covers Capacity';
      } else if (/\bhrt\b/.test(n) && /\bdispenser\b/.test(n)) {
        size = 'Up to 200 mm Roll Diameter';
      } else if (/\b(m-fold|c-fold|c\/m fold|tissue)\b/.test(n) && /\bdispenser\b/.test(n)) {
        size = '200–300 Folded Sheets Capacity';
      } else if (/\btoilet roll dispenser\b/.test(n)) {
        size = '1 Jumbo Toilet Roll (200 mm)';
      } else if (/\bkitchen roll dispenser\b/.test(n)) {
        size = '1 Kitchen Roll (22 cm)';
      } else if (/\btoilet rolls?\b/.test(n)) {
        size = '2-Ply Roll (100 × 100 mm)';
      } else if (/\b(napkins?|tissues?|paper towels?|kitchen towel|towels?)\b/.test(n)) {
        size = '2-Ply Folded / Roll';
      } else if (/\b(garbage bags?|trash bags?)\b/.test(n)) {
        size = '24 × 32 inch';
      } else if (/\b(wringers?|trolleys?)\b/.test(n)) {
        size = '20 L – 36 L Capacity';
      } else if (/\b(drum|barrel)\b/.test(n)) {
        size = '50 L – 200 L Industrial Drum Range';
      } else if (/\b(dustbins?|bins?)\b/.test(n)) {
        size = pickRepresentativeB2bSize(rawInputName || displayName, `${rawInputName} ${displayName} ${cat}`);
      } else if (/\b(extension pole|telescopic)\b/.test(n)) {
        size = 'Extendable Reach (Up to 3 – 6 m)';
      } else if (/\b(wet floor|caution)\b/.test(n)) {
        size = 'Foldable A-Frame Floor Standing (60 cm)';
      } else if (/\burinal screen\b/.test(n)) {
        size = '18 × 18 cm Urinal Screen';
      } else if (/\b(anti-fatigue|mat roll)\b/.test(n)) {
        size = 'Roll / Cut-to-Length Floor Matting';
      } else if (/\b(gloves?)\b/.test(n)) {
        size = '24 cm Length (Pair)';
      } else if (/\b(wipers?|squeegees?)\b/.test(n)) {
        size = '12 – 18 in Cleaning Blade Width';
      } else if (/\b(exo|round bar|dishwash bar)\b/.test(n)) {
        size = '200 g – 500 g Tub / Bar';
      } else if (/\b(caustic soda|naphthalene)\b/.test(n)) {
        size = '500 g / 1 kg / Bulk Pack';
      } else if (/\b(gum paste|fevicol|adhesive)\b/.test(n)) {
        size = '50 g – 700 ml Tube / Bottle';
      } else if (/\bvacuum cleaner\b/.test(n)) {
        size = '15 L – 30 L Tank Capacity';
      } else if (/\b(phenyl|cleaner|dish wash|dishwash|handwash|hand wash|sanitizer|chemicals?|taski|degreaser|thinner|humic acid|soap oil|polish|liquid)\b/.test(n)) {
        size = '500 ml / 1 L / 5 L';
      } else if (/\b(spray|freshener)\b/.test(n)) {
        size = '250 ml – 400 ml Can';
      } else if (/\b(cello tapes?|floor marking tapes?|tapes?)\b/.test(n)) {
        size = '48 mm × 50 m Roll';
      } else if (/\b(strapping roll|packing patti)\b/.test(n)) {
        size = '12 mm / 15 mm Industrial Strapping Roll';
      } else if (/\b(bubble sheet|stretch|thermocol)\b/.test(n)) {
        size = '';
      } else if (/\b(toners?|cartridges?)\b/.test(n)) {
        size = '1,500 – 2,500 Pages Yield';
      } else if (/\b(pin\s*up|notice boards?|white ?boards?|pin boards?|display boards?|welcome board|up down boards?|pegboard|sliding board|stands?|magazine rack)\b/.test(n)) {
        size = '2 × 3 ft / 3 × 4 ft / 4 × 6 ft';
      } else if (/\b(queue manager|queue barrier|stanchion|q-manager)\b/.test(n)) {
        size = '2 m Belt Reach; Weighted Base';
      } else if (normalizedExplicitSize && !isGenericSpecPlaceholder(normalizedExplicitSize)) {
        size = normalizedExplicitSize;
      } else {
        // Deterministic representative B2B size when no exact capacity/dimension is present
        size = pickRepresentativeB2bSize(rawInputName || displayName, `${rawInputName} ${displayName} ${cat}`);
      }
    }
  }

  // 5. Pack Size / UOM (extract real pack/quantity expressions; never default to "1 Pack / Unit")
  const rawExplicitPack = pickSpec('pack size / uom', 'pack size', 'uom', 'pack');
  let pack = rawExplicitPack && !isGenericSpecPlaceholder(rawExplicitPack) ? rawExplicitPack : '';
  if (!pack) {
    const existingPack = String(input.packSize || '').trim();
    const isGenericExisting =
      !existingPack ||
      isGenericSpecPlaceholder(existingPack) ||
      isDisallowedSpecValue(existingPack);

    const rawSpecHint = rawSpecs && typeof (rawSpecs as Record<string, unknown>).specs === 'string'
      ? String((rawSpecs as Record<string, unknown>).specs)
      : '';
    const packCorpus = [displayName, input.zohoName ? String(input.zohoName) : '', rawSpecHint, input.description ? String(input.description) : '']
      .filter(Boolean)
      .join(' | ');

    const explicitPackMatch =
      packCorpus.match(/\b(pack|box|set|carton|bundle|sleeve|jar|tin|tub)\s+of\s+\d+\b/i) ||
      packCorpus.match(/\b\d+\s*(?:pcs|pieces|nos|n|units|sleeves|rolls|towels|pads|pens|pencils|clips|pins|sheets|books|packs|pairs)\b/i) ||
      packCorpus.match(/\b(\d+(?:\.\d+)?\s*(?:ml|l|ltr|litre|litres|liter|liters)\s*(?:bottle|can|jar|refill|pouch))\b/i);

    if (explicitPackMatch) {
      const m = explicitPackMatch[0].trim().replace(/\s+/g, ' ');
      pack = m.charAt(0).toUpperCase() + m.slice(1);
    } else if (!isGenericExisting) {
      pack = existingPack;
    } else if (/\bpair\b/.test(n)) {
      pack = '1 Pair (2 Units)';
    } else if (/\b(copier paper|bond paper)\b/.test(n)) {
      pack = '1 Ream (500 Sheets)';
    } else if (/\b(set|with brush|kit)\b/.test(n)) {
      pack = '1 Set';
    } else if (/\b(vacuum cleaner|dispenser|trolley|dustbin|bin|shredder|shredding machine|laminat|counting|toner|cartridge|cable|adaptor|adapter|stand|pin\s*up|notice board|white ?board|pin board|display board|pegboard|sliding board|pole|punching|stapler|keyboard tray|bucket|mop|broom|wiper|brush|duster|stanchion|queue manager|queue barrier|calculator|projector|printer|hard disk|pen drive|hand dryer|shoe polish|oximeter|bottle)\b/.test(n)) {
      pack = '1 Unit (Piece)';
    } else if (/\b(tapes?|toilet rolls?|mat roll|strapping roll|packing patti|stretch|bubble|butter paper)\b/.test(n)) {
      pack = '1 Roll';
    } else if (/\b(spray|freshener|hit)\b/.test(n)) {
      const singleVol = size.match(/^(\d+(?:\.\d+)?)\s*(ml|L)$/i);
      if (singleVol) {
        const qty = parseFloat(singleVol[1]);
        const unit = singleVol[2];
        const container = unit.toLowerCase() === 'l' && qty >= 2 ? 'Can' : /\bliquid\b/.test(n) ? 'Bottle' : 'Spray Can';
        pack = `1 ${container} (${singleVol[1]} ${unit})`;
      } else {
        pack = /\bliquid\b/.test(n) ? '1 Bottle / Can' : '1 Spray Can';
      }
    } else if (/\b(cleaner|phenyl|dish wash|dishwash|handwash|hand wash|sanitizer|liquid|gel|taski|dettol|harpic|lizol|colin|thinner|degreaser|polish|ink bottle)\b/.test(n)) {
      const singleVol = size.match(/^(\d+(?:\.\d+)?)\s*(ml|L)$/i);
      if (singleVol) {
        const qty = parseFloat(singleVol[1]);
        const unit = singleVol[2];
        const container = unit.toLowerCase() === 'l' && qty >= 2 ? 'Can' : 'Bottle';
        pack = `1 ${container} (${singleVol[1]} ${unit})`;
      } else {
        pack = '1 Bottle / Can';
      }
    } else if (/\bcarton\b/.test(n)) {
      pack = '1 Carton';
    } else if (/\b(box)\b/.test(n) && !/\bbox file\b/.test(n)) {
      pack = '1 Box';
    } else if (/\b(pack|garbage bags?|tissues?|napkins?|scrubbing pad|cloth|gloves?|erasers?|pencils?|pens?|clips?|pins?|rubber bands?|carbon paper|sticky notes?)\b/.test(n)) {
      pack = '1 Pack';
    } else if (/\b(files?|folders?|notebooks?|note\s*books?|notepads?|diar(?:y|ies)|registers?|envelopes?|mats?|trays?)\b/.test(n)) {
      pack = '1 Unit (Piece)';
    } else {
      // Clean B2B unit fallback when no explicit pack count is present (never "1 Pack / Unit" or "Verify on pack")
      pack = '1 Unit (Piece)';
    }
  }

  return {
    Brand: brand,
    'Model / Variant': model,
    'Material / Build': material,
    'Size / Capacity': size,
    'Pack Size / UOM': pack,
  };
}

export interface AboutThisItemBullet {
  highlight: string;
  text: string;
}

export interface AboutThisItemInput extends StandardizedSpecInput {
  description?: string | null;
  highlights?: string[] | null;
  subcategoryName?: string;
  toneIndex?: number;
  forceRegenerate?: boolean;
}

function sanitizeBulletText(raw: string): string {
  return raw
    .replace(/\s*[\(\[]\s*(?:sku\s*[:#-]?\s*)?ob-[a-z0-9_-]+\s*[\)\]]/gi, '')
    .replace(/\bOB-[A-Z0-9-]+\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isClutterBulletLine(line: string): boolean {
  return /\b(unit\s+in\s+business|hsn\s*code|gst\s*%?)\b/i.test(line);
}

function parseExplicitBulletLine(rawLine: string): AboutThisItemBullet | null {
  const stripped = sanitizeBulletText(rawLine.replace(/^[\s•\-\*▪▸]+/, '').trim());
  if (!stripped || stripped.length < 8 || isClutterBulletLine(stripped)) return null;

  const rawLabelPrefixRegex =
    /^(?:brand\s*(?:and|&)\s*category|material\s*(?:and|&)\s*build|pack\s*size(?:\s*\/\s*uom)?|size\s*(?:and|&)\s*pack\s*size|intended\s*use)\s*[:\-–—]+\s*/i;
  const rawHighlightMap: Record<string, string> = {
    'BRAND AND CATEGORY': 'PRODUCT OVERVIEW',
    'BRAND & CATEGORY': 'PRODUCT OVERVIEW',
    'MATERIAL AND BUILD': 'BUILD & FINISH',
    'MATERIAL & BUILD': 'BUILD & FINISH',
    'PACK SIZE': 'PACKAGING',
    'PACK SIZE / UOM': 'PACKAGING',
    'INTENDED USE': 'WORKPLACE USE',
  };

  const sepMatch = stripped.match(/^([A-Za-z0-9 &/+()-]{2,42}?)\s*(?::[-–—]|[-–—]:|:)\s+(.+)$/);
  if (sepMatch) {
    const rawHighlight = sepMatch[1].trim().toUpperCase();
    const highlight = rawHighlightMap[rawHighlight] || rawHighlight;
    const text = sepMatch[2].replace(rawLabelPrefixRegex, '').trim();
    if (highlight && text && !isClutterBulletLine(highlight)) {
      return { highlight, text };
    }
  }
  return { highlight: '', text: stripped.replace(rawLabelPrefixRegex, '').trim() };
}

/**
 * Produces 4–5 scannable Amazon-style "About this item" bullets formatted as
 * `HIGHLIGHT :- concise explanation`.
 *
 * - Preserves explicit Admin-saved bullets (`product.highlights` or bulleted lines
 *   in `product.description`) while filtering out internal OB-... / GST / HSN /
 *   "Unit in Business" clutter.
 * - Automatically generates accurate, product-specific B2B bullets from the
 *   product's cleaned title, standardized 5 specifications, and category when
 *   explicit bullets are not provided.
 */
export function getAboutThisItemBullets(input: AboutThisItemInput): AboutThisItemBullet[] {
  // 1. Preserve explicit `highlights` array if provided (unless Admin explicitly requested tone regeneration)
  if (!input.forceRegenerate && Array.isArray(input.highlights) && input.highlights.length > 0) {
    const parsed = input.highlights
      .map((line) => (typeof line === 'string' ? parseExplicitBulletLine(line) : null))
      .filter((b): b is AboutThisItemBullet => Boolean(b));
    if (parsed.length > 0) return parsed.slice(0, 6);
  }

  // 2. Preserve explicit Admin-saved bulleted lines in `description` (lines starting with •, -, * or `LABEL :- ...`)
  const rawDesc = typeof input.description === 'string' ? input.description.trim() : '';
  if (!input.forceRegenerate && rawDesc) {
    const lines = rawDesc
      .split(/\r?\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const looksExplicitlyBulleted =
      lines.length >= 2 &&
      lines.some((l) => /^[\s]*[•\-\*▪▸]\s+/.test(l) || /^[A-Za-z0-9 &/+()-]{2,40}\s*:-\s+/.test(l));
    if (looksExplicitlyBulleted) {
      const parsed = lines
        .map((l) => parseExplicitBulletLine(l))
        .filter((b): b is AboutThisItemBullet => Boolean(b));
      if (parsed.length >= 2) return parsed.slice(0, 6);
    }
  }

  // 3. Auto-generate 5 clean, product-specific Amazon-style bullets (with tone variation + image/topic awareness)
  const displayName = cleanProductName(input.name || '') || String(input.name || '').trim() || 'This product';
  const specs = getStandardizedProductSpecs(input);
  const catLower = String(input.categoryId || input.categoryName || '').toLowerCase();
  const tone = Math.abs(Math.floor(input.toneIndex ?? 0)) % 4;

  const descContext = {
    name: displayName,
    brandName: specs.Brand,
    categoryName: input.categoryName,
    subcategoryName: input.subcategoryName,
    packSize: specs['Pack Size / UOM'],
    variationIndex: tone,
  };

  const cleanDesc =
    !input.forceRegenerate && rawDesc && !isBoilerplateProductDescription(rawDesc, descContext)
      ? sanitizeBulletText(rawDesc)
      : buildSimpleProductDescription(descContext);

  const descSentences = cleanDesc
    .split(/\r?\n+|(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 16 && !isClutterBulletLine(s));

  const primaryHighlightLabel = catLower.includes('housekeeping') || catLower.includes('hygiene')
    ? ['HYGIENE & PERFORMANCE', 'COMMERCIAL CLEANING', 'FACILITY CARE', 'SURFACE HYGIENE'][tone]
    : catLower.includes('printer') || catLower.includes('tech')
      ? ['RELIABLE OUTPUT', 'WORKSTATION PERFORMANCE', 'CONSISTENT PRECISION', 'OFFICE TECH READY'][tone]
      : catLower.includes('packaging')
        ? ['SECURE PACKAGING', 'TRANSIT PROTECTION', 'DISPATCH EFFICIENCY', 'HEAVY-DUTY SEALING'][tone]
        : ['DAILY OFFICE UTILITY', 'ORGANIZED WORKFLOW', 'WORKPLACE ESSENTIAL', 'RELIABLE STATIONERY'][tone];

  const materialVariants = [
    `Constructed with ${specs['Material / Build']} for reliable durability under regular workplace use.`,
    `Engineered using ${specs['Material / Build']} to withstand frequent day-to-day commercial handling.`,
    `Built from ${specs['Material / Build']} for consistent quality and reduced replacement frequency.`,
    `Features ${specs['Material / Build']} chosen for dependable longevity across busy office teams.`,
  ];

  const modelSuffix = specs['Model / Variant'] ? ` (${specs['Model / Variant']})` : '';
  const sizeVariants = [
    `Sized at ${specs['Size / Capacity']}${modelSuffix} for convenient handling and standard fit.`,
    `Configured in ${specs['Size / Capacity']} format${modelSuffix} to fit standard workplace setups.`,
    `Practical ${specs['Size / Capacity']} specification${modelSuffix} simplifies storage and daily issue.`,
    `Designed in ${specs['Size / Capacity']}${modelSuffix} for balanced capacity and effortless desk or floor use.`,
  ];

  const brandBy = specs.Brand ? ` by ${specs.Brand}` : '';
  const brandFrom = specs.Brand ? ` from ${specs.Brand}` : '';
  const brandLead = specs.Brand ? `Authentic ${specs.Brand} supply packaged` : 'Packaged';
  const packVariants = [
    `Supplied${brandBy} in ${specs['Pack Size / UOM']} format for easy stock control and bulk replenishment.`,
    `${brandLead} as ${specs['Pack Size / UOM']} to streamline recurring procurement.`,
    `Delivered in ${specs['Pack Size / UOM']}${brandFrom} for clean inventory tracking across departments.`,
    `Ready-to-issue ${specs['Pack Size / UOM']} unit${brandBy}, suited for scheduled office restocking.`,
  ];

  const applicationBullet: AboutThisItemBullet =
    catLower.includes('housekeeping') || catLower.includes('hygiene')
      ? {
          highlight: 'IDEAL FOR FACILITIES',
          text: [
            `Well suited for offices, pantries, washrooms, hospitality spaces, and commercial housekeeping routines.`,
            `Trusted across corporate buildings, clinics, campuses, and high-footfall commercial restrooms.`,
            `Supports consistent sanitation standards for daily facility maintenance crews.`,
            `Practical for reception areas, breakrooms, and scheduled institutional cleaning rounds.`,
          ][tone],
        }
      : catLower.includes('printer') || catLower.includes('tech')
        ? {
            highlight: 'WORKPLACE COMPATIBILITY',
            text: [
              `Built for steady commercial output across office workstations, print rooms, and administrative desks.`,
              `Designed to keep shared office equipment running smoothly with minimal downtime.`,
              `Ideal for high-volume administrative hubs, billing counters, and back-office desks.`,
              `Supports dependable daily operation for teams handling continuous documentation tasks.`,
            ][tone],
          }
        : catLower.includes('packaging')
          ? {
              highlight: 'DISPATCH & STORAGE READY',
              text: [
                `Designed for clean carton sealing, warehouse staging, and secure transit handling.`,
                `Built to protect outgoing shipments, courier parcels, and bulk warehouse inventory.`,
                `Keeps packing stations fast, tidy, and dependable during peak dispatch cycles.`,
                `Suited for e-commerce fulfillment, storerooms, and inter-branch material transfers.`,
              ][tone],
            }
          : {
              highlight: 'WORKPLACE READY',
              text: [
                `Practical for everyday desk work, document filing, meeting rooms, and organized department supply.`,
                `Ideal for executive desks, conference rooms, HR filing, and daily administrative workflows.`,
                `Keeps team workspaces neat, standardized, and ready for routine office documentation.`,
                `Suited for corporate offices, schools, institutions, and multi-desk team replenishment.`,
              ][tone],
            };

  const bullets: AboutThisItemBullet[] = [
    {
      highlight: primaryHighlightLabel,
      text:
        descSentences[0] ||
        `${displayName} is designed for consistent, dependable day-to-day commercial performance.`,
    },
  ];
  if (specs['Material / Build']) {
    bullets.push({
      highlight: 'BUILD & FINISH',
      text: materialVariants[tone],
    });
  }
  if (specs['Size / Capacity']) {
    bullets.push({
      highlight: 'DIMENSIONS',
      text: sizeVariants[tone],
    });
  }
  if (specs['Pack Size / UOM']) {
    bullets.push({
      highlight: 'SUPPLY & PACK',
      text: packVariants[tone],
    });
  }
  bullets.push(
    descSentences[1] && tone % 2 === 0
      ? {
          highlight: 'PRACTICAL APPLICATION',
          text: descSentences[1],
        }
      : applicationBullet
  );

  return bullets;
}

export interface UnifiedProductGenInput extends AboutThisItemInput {
  lockedSpecKeys?: Record<string, boolean>;
}

export interface UnifiedProductGenResult {
  specifications: StandardizedProductSpecs;
  bullets: AboutThisItemBullet[];
}

/**
 * Single unified image + topic B2B generator for Product Admin & Storefront.
 * Resolves the 5 standardized specifications first (preserving any manually locked
 * Admin spec fields), then builds cohesive "About this item" bullets directly from
 * those exact specifications so there is zero contradiction between the bullets and table.
 */
export function generateUnifiedProductCopyAndSpecs(
  input: UnifiedProductGenInput
): UnifiedProductGenResult {
  const locked = input.lockedSpecKeys || {};
  const existingSpecs = input.specifications && typeof input.specifications === 'object'
    ? input.specifications
    : {};

  // Pass only locked manual specs (excluding generic placeholders) so unlocked/generic fields re-analyze cleanly
  const lockedOnlySpecs: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(existingSpecs)) {
    const lower = k.trim().toLowerCase();
    if ((lower === 'specs' || locked[lower]) && !isGenericSpecPlaceholder(v)) {
      lockedOnlySpecs[k] = v;
    }
  }

  const specifications = getStandardizedProductSpecs({
    ...input,
    specifications: lockedOnlySpecs,
  });

  const bullets = getAboutThisItemBullets({
    ...input,
    specifications: { ...specifications } as Record<string, string>,
    forceRegenerate: input.forceRegenerate ?? true,
  });

  return { specifications, bullets };
}
