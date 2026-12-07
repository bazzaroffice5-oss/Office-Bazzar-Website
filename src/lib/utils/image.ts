/**
 * Central Image URL Resolution & Versioning Utility
 *
 * Provides immutable CDN cache invalidation, format normalization,
 * and robust URL validation for all internal, CDN, external, and API-served product images.
 */

export const CATALOG_IMAGE_VERSION = '20261116_v32_durable_product_images';
export const FALLBACK_PRODUCT_IMAGE = '/assets/placeholder-product.svg';

export function getVersionedImageUrl(url: string | null | undefined): string {
  if (!url) return `${FALLBACK_PRODUCT_IMAGE}?v=${CATALOG_IMAGE_VERSION}`;
  const trimmed = url.trim();
  if (
    trimmed.includes('?v=') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  ) {
    return trimmed;
  }
  return `${trimmed}?v=${CATALOG_IMAGE_VERSION}`;
}

/**
 * Validates whether a given image source is a non-empty, renderable image path or URL.
 * Accepts:
 * - Relative URLs (/assets/..., /api/products/images/..., /images/..., /uploads/...)
 * - Absolute HTTPS / HTTP URLs (https://..., http://...)
 * - Data URIs (data:image/...)
 * - Blob URIs (blob:...)
 * Rejects:
 * - Null, undefined, empty strings, whitespace, or the fallback placeholder itself.
 */
export function isValidProductImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (
    trimmed === FALLBACK_PRODUCT_IMAGE ||
    trimmed.startsWith('/assets/placeholder-product.svg')
  ) {
    return false;
  }
  return (
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('blob:')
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

const BOILERPLATE_DESC_REGEX =
  /supplied by office\s*bazzar|corporate offices|enterprises?|facility managers|procurement managers|across india|\bb2b\b|annual rate contracts|input tax credit|regional fulfillment hubs/i;

/**
 * Returns true if a product description is empty or contains old generic filler boilerplate.
 */
export function isBoilerplateProductDescription(desc?: string | null): boolean {
  if (!desc || typeof desc !== 'string') return true;
  const trimmed = desc.trim();
  if (!trimmed) return true;
  return BOILERPLATE_DESC_REGEX.test(trimmed);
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

/**
 * Builds a clean, simple 2-line description strictly about the actual product and how it is used.
 * Never includes "B2B", "corporate", "enterprise(s)", "managers", or regional filler.
 */
export function buildSimpleProductDescription(input: {
  name?: string;
  brandName?: string;
  categoryName?: string;
  subcategoryName?: string;
  packSize?: string;
  url?: string;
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

  const pack = (input.packSize || '').trim();
  const packSentence = pack ? `Available in ${pack}.` : '';
  const combined = `${rawName} ${input.subcategoryName || ''} ${input.categoryName || ''}`.toLowerCase();

  let line1 = '';
  let line2 = '';

  if (/(file|folder|binder|clip|clipboard|divider|sleeve|pouch|sheet protector|card holder)/i.test(combined)) {
    line1 = `${displayName} keeps papers, sheets, and everyday documents neatly organized and protected.`;
    line2 = `Designed for easy filing, quick access, and tidy desk storage. ${packSentence}`.trim();
  } else if (/(stapler|punch|scissor|cutter|pin|gem clip|binder clip|staple)/i.test(combined)) {
    line1 = `${displayName} is a practical desk tool built for smooth, reliable paper fastening and handling.`;
    line2 = `Suitable for daily paperwork, document binding, and routine desk tasks. ${packSentence}`.trim();
  } else if (/(pen|pencil|marker|highlighter|refill|eraser|sharpener|correction|ink|sketch)/i.test(combined)) {
    line1 = `${displayName} delivers smooth, clear writing and marking for everyday note-taking and documentation.`;
    line2 = `Comfortable to hold and dependable for regular writing tasks. ${packSentence}`.trim();
  } else if (/(paper|notebook|diary|register|notepad|sticky note|post-it|pad|envelope|ream)/i.test(combined)) {
    line1 = `${displayName} offers clean, smooth paper quality for clear writing, printing, and record-keeping.`;
    line2 = `Ideal for daily notes, printing, mailing, and routine paperwork. ${packSentence}`.trim();
  } else if (/(dustbin|dust bin|waste bin|trash|garbage|bin|caddy|trolley|wringer)/i.test(combined)) {
    line1 = `${displayName} is a sturdy waste-handling essential built for hygienic, convenient disposal.`;
    line2 = `Helps keep rooms, washrooms, and work areas clean and clutter-free. ${packSentence}`.trim();
  } else if (/(tissue|napkin|towel|roll|toilet paper|facial)/i.test(combined)) {
    line1 = `${displayName} provides soft, absorbent paper hygiene for everyday hand and surface wiping.`;
    line2 = `Convenient for desks, pantries, dining spaces, and washrooms. ${packSentence}`.trim();
  } else if (/(cleaner|chemical|detergent|sanitizer|handwash|soap|disinfectant|freshener|spray|liquid|phenyl|bleach|acid|wash)/i.test(combined)) {
    line1 = `${displayName} is an effective cleaning and hygiene solution formulated for fresh, spotless surfaces.`;
    line2 = `Helps maintain daily cleanliness and odor control across floors, washrooms, and workspaces. ${packSentence}`.trim();
  } else if (/(mop|broom|brush|wiper|cloth|duster|sponge|scrub|glove|apron|dispenser|dryer)/i.test(combined)) {
    line1 = `${displayName} is a durable housekeeping accessory designed for thorough, effortless daily cleaning.`;
    line2 = `Built for regular surface care, washroom upkeep, and routine hygiene tasks. ${packSentence}`.trim();
  } else if (/(printer|toner|cartridge|drum|scanner|shredder|laminat|calculator|keyboard|mouse|usb|cable|adapter|ups|battery)/i.test(combined)) {
    line1 = `${displayName} delivers dependable everyday performance for printing, desk equipment, and tech workflows.`;
    line2 = `Designed for consistent output, easy setup, and smooth daily operation. ${packSentence}`.trim();
  } else if (/(box|carton|tape|bubble|stretch|wrap|strap|courier|poly|bag|pouch|roll|label|packaging)/i.test(combined)) {
    line1 = `${displayName} provides strong, dependable packaging protection for storing, sealing, and shipping items.`;
    line2 = `Useful for wrapping parcels, securing cartons, and keeping contents safe in transit. ${packSentence}`.trim();
  } else if (/(bottle|flask|cup|mug|glass|tray|kettle|water|pantry)/i.test(combined)) {
    line1 = `${displayName} is a practical everyday utility item built for convenient daily use.`;
    line2 = `Easy to handle, clean, and maintain for regular use at desks and pantries. ${packSentence}`.trim();
  } else {
    const cat = (input.subcategoryName || input.categoryName || 'workplace essential').trim().toLowerCase();
    line1 = `${displayName} is a reliable ${cat} designed for practical everyday use.`;
    line2 = `Built for steady daily performance and convenient handling. ${packSentence}`.trim();
  }

  return `${line1}\n${line2}`;
}
