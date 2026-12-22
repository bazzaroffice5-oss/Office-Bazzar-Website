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

interface ExtractedProductFacts {
  brand: string;
  category: CanonicalCategory | '';
  modelVariant: string;
  materialBuild: string;
  size: string;
  packSize: string;
  intendedUse: string;
}

const TONE_MODES = [
  {
    name: 'Corporate',
    directive:
      'Corporate B2B tone — crisp, formal procurement phrasing focused on workplace reliability and standardization. Keep sentences concise and strictly factual.',
  },
  {
    name: 'Technical/Spec',
    directive:
      'Technical/Spec tone — dense, specification-first phrasing highlighting exact dimensions, volume, material grade, and UOM. No fluff.',
  },
  {
    name: 'Direct Catalog',
    directive:
      'Direct Catalog tone — short, scannable catalog entries stating what the item is, its exact format/pack, and its workplace application in plain language.',
  },
] as const;

const BANNED_CLICHE_REGEX =
  /\b(elevate|revolutionize|seamless|seamlessly|game[\s-]?changer|unmatched|cutting[\s-]?edge|next[\s-]?generation|streamline your workflow|empower|synergy|unlock|delight|ultimate solution|world[\s-]?class|state[\s-]?of[\s-]?the[\s-]?art|redefine|transform your|hassle[\s-]?free|commercial standard|standard commercial|commercial grade|regular format|standard commercial size|commercial office-grade material|1 pack \/ unit|unit in business|gst|hsn)\b/i;

const UNGROUNDED_CLAIM_REGEX =
  /\b(iso\s*\d+|fda\s*approved|bis\s*certified|eco[\s-]?certified|warranty|guarantee[ds]?|money[\s-]?back|\d{1,3}(?:\.\d+)?%)\b/i;

interface LoadedInlineImage {
  mimeType: string;
  data: string;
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

  // 3. Remote HTTPS/HTTP image URL (Cloudinary or external)
  if (/^https?:\/\//i.test(normalized)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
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
  if (cleaned.length > 85) {
    cleaned = cleaned.slice(0, 85).replace(/\s+\S*$/, '').trim();
  }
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
  const highlight =
    typeof rec.highlight === 'string'
      ? rec.highlight.replace(/\bOB-[A-Z0-9-]+\b/gi, '').replace(/[:-]+$/g, '').trim().toUpperCase()
      : '';
  const text =
    typeof rec.text === 'string'
      ? rec.text.replace(/\bOB-[A-Z0-9-]+\b/gi, '').replace(/\s{2,}/g, ' ').trim()
      : '';
  if (!text || text.length < 10) return { bullet: null };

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

  return { bullet: { highlight: highlight || 'PRODUCT SPEC', text } };
}

function buildFactLockedDeterministicBullets(
  title: string,
  facts: ExtractedProductFacts,
  toneName: (typeof TONE_MODES)[number]['name']
): AboutThisItemBullet[] {
  const bullets: AboutThisItemBullet[] = [];
  const brandLabel = facts.brand || 'Office Bazzar';
  const categoryLabel = facts.category || 'Office Stationery';

  // 1. Brand & Category
  if (toneName === 'Technical/Spec') {
    bullets.push({
      highlight: 'BRAND & CATEGORY',
      text: `${brandLabel} ${title}${facts.modelVariant ? ` (${facts.modelVariant})` : ''} classified under ${categoryLabel}.`,
    });
  } else if (toneName === 'Direct Catalog') {
    bullets.push({
      highlight: 'BRAND & CATEGORY',
      text: `${title} by ${brandLabel} for ${categoryLabel} supply requirements.`,
    });
  } else {
    bullets.push({
      highlight: 'BRAND & CATEGORY',
      text: `Supplied as ${brandLabel} ${title} within the ${categoryLabel} procurement range.`,
    });
  }

  // 2. Size & Pack Size (only when grounded facts exist)
  if (facts.size || facts.packSize) {
    const sizePart = facts.size ? `Size / capacity: ${facts.size}` : '';
    const packPart = facts.packSize ? `Pack configuration: ${facts.packSize}` : '';
    const combined = [sizePart, packPart].filter(Boolean).join('; ');
    bullets.push({
      highlight: 'SIZE & PACK SIZE',
      text:
        toneName === 'Direct Catalog'
          ? `${[facts.size, facts.packSize].filter(Boolean).join(' • ')} for straightforward stock counting and issue.`
          : `${combined} for standardized inventory tracking and replenishment.`,
    });
  }

  // 3. Visible Form / Material
  if (facts.materialBuild) {
    bullets.push({
      highlight: 'MATERIAL & BUILD',
      text:
        toneName === 'Technical/Spec'
          ? `Constructed with ${facts.materialBuild} suited to routine institutional handling.`
          : toneName === 'Direct Catalog'
          ? `Built with ${facts.materialBuild} for everyday office durability.`
          : `Features ${facts.materialBuild} built for consistent daily workplace use.`,
    });
  }

  // 4. Intended Workplace Use
  const useText =
    facts.intendedUse ||
    `Designed for daily ${categoryLabel.toLowerCase()} operations across offices, institutions, and commercial facilities.`;
  bullets.push({
    highlight: 'WORKPLACE USE',
    text: useText.endsWith('.') ? useText : `${useText}.`,
  });

  // 5. Model / Variant if not already covered and we have fewer than 4 bullets
  if (bullets.length < 4 && facts.modelVariant) {
    bullets.push({
      highlight: 'MODEL & VARIANT',
      text: `${facts.modelVariant} variant formatted for repeatable departmental reordering.`,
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
    const title = cleanProductName(String(body?.title || '')) || String(body?.title || '').trim();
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
    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    let visionError: string | undefined;
    let clicheRetried = false;

    const keepExistingReal = (key: string): string => {
      const val = String(existingSpecs[key] || '').trim();
      return val && !isGenericSpecPlaceholder(val) ? val : '';
    };

    const allowedSourceCorpus = [
      title,
      brandInput,
      categoryInput,
      subcategory,
      packSizeInput,
      ...Object.values(existingSpecs).map((v) => String(v || '')),
    ].join(' ');

    if (geminiApiKey) {
      try {
        const candidateImages = [imageDataUrl, imageUrl, ...galleryUrls].filter(Boolean).slice(0, 3);
        const loadedImages: LoadedInlineImage[] = [];
        for (const src of candidateImages) {
          const loaded = await loadImageAsInlineData(src);
          if (loaded) loadedImages.push(loaded);
          if (loadedImages.length >= 3) break;
        }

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
          `Product Title: ${title || '(unspecified)'}`,
          `Current Brand Input: ${brandInput || '(unspecified)'}`,
          `Current Category Input: ${categoryInput || '(unspecified)'}`,
          `Current Pack Input: ${packSizeInput || '(unspecified)'}`,
          existingNonGenericSummary ? `Existing Verified Specs:\n${existingNonGenericSummary}` : '',
          ``,
          `EXTRACTION RULES (STRICT):`,
          `- brand: exact visible brand label on packaging or title (e.g., "Hi-Clean", "Diversey Taski", "Office Bazzar", "JK Copier"). Return "" if unreadable/absent.`,
          `- category: strictly ONE of: "Office Stationery", "Housekeeping & Hygiene", "Printers & Technology", "Packaging Supplies".`,
          `- modelVariant: exact visible model/variant (e.g., "0.7 mm Blue", "Concentrate R2", "A4 75 GSM") or "".`,
          `- materialBuild: visible form/material/construction ONLY (e.g., "ABS Plastic Body", "Liquid Concentrate in HDPE Bottle", "80 GSM Wood-Free Paper"). Never put sheet/pack counts here. Return "" if unclear.`,
          `- size: exact visible dimension, volume, weight, GSM, or sheet/cup count (e.g., "500 ml", "5 L", "100 g", "75 GSM", "210 × 297 mm", "A4"). Return "" if NOT visible on image or title — NEVER output "Commercial Standard" or generic filler.`,
          `- packSize: exact visible pack/case/UOM count (e.g., "Pack of 10", "Box of 20", "1 x 5L", "1 Bottle (500 ml)", "Single Unit"). Return "" if NOT shown on image or title — NEVER output "1 Pack / Unit" or "Standard Pack".`,
          `- intendedUse: 1 short factual sentence describing workplace use grounded in the product.`,
          `- NEVER include SKU codes (OB-...), GST, HSN, certifications, percentages, or warranty claims unless explicitly printed on the image.`,
        ]
          .filter(Boolean)
          .join('\n');

        const stage1Response = await ai.models.generateContent({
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
        });

        const stage1Raw = stage1Response.text?.trim();
        if (stage1Raw) {
          const parsedFacts = JSON.parse(stage1Raw);
          const extractedFacts: ExtractedProductFacts = {
            brand: sanitizeAiSpecValue(parsedFacts?.brand) || keepExistingReal('Brand') || '',
            category: normalizeCanonicalCategory(parsedFacts?.category, categoryInput),
            modelVariant: sanitizeAiSpecValue(parsedFacts?.modelVariant) || keepExistingReal('Model / Variant'),
            materialBuild: sanitizeAiSpecValue(parsedFacts?.materialBuild) || keepExistingReal('Material / Build'),
            size: sanitizeAiSpecValue(parsedFacts?.size) || keepExistingReal('Size / Capacity'),
            packSize: sanitizeAiSpecValue(parsedFacts?.packSize) || keepExistingReal('Pack Size / UOM'),
            intendedUse:
              typeof parsedFacts?.intendedUse === 'string'
                ? parsedFacts.intendedUse.replace(/\bOB-[A-Z0-9-]+\b/gi, '').trim().slice(0, 180)
                : '',
          };

          // Respect lockedSpecKeys strictly during Stage 2 mapping
          const specifications: StandardizedProductSpecs = {
            Brand: lockedSpecKeys['brand']
              ? String(existingSpecs['Brand'] || existingSpecs['brand'] || brandInput || '').trim()
              : extractedFacts.brand || brandInput || '',
            'Model / Variant': lockedSpecKeys['model / variant']
              ? String(existingSpecs['Model / Variant'] || '').trim()
              : extractedFacts.modelVariant,
            'Material / Build': lockedSpecKeys['material / build']
              ? String(existingSpecs['Material / Build'] || '').trim()
              : extractedFacts.materialBuild,
            'Size / Capacity': lockedSpecKeys['size / capacity']
              ? String(existingSpecs['Size / Capacity'] || '').trim()
              : extractedFacts.size,
            'Pack Size / UOM': lockedSpecKeys['pack size / uom']
              ? String(existingSpecs['Pack Size / UOM'] || '').trim()
              : extractedFacts.packSize,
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
              `Product Title: ${title || '(unspecified)'}`,
              `Requested Tone: ${activeTone.name} — ${activeTone.directive}`,
              `Grounded Facts JSON (USE ONLY THESE FACTS):`,
              JSON.stringify(extractedFacts, null, 2),
              `Locked/Active Specs:`,
              JSON.stringify(specifications, null, 2),
              ``,
              `HARD RULES:`,
              `1. Output 3 to 5 concise Amazon-style bullets ({ highlight, text }).`,
              `2. Each bullet MUST map to a concrete fact from the JSON above: Brand & Category, Size & Pack Size (omit if both empty), Visible Form/Material, Intended Workplace Use.`,
              `3. Keep the EXACT SAME factual entities (brand, size, packSize, material, category) — ONLY adjust phrasing brevity and structure for the "${activeTone.name}" tone.`,
              `4. HARD NEGATIVE RULE: NEVER invent certifications (ISO, FDA, BIS, eco-certified), percentages (99.9%, 100%), warranty/guarantee terms, SKU codes (OB-...), GST/HSN, or SaaS/AI clichés (elevate, revolutionize, seamless, game-changer, unmatched, cutting-edge, streamline your workflow, empower, ultimate solution, Commercial Standard).`,
              strictRetryNote ? `CORRECTION REQUIRED: ${strictRetryNote}` : '',
            ]
              .filter(Boolean)
              .join('\n');

            const res2 = await ai.models.generateContent({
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
            });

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

          let stage2 = await runStage2Bullets();
          if (stage2.hadRejection || stage2.bullets.length < 3) {
            clicheRetried = true;
            stage2 = await runStage2Bullets(
              'Previous output contained banned marketing clichés or ungrounded claims. Use ONLY the literal facts in Grounded Facts JSON with plain B2B catalog phrasing.'
            );
          }

          const finalBullets =
            stage2.bullets.length >= 3
              ? stage2.bullets
              : buildFactLockedDeterministicBullets(title, extractedFacts, activeTone.name);

          const needsManualFields = (
            ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
          ).filter((k) => !specifications[k]);

          devLog(
            `[ProductAdmin Analyze] engine=gemini_vision tone=${activeTone.name} images=${loadedImages.length} retried=${clicheRetried} extractedFacts=${JSON.stringify(extractedFacts)}`
          );

          return NextResponse.json({
            engine: 'gemini_vision',
            visionUsed: loadedImages.length > 0,
            imagesAnalyzed: loadedImages.length,
            toneName: activeTone.name,
            clicheRetried,
            extractedFacts,
            specifications,
            bullets: finalBullets,
            needsManualFields,
          });
        }
      } catch (visionErr) {
        visionError = visionErr instanceof Error ? visionErr.message : 'Gemini Vision request failed';
        devWarn('[ProductAdmin Analyze] Gemini Vision fallback notice:', visionError);
      }
    }

    // Deterministic Stage 1 + Stage 2 fallback when GEMINI_API_KEY is absent or Vision fails
    const fallback = generateUnifiedProductCopyAndSpecs({
      name: title,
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

    const fallbackFacts: ExtractedProductFacts = {
      brand: fallback.specifications.Brand || '',
      category: normalizeCanonicalCategory(categoryInput, title),
      modelVariant: fallback.specifications['Model / Variant'] || '',
      materialBuild: fallback.specifications['Material / Build'] || '',
      size: fallback.specifications['Size / Capacity'] || '',
      packSize: fallback.specifications['Pack Size / UOM'] || '',
      intendedUse: '',
    };

    const fallbackBullets = buildFactLockedDeterministicBullets(title, fallbackFacts, activeTone.name);

    const needsManualFields = (
      ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
    ).filter((k) => !fallback.specifications[k]);

    devLog(
      `[ProductAdmin Analyze] engine=heuristic_fallback tone=${activeTone.name} extractedFacts=${JSON.stringify(fallbackFacts)}`
    );

    return NextResponse.json({
      engine: 'heuristic_fallback',
      visionUsed: false,
      imagesAnalyzed: 0,
      toneName: activeTone.name,
      clicheRetried: false,
      apiKeyMissing: !geminiApiKey,
      visionError,
      extractedFacts: fallbackFacts,
      specifications: fallback.specifications,
      bullets: fallbackBullets,
      needsManualFields,
    });
  } catch (error) {
    console.error('[ProductAdmin Analyze] Error:', error);
    return NextResponse.json({ error: 'Failed to analyze product.' }, { status: 500 });
  }
}
