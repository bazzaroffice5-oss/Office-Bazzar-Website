import { devLog, devWarn } from '@/lib/logger';
import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI, Type } from '@google/genai';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import {
  cleanProductName,
  generateUnifiedProductCopyAndSpecs,
  isGenericSpecPlaceholder,
  normalizeProductImageUrl,
  pickRepresentativeB2bSize,
  type AboutThisItemBullet,
  type StandardizedProductSpecs,
} from '@/lib/utils/image';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const CANONICAL_CATEGORIES = [
  'Office Stationery',
  'Housekeeping & Hygiene',
  'Printers & Technology',
  'Packaging Supplies',
] as const;

type CanonicalCategory = (typeof CANONICAL_CATEGORIES)[number];

// Lightweight bounded in-memory TTL cache (max 60 entries, 10 min TTL) so repeated clicks return instantaneously
const VISION_CACHE_TTL_MS = 10 * 60 * 1000;
const VISION_CACHE_MAX_ENTRIES = 60;
const visionAnalysisCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();

function getCachedVisionAnalysis(key: string): Record<string, unknown> | null {
  const entry = visionAnalysisCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    visionAnalysisCache.delete(key);
    return null;
  }
  return entry.payload;
}

function setCachedVisionAnalysis(key: string, payload: Record<string, unknown>): void {
  if (visionAnalysisCache.size >= VISION_CACHE_MAX_ENTRIES) {
    const oldestKey = visionAnalysisCache.keys().next().value;
    if (oldestKey) visionAnalysisCache.delete(oldestKey);
  }
  visionAnalysisCache.set(key, { expiresAt: Date.now() + VISION_CACHE_TTL_MS, payload });
}

interface ExtractedProductFacts {
  brand: string;
  category: CanonicalCategory | '';
  modelVariant: string;
  materialBuild: string;
  size: string;
  packSize: string;
  color: string;
  compatibility: string;
  intendedUse: string;
  isHousekeepingTool?: boolean;
  bristleOrSweepType?: string;
  handleLength?: string;
  headWidth?: string;
  useEnvironment?: string;
}

const TONE_MODES = [
  {
    name: 'Concise B2B',
    directive:
      'Concise B2B tone — crisp, direct buyer-focused bullets covering real workplace use case, confirmed build/dimensions, fit/compatibility, and bulk/ARC replenishment. Omit unconfirmed attributes cleanly; no filler or repetition.',
  },
  {
    name: 'Spec-Focused',
    directive:
      'Spec-Focused tone — specification-first phrasing leading with confirmed material, handle/head/size dimensions, bristle/model variant, and pack UOM, omitting any unconfirmed attributes cleanly.',
  },
  {
    name: 'Procurement-Ready',
    directive:
      'Procurement-Ready tone — structured corporate buying language highlighting facility/office standardization, durability, repeat-order consistency, and bulk/ARC suitability.',
  },
] as const;

function extractStructuredSignalsFromContext(input: {
  rawTitle?: string;
  title: string;
  sku: string;
  category: string;
  subcategory: string;
  packSize: string;
  imageHints: string[];
}): {
  size: string;
  packSize: string;
  material: string;
  color: string;
  compatibility: string;
  isHousekeepingTool: boolean;
  bristleOrSweepType: string;
  handleLength: string;
  headWidth: string;
  useEnvironment: string;
  containerOrBinType: string;
  lidOrHandleModifier: string;
} {
  const filenameTokens = input.imageHints
    .map((u) => {
      const clean = u.split('?')[0].replace(/\/+$/, '');
      const segments = clean.split('/').filter(Boolean).slice(-2);
      return segments
        .map((seg) => seg.replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '))
        .join(' ');
    })
    .join(' ');

  const skuTokens = input.sku
    .replace(/^OB[-_]?/i, '')
    .replace(/[-_]+/g, ' ')
    .replace(/\b\d{4,}\b/g, '')
    .trim();

  // Include rawTitle BEFORE cleanProductName() strips parenthetical sizes/volumes like (12 L), (500 ml), (Pedal)
  const corpus = [input.rawTitle, input.title, input.packSize, input.subcategory, skuTokens, filenameTokens]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  const lowerAll = `${corpus} ${input.category}`.toLowerCase();
  const isHousekeepingTool =
    /\b(broom|jhadu|mop|wiper|squeegee|brush|scrubber|duster|stick|rod|handle|sweeper|cobweb|dustpan)\b/.test(lowerAll);

  // Housekeeping broom / stick / mop specific signals
  let bristleOrSweepType = '';
  if (/\bcoco\b|\bcoconut\b|\bseekh\b|\bkhajoor\b/.test(lowerAll)) {
    bristleOrSweepType = 'Natural Coco / Stiff Sweep Bristles';
  } else if (/\bphool\b|\bgrass\b|\bsoft\s+broom\b/.test(lowerAll)) {
    bristleOrSweepType = 'Soft Grass / Fine-Dust Bristles';
  } else if (/\bhard\s+(?:broom|bristle|brush|floor)\b|\bpush\s+broom\b|\broad\s+broom\b|\byard\b/.test(lowerAll)) {
    bristleOrSweepType = 'Heavy-Duty Stiff Bristles';
  } else if (/\bnylon\b/.test(lowerAll)) {
    bristleOrSweepType = 'Nylon Bristles';
  } else if (/\bmicrofiber\b/.test(lowerAll)) {
    bristleOrSweepType = 'Absorbent Microfiber Pad';
  } else if (/\bcotton\b/.test(lowerAll)) {
    bristleOrSweepType = 'Cotton Wet-Mop Yarn';
  } else if (/\brubber\b|\bwiper\b|\bsqueegee\b/.test(lowerAll)) {
    bristleOrSweepType = 'Flexible Rubber Wiper Blade';
  } else if (/\bpvc\b|\bplastic\b/.test(lowerAll) && isHousekeepingTool) {
    bristleOrSweepType = 'Synthetic PVC Bristles';
  }

  let handleLength = '';
  const handleMatch = corpus.match(/\b(\d+(?:\.\d+)?\s*(?:ft|feet|cm|inch|inches|in|mm)\s*(?:long\s+)?(?:handle|stick|rod|pole))\b/i)
    || corpus.match(/\b((?:handle|stick|rod|pole)\s*[:-]?\s*\d+(?:\.\d+)?\s*(?:ft|feet|cm|inch|inches|in|mm))\b/i);
  if (handleMatch?.[1]) {
    handleLength = handleMatch[1].replace(/\s+/g, ' ').trim();
  } else if (/\btelescopic\b|\bextendable\b/i.test(corpus) && isHousekeepingTool) {
    handleLength = 'Telescopic Extendable Handle';
  } else if (/\blong\s+handle\b|\bwith\s+(?:stick|rod|handle)\b/i.test(corpus) && isHousekeepingTool) {
    handleLength = 'Long Handle';
  }

  let headWidth = '';
  const headMatch = corpus.match(/\b(\d+(?:\.\d+)?\s*(?:inch|inches|in|cm|mm)\s*(?:head|width|wide|blade|frame|brush|broom|wiper))\b/i);
  if (headMatch?.[1]) {
    headWidth = headMatch[1].replace(/\s+/g, ' ').trim();
  }

  let useEnvironment = '';
  if (isHousekeepingTool) {
    if (/\boutdoor\b|\bhard\b|\bcoco\b|\broad\b|\byard\b|\bparking\b|\bconcrete\b|\brough\b/.test(lowerAll)) {
      useEnvironment = 'Outdoor courtyards, parking areas, and rough concrete floors';
    } else if (/\btoilet\b|\bwashroom\b|\bbathroom\b|\bcommode\b/.test(lowerAll)) {
      useEnvironment = 'Commercial washrooms and restroom sanitation';
    } else if (/\bglass\b|\bwindow\b/.test(lowerAll)) {
      useEnvironment = 'Glass partitions, windows, and smooth commercial surfaces';
    } else {
      useEnvironment = 'Indoor office floors, corridors, and commercial facility upkeep';
    }
  }

  // Dedicated container / bin / bucket / mug / tray variant detection
  let containerOrBinType = '';
  if (/\b(bio[\s-]?hazard|bio[\s-]?medical|medical\s+waste)\b/i.test(lowerAll)) {
    containerOrBinType = /\bpedal\b|\bfoot\b/i.test(lowerAll)
      ? 'Bio-Hazard Pedal Waste Bin'
      : 'Bio-Hazard / Biomedical Waste Bin';
  } else if (/\b(pedal|foot[\s-]?operated|foot\s+pedal)\b/i.test(lowerAll) && /\b(dust\s*bin|dustbin|bin|waste)\b/i.test(lowerAll)) {
    containerOrBinType = 'Pedal Dustbin';
  } else if (/\b(swing|flip[\s-]?top|push[\s-]?lid|push\s+flap)\b/i.test(lowerAll) && /\b(dust\s*bin|dustbin|bin|waste)\b/i.test(lowerAll)) {
    containerOrBinType = 'Swing-Lid Dustbin';
  } else if (/\b(mesh|wire\s*mesh|perforated|net)\b/i.test(lowerAll) && /\b(dust\s*bin|dustbin|bin|waste|basket)\b/i.test(lowerAll)) {
    containerOrBinType = 'Mesh Waste Bin';
  } else if (/\b(wheel(?:ed)?|trolley)\b/i.test(lowerAll) && /\b(dust\s*bin|dustbin|bin|waste)\b/i.test(lowerAll)) {
    containerOrBinType = 'Wheeled Waste Bin';
  } else if (/\b(dust\s*bin|dustbin|waste\s*bin|trash\s*bin)\b/i.test(lowerAll)) {
    containerOrBinType = /\bwith\s+lid\b|\blid\b|\bcover\b/i.test(lowerAll)
      ? 'Dustbin with Lid'
      : 'Open-Top Waste Bin';
  } else if (/\bbucket\b/i.test(lowerAll)) {
    if (/\bmop\b|\bwringer\b|\bspin\b/i.test(lowerAll)) {
      containerOrBinType = 'Mop Wringer Bucket';
    } else if (/\bwith\s+lid\b|\blid\b/i.test(lowerAll)) {
      containerOrBinType = 'Utility Bucket with Lid';
    } else {
      containerOrBinType = 'Utility Bucket';
    }
  } else if (/\b(bath\s*mug|plastic\s*mug|water\s*mug|coffee\s*mug|tea\s*mug|mug)\b/i.test(lowerAll)) {
    containerOrBinType = /\bcoffee\b|\btea\b|\bceramic\b|\bpantry\b/i.test(lowerAll)
      ? 'Coffee / Pantry Mug'
      : 'Utility Plastic Mug';
  } else if (/\b(document\s*(?:paper\s*)?tray|paper\s*tray|letter\s*tray|desk\s*tray|serving\s*tray|keyboard\s*tray|tray)\b/i.test(lowerAll)) {
    if (/\bkeyboard\s*tray\b/i.test(lowerAll)) {
      containerOrBinType = 'Under-Desk Keyboard Tray';
    } else if (/\bserving\s*tray\b/i.test(lowerAll)) {
      containerOrBinType = 'Serving Tray';
    } else if (/\bdocument|paper|letter|desk|tier\b/i.test(lowerAll)) {
      containerOrBinType = 'Document Paper Tray';
    } else {
      containerOrBinType = 'Utility Tray';
    }
  }

  let lidOrHandleModifier = '';
  if (/\bpedal\b|\bfoot[\s-]?operated\b/i.test(lowerAll)) {
    lidOrHandleModifier = 'Foot-Pedal Lid';
  } else if (/\bswing\s*lid\b|\bswing\s*top\b|\bflip[\s-]?top\b/i.test(lowerAll)) {
    lidOrHandleModifier = 'Swing Lid';
  } else if (/\bwith\s+lid\b|\blid\b/i.test(lowerAll) && containerOrBinType && !/lid/i.test(containerOrBinType)) {
    lidOrHandleModifier = 'With Lid';
  } else if (/\bdual\s+handle\b|\bside\s+handle\b/i.test(lowerAll)) {
    lidOrHandleModifier = 'Dual Side Handles';
  } else if (/\bwith\s+handle\b|\bplastic\s+handle\b|\bmetal\s+handle\b/i.test(lowerAll) && !handleLength) {
    lidOrHandleModifier = 'With Carry Handle';
  }

  // 1. Dimensions / GSM / Volume / Capacity / Handle & Head measurements (skip paper formats/GSM for housekeeping tools)
  const sizeParts: string[] = [];
  if (handleLength && /\d/.test(handleLength)) sizeParts.push(handleLength);
  if (headWidth) sizeParts.push(headWidth);

  const dimMatch = corpus.match(/\b(\d+(?:\.\d+)?\s*[x×]\s*\d+(?:\.\d+)?(?:\s*[x×]\s*\d+(?:\.\d+)?)?\s*(?:mm|cm|in|inch|inches|ft|m))\b/i);
  if (dimMatch?.[1]) sizeParts.push(dimMatch[1].replace(/\s+/g, ' ').replace(/x/i, '×'));

  const volWeightRegex = isHousekeepingTool
    ? /\b(\d+(?:\.\d+)?[\s-]*(?:ml|l|ltrs?|litres?|liters?|g|gm|gms|kg|mm|cm|ft|inch|inches))\b/gi
    : /\b(\d+(?:\.\d+)?[\s-]*(?:ml|l|ltrs?|litres?|liters?|g|gm|gms|kg|gsm|micron|microns|mm|cm|gb|tb|sheets?|pages?|ply|pulls?))\b/gi;
  for (const m of corpus.matchAll(volWeightRegex)) {
    if (!m[1]) continue;
    const normalized = m[1]
      .replace(/[\s-]+/g, ' ')
      .replace(/\bltrs?\b|\blitres?\b|\bliters?\b/i, 'L')
      .replace(/\bml\b/i, 'ml')
      .replace(/\bgms?\b/i, 'g')
      .replace(/\bgsm\b/i, 'GSM');
    if (!sizeParts.some((s) => s.toLowerCase().includes(normalized.toLowerCase()))) {
      sizeParts.push(normalized);
    }
    if (sizeParts.length >= 2) break;
  }

  if (!isHousekeepingTool) {
    const paperFormatMatch = corpus.match(/\b(A3|A4|A5|A6|B4|B5|FS|Foolscap|Legal|Letter)\b/i);
    if (paperFormatMatch?.[1]) {
      const fmt = paperFormatMatch[1].toUpperCase();
      if (!sizeParts.some((s) => s.toUpperCase() === fmt)) {
        sizeParts.unshift(fmt);
      }
    }
    const tipMatch = corpus.match(/\b(0\.\d+\s*mm|1\.\d+\s*mm)\b/i);
    if (tipMatch?.[1] && !sizeParts.some((s) => s.toLowerCase().includes(tipMatch[1].toLowerCase()))) {
      sizeParts.push(tipMatch[1].replace(/\s+/g, ' '));
    }
  }

  // 2. Pack / Unit quantity
  let packSize = '';
  const packPatterns = [
    /\b((?:pack|box|set|carton|case|bundle|roll|strip|pouch|jar|can|bottle|ream)\s+of\s+\d+(?:\s*(?:pcs|pieces|units|sheets|rolls|pens|pads|bags|bottles))?)\b/i,
    /\b(\d+\s*[x×]\s*\d+(?:\.\d+)?\s*(?:ml|l|g|kg|pcs|sheets|rolls))\b/i,
    /\b(\d+\s*(?:pcs|pieces|sheets|rolls|pads|bags|envelopes|clips|pins|sticks|pouches|units))\b/i,
  ];
  for (const re of packPatterns) {
    const m = corpus.match(re);
    if (m?.[1]) {
      packSize = m[1].replace(/\s+/g, ' ').trim();
      break;
    }
  }

  // 3. Material / Build
  const materialMap: Array<[RegExp, string]> = [
    [/\bmicrofiber\b/i, 'Microfiber'],
    [/\b(?:304\s*)?stainless\s*steel\b|\bss\s+(?:rod|handle|stick)\b/i, 'Stainless Steel'],
    [/\bwooden\b|\bwood\s+(?:handle|stick)\b|\bbamboo\b/i, 'Wood / Bamboo Handle'],
    [/\bmetal\s+(?:rod|handle|stick)\b|\bpowder[\s-]?coated\s+(?:rod|handle|steel)\b/i, 'Powder-Coated Metal Rod'],
    [/\b(?:heavy[\s-]?duty\s*)?abs\b/i, 'ABS Plastic'],
    [/\bhdpe\b/i, 'HDPE Plastic'],
    [/\bldpe\b/i, 'LDPE Polythene'],
    [/\bpolypropylene\b|\bpp\s+body\b|\bpp\s+sheet\b/i, 'Polypropylene (PP)'],
    [/\bpvc\b/i, 'PVC'],
    [/\bcorrugated\b/i, 'Corrugated Kraft Board'],
    [/\bkraft\s+paper\b/i, 'Kraft Paper'],
    [/\bbopp\b/i, 'BOPP Film with Acrylic Adhesive'],
    [/\bacrylic\b/i, 'Acrylic'],
    [/\balumin(?:i)?um\b/i, 'Aluminum'],
    [/\bcotton\b/i, 'Cotton Yarn'],
    [/\bnylon\b/i, 'Nylon'],
    [/\bwood[\s-]?free\s+paper\b|\bcopier\s+paper\b/i, 'Wood-Free Paper'],
    [/\bliquid\s+concentrate\b|\bconcentrate\b/i, 'Liquid Concentrate'],
  ];
  const materials: string[] = [];
  if (bristleOrSweepType) materials.push(bristleOrSweepType);
  for (const [re, label] of materialMap) {
    if (re.test(corpus) && !materials.some((m) => m.toLowerCase().includes(label.toLowerCase()))) {
      materials.push(label);
    }
    if (materials.length >= 2) break;
  }

  // 4. Color
  const colorMatch = corpus.match(/\b(black|blue|red|green|yellow|white|grey|gray|orange|pink|purple|brown|silver|transparent|clear|assorted)\b/i);
  const color = colorMatch?.[1]
    ? colorMatch[1].charAt(0).toUpperCase() + colorMatch[1].slice(1).toLowerCase()
    : '';

  // 5. Printer / Model Compatibility (skip for housekeeping tools)
  const compatParts: string[] = [];
  if (!isHousekeepingTool) {
    const tonerModelMatch = corpus.match(/\b((?:HP|Canon|Brother|Epson|Samsung|Ricoh|Kyocera|Xerox)\s+[A-Z0-9][A-Z0-9/-]{1,14}(?:\s+[A-Z0-9-]{2,12})?)\b/i);
    if (tonerModelMatch?.[1]) compatParts.push(tonerModelMatch[1].trim());
    const codeMatch = corpus.match(/\b((?:Q2612A|CC388A|CE278A|CF228A|W1103A|CRG[\s-]?\d+|TN[\s-]?\d+|DR[\s-]?\d+|12A|88A|78A|36A|35A|05A|80A|303|325|328|925|003|664|005))\b/i);
    if (codeMatch?.[1] && !compatParts.some((c) => c.toLowerCase().includes(codeMatch[1].toLowerCase()))) {
      compatParts.push(codeMatch[1].toUpperCase());
    }
  }

  return {
    size: sizeParts.slice(0, 2).join(', '),
    packSize,
    material: materials.join(', '),
    color,
    compatibility: compatParts.join(' / '),
    isHousekeepingTool,
    bristleOrSweepType,
    handleLength,
    headWidth,
    useEnvironment,
    containerOrBinType,
    lidOrHandleModifier,
  };
}

function extractCapacityAndPackFromText(text: string): { size: string; packSize: string } {
  if (!text) return { size: '', packSize: '' };
  let size = '';
  const capMatch = text.match(
    /\b(\d+(?:\.\d+)?[\s-]*(?:ml|l|ltrs?|litres?|liters?|g|gm|gms|kg|gsm|mm|cm|inch|inches|ft))\b/i
  );
  if (capMatch?.[1]) {
    const candidate = capMatch[1]
      .replace(/[\s-]+/g, ' ')
      .replace(/\bltrs?\b|\blitres?\b|\bliters?\b/i, 'L')
      .replace(/\bml\b/i, 'ml')
      .replace(/\bgms?\b/i, 'g')
      .replace(/\bgsm\b/i, 'GSM')
      .trim();
    if (candidate && !isGenericSpecPlaceholder(candidate)) {
      size = candidate;
    }
  }

  let packSize = '';
  const packMatch =
    text.match(/\b((?:pack|box|set|carton|case|bundle|roll|strip|pouch|jar|can|bottle|ream)\s+of\s+\d+(?:\s*(?:pcs|pieces|units|sheets|rolls|pens|pads|bags|bottles))?)\b/i) ||
    text.match(/\b(\d+\s*[x×]\s*\d+(?:\.\d+)?\s*(?:ml|l|g|kg|pcs|sheets|rolls))\b/i) ||
    text.match(/\b(\d+\s*(?:unit|units|pc|pcs|piece|pieces|roll|rolls|pack|packs|box|boxes|set|sets|ream|reams|bottle|bottles|can|cans))\b/i);
  if (packMatch?.[1]) {
    const rawPack = packMatch[1].replace(/\s+/g, ' ').trim();
    const formatted = rawPack.charAt(0).toUpperCase() + rawPack.slice(1);
    if (formatted && !isGenericSpecPlaceholder(formatted)) {
      packSize = formatted;
    }
  }
  return { size, packSize };
}

function clampHighlightWordBoundary(raw: string, maxLen = 22): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  const trimmed = (lastSpace >= 6 ? cut.slice(0, lastSpace) : cut).replace(/[&/,:;\-–—]+$/g, '').trim();
  return trimmed || clean.slice(0, maxLen).trim();
}

function resolveCleanPackFallback(corpus: string): string {
  const n = corpus.toLowerCase();
  if (/\b(tapes?|toilet rolls?|mat roll|strapping roll|packing patti|stretch|bubble|butter paper)\b/.test(n)) {
    return '1 Roll';
  }
  if (/\b(copier paper|bond paper)\b/.test(n)) {
    return '1 Ream (500 Sheets)';
  }
  if (/\b(garbage bags?|trash bags?|tissues?|napkins?|gloves?|sticky notes?|erasers?|pencils?|pens?|clips?|pins?|rubber bands?)\b/.test(n)) {
    return '1 Pack';
  }
  if (/\b(cleaner|phenyl|dish wash|dishwash|handwash|hand wash|sanitizer|liquid|gel|spray|freshener)\b/.test(n)) {
    return '1 Bottle / Can';
  }
  return '1 Unit (Piece)';
}

function isDefaultStoreBrand(val: string): boolean {
  return /^office\s*bazzar$/i.test(val.trim());
}

function formatSafeVisionReason(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/timeout|aborted/i.test(msg)) return 'Gemini Vision timed out; used title/filename signals.';
  if (/429|quota|resource_exhausted|rate/i.test(msg)) return 'Gemini Vision rate-limited; used title/filename signals.';
  if (/401|403|api.?key|permission|unauthorized/i.test(msg)) return 'Gemini Vision auth unavailable; used title/filename signals.';
  if (/json|parse/i.test(msg)) return 'Gemini Vision returned unreadable output; used title/filename signals.';
  return 'Gemini Vision unavailable; used title/filename signals.';
}

const BANNED_CLICHE_REGEX =
  /\b(elevate|revolutionize|seamless|seamlessly|game[\s-]?changer|unmatched|cutting[\s-]?edge|next[\s-]?generation|streamline your workflow|empower|synergy|unlock|delight|ultimate solution|world[\s-]?class|state[\s-]?of[\s-]?the[\s-]?art|redefine|transform your|hassle[\s-]?free|commercial standard|standard commercial|commercial grade|regular format|standard commercial size|commercial office-grade material|1 pack \/ unit|unit in business|verify on pack|check label \/ on request|gst|hsn)\b/i;

const BARE_GENERIC_VARIANT_REGEX =
  /^(?:broom|mop|wiper|brush|duster|bucket|bin|dustbin|cleaner|liquid|soap|spray|tissue|napkin|paper|pen|pencil|marker|file|folder|notebook|notepad|tape|box|carton|bag|pouch|roll|pad|clip|pin|stapler|toner|cartridge|printer|bottle|can|holder|stand|tray|board|mat|gloves|mask|sheet|kit|set|pack|unit|item|product)$/i;

const RAW_BULLET_PREFIX_REGEX =
  /^(?:brand\s*(?:and|&)\s*category|material\s*(?:and|&)\s*build|pack\s*size(?:\s*\/\s*uom)?|size\s*(?:and|&)\s*pack\s*size|size\s*(?:and|&)\s*capacity|intended\s*use|visible\s*form\s*\/\s*material)\s*[:\-–—]+\s*/i;

function isBareGenericVariant(val: string): boolean {
  const cleaned = val.trim();
  if (!cleaned) return true;
  return BARE_GENERIC_VARIANT_REGEX.test(cleaned);
}

function deriveSpecificVariant(
  title: string,
  brand: string,
  parsedSignals: ReturnType<typeof extractStructuredSignalsFromContext>,
  rawModel: string
): string {
  const candidate = sanitizeAiSpecValue(rawModel);
  if (candidate && !isBareGenericVariant(candidate)) return candidate;

  const signalVariant = [
    parsedSignals.containerOrBinType,
    parsedSignals.compatibility,
    parsedSignals.bristleOrSweepType,
    parsedSignals.handleLength || parsedSignals.lidOrHandleModifier,
    parsedSignals.color,
  ]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx)
    .slice(0, 2)
    .join(' • ');
  if (signalVariant && !isBareGenericVariant(signalVariant)) return signalVariant;

  let fromTitle = title.trim();
  if (brand) {
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    fromTitle = fromTitle.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '').trim();
  }
  fromTitle = fromTitle
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[-–—:,/\s]+|[-–—:,/\s]+$/g, '')
    .trim();

  if (fromTitle && fromTitle.length >= 3 && fromTitle.length <= 52 && !isBareGenericVariant(fromTitle) && !isGenericSpecPlaceholder(fromTitle)) {
    return fromTitle;
  }
  return candidate;
}

const UNGROUNDED_CLAIM_REGEX =
  /\b(iso\s*\d+|fda\s*approved|bis\s*certified|eco[\s-]?certified|warranty|guarantee[ds]?|money[\s-]?back|\d{1,3}(?:\.\d+)?%)\b/i;

interface LoadedInlineImage {
  mimeType: string;
  data: string;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} (${ms}ms)`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function guessMimeType(filePathOrUrl: string, contentType?: string | null): string {
  if (contentType && contentType.startsWith('image/')) {
    return contentType.split(';')[0].trim();
  }
  const lower = filePathOrUrl.toLowerCase().split('?')[0];
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function normalizeCanonicalCategory(raw: unknown, fallbackCategory?: string): CanonicalCategory | '' {
  const probe = `${String(raw || '')} ${String(fallbackCategory || '')}`.toLowerCase();
  for (const cat of CANONICAL_CATEGORIES) {
    if (String(raw || '').trim().toLowerCase() === cat.toLowerCase()) {
      return cat;
    }
  }
  if (/\b(housekeeping|hygiene|clean|sanit|mop|broom|dustbin|tissue|washroom|dishwash|phenyl|soap|detergent)\b/.test(probe)) {
    return 'Housekeeping & Hygiene';
  }
  if (/\b(printer|toner|cartridge|shredder|laminat|calculator|scanner|technology|electronic|ribbon|ink)\b/.test(probe)) {
    return 'Printers & Technology';
  }
  if (/\b(packaging|corrugated|carton|bopp|tape|stretch film|bubble|strapping|courier|packing)\b/.test(probe)) {
    return 'Packaging Supplies';
  }
  if (/\b(stationery|pen|paper|file|folder|notebook|stapler|clip|marker|board|desk|diary|register)\b/.test(probe)) {
    return 'Office Stationery';
  }
  for (const cat of CANONICAL_CATEGORIES) {
    if (String(fallbackCategory || '').trim().toLowerCase() === cat.toLowerCase()) {
      return cat;
    }
  }
  return '';
}

async function loadImageAsInlineData(src: string): Promise<LoadedInlineImage | null> {
  if (!src || typeof src !== 'string') return null;
  const trimmed = src.trim();
  if (!trimmed || trimmed.includes('placeholder-product.svg')) return null;

  // 1. Data URI directly from newly selected local file in Admin
  const dataMatch = trimmed.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (dataMatch) {
    const rawB64 = dataMatch[2].replace(/\s+/g, '');
    if (rawB64.length > 0 && rawB64.length <= 6_000_000) {
      return { mimeType: dataMatch[1], data: rawB64 };
    }
    return null;
  }

  const normalized = normalizeProductImageUrl(trimmed);
  if (!normalized || normalized.startsWith('blob:')) return null;

  // 2. Local public/ asset
  if (normalized.startsWith('/')) {
    const cleanRel = normalized.split('?')[0].replace(/^\/+/, '');
    const publicDir = path.resolve(process.cwd(), 'public');
    const resolved = path.resolve(publicDir, cleanRel);
    if (!resolved.startsWith(publicDir + path.sep) && resolved !== publicDir) {
      return null;
    }
    if (!fs.existsSync(resolved)) return null;
    try {
      const stat = fs.statSync(resolved);
      if (stat.size < 200 || stat.size > 5 * 1024 * 1024) return null;
      const buf = fs.readFileSync(resolved);
      return {
        mimeType: guessMimeType(resolved),
        data: buf.toString('base64'),
      };
    } catch {
      return null;
    }
  }

  // 3. Remote HTTPS/HTTP image URL (Cloudinary or external) — fast abort at 2000ms
  if (/^https?:\/\//i.test(normalized)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    try {
      const res = await fetch(normalized, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          Accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
        },
      });
      if (!res.ok) return null;
      const contentType = res.headers.get('content-type');
      if (contentType && !contentType.toLowerCase().startsWith('image/')) return null;
      const arrBuf = await res.arrayBuffer();
      if (arrBuf.byteLength < 200 || arrBuf.byteLength > 5 * 1024 * 1024) return null;
      return {
        mimeType: guessMimeType(normalized, contentType),
        data: Buffer.from(arrBuf).toString('base64'),
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

function sanitizeAiSpecValue(val: unknown): string {
  if (typeof val !== 'string') return '';
  let cleaned = val
    .replace(/\bOB-[A-Z0-9-]+\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';
  const parts = cleaned
    .split(/\s*,\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    cleaned = Array.from(new Set(parts)).slice(0, 3).join(', ');
  }
  if (cleaned.length > 95) {
    const cut = cleaned.slice(0, 95);
    cleaned = cut.replace(/\s+\S*$/, '').replace(/[,;:\-–—]+$/g, '').trim();
  }
  cleaned = cleaned.replace(/[,;:\-–—\u2026]+$/g, '').replace(/\.{2,}$/g, '').trim();
  if (isGenericSpecPlaceholder(cleaned)) return '';
  if (/unit\s+in\s+business|\bgst\b|\bhsn\b/i.test(cleaned)) return '';
  return cleaned;
}

function sanitizeFactLockedBullet(
  raw: unknown,
  allowedSourceCorpus: string
): { bullet: AboutThisItemBullet | null; rejectedReason?: string } {
  if (!raw || typeof raw !== 'object') return { bullet: null };
  const rec = raw as { highlight?: unknown; text?: unknown };
  let highlight =
    typeof rec.highlight === 'string'
      ? rec.highlight.replace(/\bOB-[A-Z0-9-]+\b/gi, '').replace(/[:-]+$/g, '').trim().toUpperCase()
      : '';
  let text =
    typeof rec.text === 'string'
      ? rec.text
          .replace(/\bOB-[A-Z0-9-]+\b/gi, '')
          .replace(RAW_BULLET_PREFIX_REGEX, '')
          .replace(/\s{2,}/g, ' ')
          .trim()
      : '';
  if (!text || text.length < 10) return { bullet: null };

  // Normalize raw schema-style highlight labels into concise buyer-facing headings
  const rawHighlightMap: Record<string, string> = {
    'BRAND AND CATEGORY': 'PRODUCT OVERVIEW',
    'BRAND & CATEGORY': 'PRODUCT OVERVIEW',
    'MATERIAL AND BUILD': 'BUILD & FINISH',
    'MATERIAL & BUILD': 'BUILD & FINISH',
    'PACK SIZE': 'PACKAGING',
    'PACK SIZE / UOM': 'PACKAGING',
    'SIZE AND PACK SIZE': 'SIZE & PACKAGING',
    'SIZE & PACK SIZE': 'SIZE & PACKAGING',
    'INTENDED USE': 'WORKPLACE USE',
    'VISIBLE FORM / MATERIAL': 'BUILD & FINISH',
  };
  if (highlight && rawHighlightMap[highlight]) {
    highlight = rawHighlightMap[highlight];
  }
  if (highlight) {
    highlight = clampHighlightWordBoundary(highlight, 22);
  }

  // Avoid dangling ellipsis or mid-word truncation
  text = text.replace(/\.{2,}$|\u2026+$/g, '').replace(/[,;:\-–—]+$/g, '').trim();
  if (text && !/[.!?]$/.test(text)) {
    text = `${text}.`;
  }

  const combined = `${highlight} ${text}`;
  if (BANNED_CLICHE_REGEX.test(combined)) {
    return { bullet: null, rejectedReason: 'banned_cliche' };
  }

  const ungroundedMatch = combined.match(UNGROUNDED_CLAIM_REGEX);
  if (ungroundedMatch) {
    const token = ungroundedMatch[0].toLowerCase();
    if (!allowedSourceCorpus.toLowerCase().includes(token)) {
      return { bullet: null, rejectedReason: `ungrounded_claim:${token}` };
    }
  }

  return { bullet: { highlight: highlight || 'KEY FEATURE', text } };
}

function buildFactLockedDeterministicBullets(
  title: string,
  facts: ExtractedProductFacts,
  toneName: (typeof TONE_MODES)[number]['name']
): AboutThisItemBullet[] {
  const bullets: AboutThisItemBullet[] = [];
  const brandLabel = facts.brand && !isGenericSpecPlaceholder(facts.brand) ? facts.brand : '';
  const brandPrefix = brandLabel ? `${brandLabel} ` : '';
  const byBrand = brandLabel ? ` by ${brandLabel}` : '';
  const fromBrand = brandLabel ? ` from ${brandLabel}` : '';
  const categoryLabel = facts.category || 'Office Stationery';
  const hasRealSize = Boolean(facts.size && !isGenericSpecPlaceholder(facts.size));
  const hasRealMaterial = Boolean(facts.materialBuild && !isGenericSpecPlaceholder(facts.materialBuild));
  const hasRealPack = Boolean(facts.packSize && !isGenericSpecPlaceholder(facts.packSize));
  const hasRealModel = Boolean(facts.modelVariant && !isGenericSpecPlaceholder(facts.modelVariant));
  const compatOrVariant = [facts.compatibility, hasRealModel ? facts.modelVariant : '', facts.color]
    .filter(Boolean)
    .filter((v, idx, arr) => arr.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === idx)
    .join(' • ');

  const isHKTool = Boolean(facts.isHousekeepingTool);

  if (toneName === 'Spec-Focused') {
    bullets.push({
      highlight: isHKTool ? 'SWEEP & SURFACE USE' : 'APPLICATION',
      text:
        facts.intendedUse ||
        (isHKTool && facts.useEnvironment
          ? `${brandPrefix}${title} built for ${facts.useEnvironment.toLowerCase()}.`
          : `${brandPrefix}${title} engineered for regular ${categoryLabel.toLowerCase()} usage across commercial offices and facilities.`),
    });

    const specParts = isHKTool
      ? [
          hasRealMaterial ? `Construction: ${facts.materialBuild}` : '',
          facts.handleLength ? `Handle: ${facts.handleLength}` : '',
          facts.headWidth ? `Head width: ${facts.headWidth}` : '',
          hasRealSize && !facts.handleLength && !facts.headWidth ? `Dimensions: ${facts.size}` : '',
        ].filter(Boolean)
      : [
          hasRealMaterial ? `Material: ${facts.materialBuild}` : '',
          hasRealSize ? `Size / Capacity: ${facts.size}` : '',
        ].filter(Boolean);

    if (specParts.length > 0) {
      bullets.push({
        highlight: isHKTool ? 'BRISTLE, HANDLE & SIZE' : 'BUILD & DIMENSIONS',
        text: `${specParts.join('; ')}.`,
      });
    }

    if (compatOrVariant) {
      bullets.push({
        highlight: isHKTool ? 'FINISH & VARIANT' : 'COMPATIBILITY & VARIANT',
        text: `Specification match: ${compatOrVariant} for accurate departmental replacement and fit.`,
      });
    }

    bullets.push({
      highlight: 'PACKAGING & ARC SUPPLY',
      text: hasRealPack
        ? `Supplied as ${facts.packSize}; ready for recurring bulk orders and Annual Rate Contracts (ARC).`
        : `Supplied for recurring corporate bulk orders and Annual Rate Contracts (ARC).`,
    });
  } else if (toneName === 'Procurement-Ready') {
    bullets.push({
      highlight: isHKTool ? 'FACILITY DEPLOYMENT' : 'WORKPLACE USE CASE',
      text:
        facts.intendedUse ||
        (isHKTool && facts.useEnvironment
          ? `Commercial-duty ${title}${byBrand} for ${facts.useEnvironment.toLowerCase()}.`
          : `Standardized ${categoryLabel.toLowerCase()} item${fromBrand} suited for multi-department corporate and institutional deployment.`),
    });

    if (hasRealMaterial || hasRealSize) {
      bullets.push({
        highlight: isHKTool ? 'DURABILITY & ERGONOMICS' : 'SPECIFICATION PROFILE',
        text: `Configured with ${[hasRealMaterial ? facts.materialBuild : '', hasRealSize ? facts.size : ''].filter(Boolean).join(' — ')} for dependable daily shift handling.`,
      });
    }

    if (compatOrVariant) {
      bullets.push({
        highlight: 'MODEL & FIT',
        text: `Variant / compatibility: ${compatOrVariant} — simplifies catalog matching during repeat indents.`,
      });
    }

    bullets.push({
      highlight: 'BULK & ARC SUITABILITY',
      text: hasRealPack
        ? `Unit of supply: ${facts.packSize}, structured for consolidated invoicing, scheduled replenishment, and Pan-India B2B dispatch.`
        : `Available for scheduled bulk procurement, consolidated B2B billing, and Annual Rate Contract (ARC) supply.`,
    });
  } else {
    // Concise B2B
    bullets.push({
      highlight: isHKTool ? 'CLEANING PURPOSE' : 'DAILY USE CASE',
      text:
        facts.intendedUse ||
        (isHKTool && facts.useEnvironment
          ? `${title}${byBrand} for ${facts.useEnvironment.toLowerCase()}.`
          : `${title}${byBrand} for dependable day-to-day ${categoryLabel.toLowerCase()} operations.`),
    });

    if (hasRealMaterial || hasRealSize) {
      bullets.push({
        highlight: isHKTool ? 'BUILD & REACH' : 'BUILD & SIZE',
        text: `${[hasRealMaterial ? facts.materialBuild : '', hasRealSize ? `Size: ${facts.size}` : ''].filter(Boolean).join(' • ')} for reliable everyday handling.`,
      });
    }

    if (compatOrVariant) {
      bullets.push({
        highlight: isHKTool ? 'VARIANT' : 'COMPATIBILITY',
        text: `Matched to ${compatOrVariant} for consistent repeat ordering.`,
      });
    }

    bullets.push({
      highlight: 'BULK & REORDER READY',
      text: hasRealPack
        ? `Packed as ${facts.packSize} for quick stock issue, bulk procurement, and ARC fulfillment.`
        : `Ready for bulk facility/office orders and scheduled ARC replenishment across locations.`,
    });
  }

  return bullets.slice(0, 5);
}

export async function POST(request: NextRequest) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const rawTitle = String(body?.title || '').trim();
    const title = cleanProductName(rawTitle) || rawTitle;
    const sku = String(body?.sku || '').trim().toUpperCase();
    const brandInput = String(body?.brand || '').trim();
    const categoryInput = String(body?.category || '').trim();
    const subcategory = String(body?.subcategory || '').trim();
    const packSizeInput = String(body?.packSize || '').trim();
    const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const imageDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const galleryUrls: string[] = Array.isArray(body?.galleryUrls)
      ? body.galleryUrls.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
      : [];
    const existingSpecs: Record<string, string> =
      body?.existingSpecs && typeof body.existingSpecs === 'object' ? body.existingSpecs : {};
    const lockedSpecKeys: Record<string, boolean> =
      body?.lockedSpecKeys && typeof body.lockedSpecKeys === 'object' ? body.lockedSpecKeys : {};
    const toneIndex = Number.isFinite(Number(body?.toneIndex)) ? Math.abs(Math.floor(Number(body?.toneIndex))) : 0;
    const activeTone = TONE_MODES[toneIndex % TONE_MODES.length];

    if (!title && !imageUrl && !imageDataUrl) {
      return NextResponse.json(
        { error: 'Provide at least a product title or image to analyze.' },
        { status: 400 }
      );
    }

    const imageHints = [imageUrl, ...galleryUrls].filter(Boolean);
    const cacheKey = !imageDataUrl
      ? `${imageUrl.toLowerCase()}|${title.toLowerCase()}|${sku}|${categoryInput.toLowerCase()}|${packSizeInput.toLowerCase()}|${activeTone.name}|${Object.keys(lockedSpecKeys).filter((k) => lockedSpecKeys[k]).sort().join(',')}`
      : '';
    if (cacheKey) {
      const cached = getCachedVisionAnalysis(cacheKey);
      if (cached) {
        return NextResponse.json({ ...cached, cached: true });
      }
    }

    const parsedSignals = extractStructuredSignalsFromContext({
      rawTitle,
      title,
      sku,
      category: categoryInput,
      subcategory,
      packSize: packSizeInput,
      imageHints,
    });
    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    let visionError: string | undefined;
    let fallbackReason: string | undefined;
    let clicheRetried = false;

    const keepExistingReal = (key: string): string => {
      const val = String(existingSpecs[key] || '').trim();
      if (!val || isGenericSpecPlaceholder(val)) return '';
      if (key.toLowerCase() === 'brand' && isDefaultStoreBrand(val)) return '';
      return val;
    };

    const allowedSourceCorpus = [
      title,
      brandInput,
      categoryInput,
      subcategory,
      packSizeInput,
      parsedSignals.size,
      parsedSignals.packSize,
      parsedSignals.material,
      parsedSignals.color,
      parsedSignals.compatibility,
      ...Object.values(existingSpecs).map((v) => String(v || '')),
    ].join(' ');

    if (geminiApiKey) {
      try {
        const candidateImages = [imageDataUrl, imageUrl, ...galleryUrls].filter(Boolean).slice(0, 2);
        const loadedRaw = await Promise.race([
          Promise.all(candidateImages.map((src) => loadImageAsInlineData(src).catch(() => null))),
          new Promise<Array<LoadedInlineImage | null>>((resolve) => setTimeout(() => resolve([]), 2000)),
        ]);
        const loadedImages: LoadedInlineImage[] = loadedRaw.filter(
          (img): img is LoadedInlineImage => Boolean(img)
        );

        const ai = new GoogleGenAI({ apiKey: geminiApiKey });
        const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';

        const existingNonGenericSummary = Object.entries(existingSpecs)
          .filter(([k, v]) => {
            const val = String(v ?? '').trim();
            return val && !isGenericSpecPlaceholder(val) && !/^catalogue|source|availability|inventory|stock/i.test(k);
          })
          .map(([k, v]) => `- ${k}: ${v}`)
          .join('\n');

        // =====================================================================
        // STAGE 1: Strict Fact Extraction from images[0] + extra images + title
        // =====================================================================
        const stage1Prompt = [
          `STAGE 1 — STRICT FACT EXTRACTION for OfficeBazzar (India).`,
          `Inspect the provided product image(s) FIRST, then cross-check with the product title below.`,
          ``,
          `Product Title: ${rawTitle || title || '(unspecified)'}`,
          `Current Brand Input: ${brandInput || '(unspecified)'}`,
          `Current Category Input: ${categoryInput || '(unspecified)'}`,
          `Current Pack Input: ${packSizeInput || '(unspecified)'}`,
          parsedSignals.size || parsedSignals.packSize || parsedSignals.material || parsedSignals.color || parsedSignals.compatibility
            ? `Parsed Title/Filename Signals: ${JSON.stringify(parsedSignals)}`
            : '',
          existingNonGenericSummary ? `Existing Verified Specs:\n${existingNonGenericSummary}` : '',
          ``,
          `EXTRACTION RULES (STRICT):`,
          `- brand: exact visible brand label on packaging or title (e.g., "Hi-Clean", "Diversey Taski", "JK Copier"). Return "" if unreadable/absent — NEVER invent "OfficeBazzar" unless explicitly printed on the packaging.`,
          `- category: strictly ONE of: "Office Stationery", "Housekeeping & Hygiene", "Printers & Technology", "Packaging Supplies".`,
          `- modelVariant: exact specific variant/type or model (e.g., "0.7 mm Blue", "Concentrate R2", "A4 75 GSM", "Coco Broom with Long Handle") — avoid bare generic nouns like "Broom" or "Pen" when a clearer variant/type is visible or in the title. Return "" if absent.`,
          `- materialBuild: visible form/material/construction ONLY (e.g., "ABS Plastic Body", "Liquid Concentrate in HDPE Bottle", "80 GSM Wood-Free Paper"). Never put sheet/pack counts here. Return "" if unclear.`,
          `- size: exact visible physical dimension, volume, weight, GSM, handle length, paper format, or piece count (e.g., "500 ml", "15 L", "100 g", "75 GSM", "210 × 297 mm", "A4", "18 cm", "110 cm"). Return "" if NOT visible on image or title — NEVER output "Commercial", "Standard", "Medium", "Small", "Large", "Compact", "Regular", "Assorted", "Universal", or "Verify on pack / On request".`,
          `- packSize: exact visible pack/case/UOM count (e.g., "Pack of 10", "Box of 20", "1 x 5L", "1 Bottle (500 ml)", "Single Unit"). Return "" if NOT shown on image or title — NEVER output "1 Pack / Unit" or "Standard Pack".`,
          `- intendedUse: 1 short factual sentence describing workplace use grounded in the product.`,
          `- NEVER include SKU codes (OB-...), GST, HSN, certifications, percentages, or warranty claims unless explicitly printed on the image.`,
        ]
          .filter(Boolean)
          .join('\n');

        const stage1Response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: [
              {
                role: 'user',
                parts: [...loadedImages.map((img) => ({ inlineData: img })), { text: stage1Prompt }],
              },
            ],
            config: {
              temperature: 0.1,
              maxOutputTokens: 512,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  brand: { type: Type.STRING },
                  category: { type: Type.STRING },
                  modelVariant: { type: Type.STRING },
                  materialBuild: { type: Type.STRING },
                  size: { type: Type.STRING },
                  packSize: { type: Type.STRING },
                  intendedUse: { type: Type.STRING },
                },
                required: ['brand', 'category', 'modelVariant', 'materialBuild', 'size', 'packSize', 'intendedUse'],
              },
            },
          }),
          7500,
          'Gemini Stage 1 Vision timeout'
        );

        const stage1Raw = stage1Response.text?.trim();
        if (stage1Raw) {
          const parsedFacts = JSON.parse(stage1Raw);
          const resolvedBrand =
            sanitizeAiSpecValue(parsedFacts?.brand) ||
            keepExistingReal('Brand') ||
            '';
          const resolvedModel = deriveSpecificVariant(
            title,
            resolvedBrand,
            parsedSignals,
            String(parsedFacts?.modelVariant || '') || keepExistingReal('Model / Variant')
          );
          const extractedFacts: ExtractedProductFacts = {
            brand: resolvedBrand,
            category: normalizeCanonicalCategory(parsedFacts?.category, categoryInput),
            modelVariant: resolvedModel,
            materialBuild:
              sanitizeAiSpecValue(parsedFacts?.materialBuild) ||
              keepExistingReal('Material / Build') ||
              parsedSignals.material,
            size:
              sanitizeAiSpecValue(parsedFacts?.size) ||
              keepExistingReal('Size / Capacity') ||
              parsedSignals.size,
            packSize:
              sanitizeAiSpecValue(parsedFacts?.packSize) ||
              keepExistingReal('Pack Size / UOM') ||
              parsedSignals.packSize,
            color: parsedSignals.color,
            compatibility: parsedSignals.compatibility,
            isHousekeepingTool: parsedSignals.isHousekeepingTool,
            bristleOrSweepType: parsedSignals.bristleOrSweepType,
            handleLength: parsedSignals.handleLength,
            headWidth: parsedSignals.headWidth,
            useEnvironment: parsedSignals.useEnvironment,
            intendedUse:
              typeof parsedFacts?.intendedUse === 'string'
                ? parsedFacts.intendedUse.replace(/\bOB-[A-Z0-9-]+\b/gi, '').trim().slice(0, 180)
                : '',
          };

          // Respect lockedSpecKeys only when the locked value is real (never let unconfirmed OfficeBazzar or placeholders override real detected brands/specs)
          const cleanBrandInput =
            brandInput &&
            !isDefaultStoreBrand(brandInput) &&
            !isGenericSpecPlaceholder(brandInput)
              ? brandInput
              : '';
          const keepLockedOr = (lockKey: string, existingKey: string, nextVal: string): string => {
            const lockedVal = String(existingSpecs[existingKey] || '').trim();
            if (lockedSpecKeys[lockKey] && lockedVal && !isGenericSpecPlaceholder(lockedVal)) {
              if (lockKey === 'brand' && isDefaultStoreBrand(lockedVal) && nextVal && !isDefaultStoreBrand(nextVal)) {
                return nextVal;
              }
              return lockedVal;
            }
            return nextVal;
          };
          const resolvedVisionBrand =
            extractedFacts.brand && !isDefaultStoreBrand(extractedFacts.brand)
              ? extractedFacts.brand
              : cleanBrandInput || extractedFacts.brand || '';
          const specifications: StandardizedProductSpecs = {
            Brand: keepLockedOr('brand', 'Brand', resolvedVisionBrand),
            'Model / Variant': keepLockedOr('model / variant', 'Model / Variant', extractedFacts.modelVariant || ''),
            'Material / Build': keepLockedOr('material / build', 'Material / Build', extractedFacts.materialBuild || ''),
            'Size / Capacity': keepLockedOr('size / capacity', 'Size / Capacity', extractedFacts.size || ''),
            'Pack Size / UOM': keepLockedOr('pack size / uom', 'Pack Size / UOM', extractedFacts.packSize || ''),
          };

          const factCorpus = `${allowedSourceCorpus} ${JSON.stringify(extractedFacts)}`;

          // ===================================================================
          // STAGE 2: Fact-Locked "About this item" Tone Variation (with retry)
          // ===================================================================
          const runStage2Bullets = async (strictRetryNote?: string): Promise<{
            bullets: AboutThisItemBullet[];
            hadRejection: boolean;
          }> => {
            const stage2Prompt = [
              `STAGE 2 — FACT-LOCKED "ABOUT THIS ITEM" BULLETS`,
              `Product Title: ${rawTitle || title || '(unspecified)'}`,
              `Requested Tone: ${activeTone.name} — ${activeTone.directive}`,
              `Grounded Facts JSON (USE ONLY THESE FACTS):`,
              JSON.stringify(extractedFacts, null, 2),
              `Locked/Active Specs:`,
              JSON.stringify(specifications, null, 2),
              ``,
              `HARD RULES:`,
              `1. Output 3 to 5 concise Amazon-style bullets ({ highlight, text }) with complete sentences and NO mid-word truncation.`,
              `2. Ground each bullet in confirmed facts from the JSON above (use case, build/material, dimensions/size if present, packaging/ARC suitability). Omit any unconfirmed attributes cleanly.`,
              `3. Keep highlight short (2–3 words, e.g., "DAILY USE CASE", "BUILD & FINISH", "PACKAGING"). NEVER put raw field headers like "BRAND AND CATEGORY:", "MATERIAL AND BUILD:", "PACK SIZE:", or "INTENDED USE:" inside bullet text or highlight.`,
              `4. Keep the EXACT SAME factual entities (brand, size, packSize, material, category) — ONLY adjust phrasing brevity and structure for the "${activeTone.name}" tone.`,
              `5. HARD NEGATIVE RULE: NEVER invent certifications (ISO, FDA, BIS, eco-certified), percentages (99.9%, 100%), warranty/guarantee terms, SKU codes (OB-...), GST/HSN, placeholder strings ("Verify on pack / On request", "Check label / On request", "Standard Commercial"), or SaaS/AI clichés (elevate, revolutionize, seamless, game-changer, unmatched, cutting-edge, streamline your workflow, empower, ultimate solution).`,
              strictRetryNote ? `CORRECTION REQUIRED: ${strictRetryNote}` : '',
            ]
              .filter(Boolean)
              .join('\n');

            const res2 = await withTimeout(
              ai.models.generateContent({
                model,
                contents: [{ role: 'user', parts: [{ text: stage2Prompt }] }],
                config: {
                  temperature: 0.2,
                  maxOutputTokens: 640,
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      bullets: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            highlight: { type: Type.STRING },
                            text: { type: Type.STRING },
                          },
                          required: ['highlight', 'text'],
                        },
                      },
                    },
                    required: ['bullets'],
                  },
                },
              }),
              3000,
              'Gemini Stage 2 timeout'
            );

            const parsed2 = JSON.parse(res2.text?.trim() || '{}');
            const rawList = Array.isArray(parsed2?.bullets) ? parsed2.bullets : [];
            let hadRejection = false;
            const cleanBullets: AboutThisItemBullet[] = [];
            for (const item of rawList) {
              const { bullet, rejectedReason } = sanitizeFactLockedBullet(item, factCorpus);
              if (rejectedReason) hadRejection = true;
              if (bullet) cleanBullets.push(bullet);
            }
            return { bullets: cleanBullets.slice(0, 5), hadRejection };
          };

          let stage2: { bullets: AboutThisItemBullet[]; hadRejection: boolean } = {
            bullets: [],
            hadRejection: false,
          };
          try {
            stage2 = await runStage2Bullets();
          } catch {
            // Fast fallback to grounded deterministic 3-tone bullets if Stage 2 exceeds timeout
          }

          const finalBullets =
            stage2.bullets.length >= 3
              ? stage2.bullets
              : buildFactLockedDeterministicBullets(title, extractedFacts, activeTone.name);

          // Ensure capacity/volume or pack quantity present in bullets/facts is consistently synced into structured specs
          const bulletSyncCorpus = [
            extractedFacts.intendedUse,
            ...finalBullets.map((b) => `${b.highlight} ${b.text}`),
          ]
            .filter(Boolean)
            .join(' ');
          const syncedFromBullets = extractCapacityAndPackFromText(bulletSyncCorpus);
          const cleanPackFallback = resolveCleanPackFallback(`${rawTitle} ${title} ${subcategory} ${categoryInput}`);
          const representativeSizeFallback = pickRepresentativeB2bSize(
            `${rawTitle || title} ${sku} ${extractedFacts.modelVariant || ''}`,
            `${rawTitle} ${title} ${subcategory} ${categoryInput}`
          );
          if (!specifications['Size / Capacity'] || isGenericSpecPlaceholder(specifications['Size / Capacity'])) {
            specifications['Size / Capacity'] = keepLockedOr(
              'size / capacity',
              'Size / Capacity',
              syncedFromBullets.size || representativeSizeFallback
            );
            if (!extractedFacts.size || isGenericSpecPlaceholder(extractedFacts.size)) {
              extractedFacts.size = specifications['Size / Capacity'];
            }
          }
          if (!specifications['Pack Size / UOM']) {
            specifications['Pack Size / UOM'] = keepLockedOr(
              'pack size / uom',
              'Pack Size / UOM',
              syncedFromBullets.packSize || cleanPackFallback
            );
            if (!extractedFacts.packSize) extractedFacts.packSize = specifications['Pack Size / UOM'];
          }

          const needsManualFields = (
            ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
          ).filter((k) => !specifications[k]);

          devLog(
            `[ProductAdmin Analyze] engine=gemini_vision tone=${activeTone.name} images=${loadedImages.length} retried=${clicheRetried} extractedFacts=${JSON.stringify(extractedFacts)}`
          );

          const imageLoadNote =
            candidateImages.length > 0 && loadedImages.length === 0
              ? 'Image fetch timed out or failed; Vision ran text-only on title/context.'
              : undefined;

          const visionPayload = {
            engine: 'gemini_vision',
            visionUsed: loadedImages.length > 0,
            imagesAnalyzed: loadedImages.length,
            toneName: activeTone.name,
            clicheRetried,
            ...(imageLoadNote ? { fallbackReason: imageLoadNote, fallbackNotice: imageLoadNote } : {}),
            extractedFacts,
            specifications,
            bullets: finalBullets,
            needsManualFields,
          };
          if (cacheKey) {
            setCachedVisionAnalysis(cacheKey, visionPayload);
          }

          return NextResponse.json(visionPayload);
        }
      } catch (visionErr) {
        visionError = formatSafeVisionReason(visionErr);
        fallbackReason = visionError;
        devWarn('[ProductAdmin Analyze] Gemini Vision fallback notice:', visionErr instanceof Error ? visionErr.message : visionError);
      }
    }

    // Deterministic Stage 1 + Stage 2 fallback when GEMINI_API_KEY is absent or Vision fails
    const fallback = generateUnifiedProductCopyAndSpecs({
      name: rawTitle || title,
      brandName: brandInput,
      categoryName: categoryInput,
      subcategoryName: subcategory,
      packSize: packSizeInput,
      imageHints,
      specifications: existingSpecs,
      lockedSpecKeys,
      toneIndex,
      forceRegenerate: true,
    });

    const safeFallbackSize =
      parsedSignals.isHousekeepingTool && /\b(gsm|a3|a4|a5|foolscap|legal)\b/i.test(fallback.specifications['Size / Capacity'] || '')
        ? ''
        : fallback.specifications['Size / Capacity'];

    const cleanBrandFallback =
      brandInput &&
      !isDefaultStoreBrand(brandInput) &&
      !isGenericSpecPlaceholder(brandInput)
        ? brandInput
        : '';
    const keepLockedFallbackOr = (lockKey: string, existingKey: string, nextVal: string): string => {
      const lockedVal = String(existingSpecs[existingKey] || '').trim();
      if (lockedSpecKeys[lockKey] && lockedVal && !isGenericSpecPlaceholder(lockedVal)) {
        if (lockKey === 'brand' && isDefaultStoreBrand(lockedVal) && nextVal && !isDefaultStoreBrand(nextVal)) {
          return nextVal;
        }
        return lockedVal;
      }
      return nextVal;
    };
    const resolvedFallbackBrand = keepLockedFallbackOr(
      'brand',
      'Brand',
      fallback.specifications.Brand || cleanBrandFallback || ''
    );
    const resolvedFallbackModel = keepLockedFallbackOr(
      'model / variant',
      'Model / Variant',
      deriveSpecificVariant(
        title,
        resolvedFallbackBrand,
        parsedSignals,
        fallback.specifications['Model / Variant'] || ''
      )
    );
    const resolvedFallbackSpecs: StandardizedProductSpecs = {
      Brand: resolvedFallbackBrand,
      'Model / Variant': resolvedFallbackModel,
      'Material / Build': keepLockedFallbackOr(
        'material / build',
        'Material / Build',
        parsedSignals.material || fallback.specifications['Material / Build'] || ''
      ),
      'Size / Capacity': keepLockedFallbackOr(
        'size / capacity',
        'Size / Capacity',
        parsedSignals.size || safeFallbackSize || ''
      ),
      'Pack Size / UOM': keepLockedFallbackOr(
        'pack size / uom',
        'Pack Size / UOM',
        parsedSignals.packSize || fallback.specifications['Pack Size / UOM'] || ''
      ),
    };

    const fallbackFacts: ExtractedProductFacts = {
      brand: resolvedFallbackSpecs.Brand,
      category: normalizeCanonicalCategory(categoryInput, title),
      modelVariant: resolvedFallbackSpecs['Model / Variant'],
      materialBuild: resolvedFallbackSpecs['Material / Build'],
      size: resolvedFallbackSpecs['Size / Capacity'],
      packSize: resolvedFallbackSpecs['Pack Size / UOM'],
      color: parsedSignals.color,
      compatibility: parsedSignals.compatibility,
      isHousekeepingTool: parsedSignals.isHousekeepingTool,
      bristleOrSweepType: parsedSignals.bristleOrSweepType,
      handleLength: parsedSignals.handleLength,
      headWidth: parsedSignals.headWidth,
      useEnvironment: parsedSignals.useEnvironment,
      intendedUse: '',
    };

    const fallbackBullets = buildFactLockedDeterministicBullets(title, fallbackFacts, activeTone.name);

    const fallbackBulletCorpus = fallbackBullets.map((b) => `${b.highlight} ${b.text}`).join(' ');
    const syncedFallback = extractCapacityAndPackFromText(fallbackBulletCorpus);
    const cleanPackFallback = resolveCleanPackFallback(`${rawTitle} ${title} ${subcategory} ${categoryInput}`);
    const representativeSizeFallback = pickRepresentativeB2bSize(
      `${rawTitle || title} ${sku} ${resolvedFallbackModel || ''}`,
      `${rawTitle} ${title} ${subcategory} ${categoryInput}`
    );
    if (!resolvedFallbackSpecs['Size / Capacity'] || isGenericSpecPlaceholder(resolvedFallbackSpecs['Size / Capacity'])) {
      resolvedFallbackSpecs['Size / Capacity'] = keepLockedFallbackOr(
        'size / capacity',
        'Size / Capacity',
        syncedFallback.size || representativeSizeFallback
      );
      if (!fallbackFacts.size || isGenericSpecPlaceholder(fallbackFacts.size)) {
        fallbackFacts.size = resolvedFallbackSpecs['Size / Capacity'];
      }
    }
    if (!resolvedFallbackSpecs['Pack Size / UOM']) {
      resolvedFallbackSpecs['Pack Size / UOM'] = keepLockedFallbackOr(
        'pack size / uom',
        'Pack Size / UOM',
        syncedFallback.packSize || cleanPackFallback
      );
      if (!fallbackFacts.packSize) fallbackFacts.packSize = resolvedFallbackSpecs['Pack Size / UOM'];
    }

    const needsManualFields = (
      ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
    ).filter((k) => !resolvedFallbackSpecs[k]);

    devLog(
      `[ProductAdmin Analyze] engine=heuristic_fallback tone=${activeTone.name} extractedFacts=${JSON.stringify(fallbackFacts)}`
    );

    const resolvedFallbackReason = !geminiApiKey
      ? 'GEMINI_API_KEY not configured; used title/filename signals.'
      : fallbackReason || 'Gemini Vision unavailable; used title/filename signals.';

    const fallbackPayload = {
      engine: 'heuristic_fallback',
      visionUsed: false,
      imagesAnalyzed: 0,
      toneName: activeTone.name,
      clicheRetried: false,
      fallbackNotice: resolvedFallbackReason,
      fallbackReason: resolvedFallbackReason,
      visionError: visionError || (!geminiApiKey ? 'GEMINI_API_KEY not configured' : undefined),
      extractedFacts: fallbackFacts,
      specifications: resolvedFallbackSpecs,
      bullets: fallbackBullets,
      needsManualFields,
    };

    return NextResponse.json(fallbackPayload);
  } catch (error) {
    console.error('[ProductAdmin Analyze] Error:', error);
    return NextResponse.json({ error: 'Failed to analyze product.' }, { status: 500 });
  }
}
