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

  // 2. Strip leading SEO / filler words (repeat in case of stacked prefixes like "Bulk Wholesale ...")
  // Note: negative lookahead preserves genuine brand name "Best Print"
  for (let i = 0; i < 3; i++) {
    const next = name
      .replace(/^(?:wholesaler\s*bazzar|wholesalerbazzar|wholesaler|wholesale|bulk|premium|buy|genuine|original|high\s+quality|top\s+quality|cheapest|corporate|b2b|commercial\s+grade)\s+/i, '')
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

/**
 * Single-source-of-truth canonical product image list for a product record.
 * Strictly reads ONLY that product's own images[] / image / imageUrl fields.
 */
export function getCanonicalProductImages(
  product: { images?: unknown; image?: unknown; imageUrl?: unknown } | null | undefined,
  fallback: string = FALLBACK_PRODUCT_IMAGE
): string[] {
  if (!product) return [getVersionedImageUrl(fallback)];
  const candidates: string[] = [];
  if (Array.isArray(product.images)) {
    for (const img of product.images) {
      if (isValidProductImageUrl(img)) {
        candidates.push(img.trim());
      }
    }
  }
  if (candidates.length === 0 && isValidProductImageUrl(product.image)) {
    candidates.push(product.image.trim());
  }
  if (candidates.length === 0 && isValidProductImageUrl(product.imageUrl)) {
    candidates.push(product.imageUrl.trim());
  }
  if (candidates.length > 0) {
    return Array.from(new Set(candidates)).map((u) => getVersionedImageUrl(u));
  }
  return [getVersionedImageUrl(fallback)];
}

/**
 * Resolves the exact canonical absolute HTTPS image URL for OpenGraph, Twitter Cards,
 * and Schema.org structured data so search/social thumbnails never pick another product's image.
 */
export function getAbsoluteProductImageUrl(
  product: { images?: unknown; image?: unknown; imageUrl?: unknown } | null | undefined,
  siteUrl: string,
  fallbackPath: string = '/images/officebazzar-logo-transparent.webp'
): string {
  const cleanSiteUrl = siteUrl.replace(/\/+$/, '');
  const rawCandidates: string[] = [];
  if (product) {
    if (Array.isArray(product.images)) {
      for (const img of product.images) {
        if (isValidProductImageUrl(img)) rawCandidates.push(img.trim());
      }
    }
    if (rawCandidates.length === 0 && isValidProductImageUrl(product.image)) {
      rawCandidates.push(product.image.trim());
    }
    if (rawCandidates.length === 0 && isValidProductImageUrl(product.imageUrl)) {
      rawCandidates.push(product.imageUrl.trim());
    }
  }
  const chosen = rawCandidates[0];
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
