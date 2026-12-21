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

const TONE_DIRECTIVES = [
  'Practical Workplace Utility — concise, clear, focused on everyday corporate office reliability.',
  'Heavy-Duty Commercial Build — authoritative, focused on material durability, build quality, and longevity.',
  'Bulk Procurement & Efficiency — crisp B2B procurement tone focused on standardization, easy stock control, and replenishment.',
  'Facility & Ergonomic Operations — focused on smooth handling, clean presentation, and institutional readiness.',
];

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
  // Guard against model repetition loops on busy packaging labels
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

function sanitizeAiBullet(raw: unknown): AboutThisItemBullet | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as { highlight?: unknown; text?: unknown };
  const highlight = typeof rec.highlight === 'string'
    ? rec.highlight.replace(/\bOB-[A-Z0-9-]+\b/gi, '').replace(/[:-]+$/g, '').trim().toUpperCase()
    : '';
  const text = typeof rec.text === 'string'
    ? rec.text.replace(/\bOB-[A-Z0-9-]+\b/gi, '').replace(/\s{2,}/g, ' ').trim()
    : '';
  if (!text || text.length < 10) return null;
  if (
    /unit\s+in\s+business|\bgst\b|\bhsn\b|standard commercial size|commercial standard|standard commercial|commercial grade|regular format|commercial office-grade material/i.test(
      `${highlight} ${text}`
    )
  ) {
    return null;
  }
  return { highlight: highlight || 'PRODUCT HIGHLIGHT', text };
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
    const brand = String(body?.brand || '').trim();
    const category = String(body?.category || '').trim();
    const subcategory = String(body?.subcategory || '').trim();
    const packSize = String(body?.packSize || '').trim();
    const imageUrl = typeof body?.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const imageDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const galleryUrls: string[] = Array.isArray(body?.galleryUrls)
      ? body.galleryUrls.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
      : [];
    const existingSpecs: Record<string, string> =
      body?.existingSpecs && typeof body.existingSpecs === 'object' ? body.existingSpecs : {};
    const lockedSpecKeys: Record<string, boolean> =
      body?.lockedSpecKeys && typeof body.lockedSpecKeys === 'object' ? body.lockedSpecKeys : {};
    const toneIndex = Number.isFinite(Number(body?.toneIndex)) ? Math.abs(Math.floor(Number(body.toneIndex))) : 0;

    if (!title && !imageUrl && !imageDataUrl) {
      return NextResponse.json(
        { error: 'Provide at least a product title or image to analyze.' },
        { status: 400 }
      );
    }

    const imageHints = [imageUrl, ...galleryUrls].filter(Boolean);
    const geminiApiKey = process.env.GEMINI_API_KEY?.trim();
    let visionError: string | undefined;

    // Try real Gemini Vision analysis when GEMINI_API_KEY is configured (Next.js loads .env and .env.local into process.env)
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
        const toneDirective = TONE_DIRECTIVES[toneIndex % TONE_DIRECTIVES.length];

        const lockedSummary = Object.entries(existingSpecs)
          .filter(([k, v]) => lockedSpecKeys[k.toLowerCase()] && String(v).trim())
          .map(([k, v]) => `- ${k}: ${v}`)
          .join('\n');

        const existingNonGenericSummary = Object.entries(existingSpecs)
          .filter(([k, v]) => {
            const val = String(v ?? '').trim();
            return val && !isGenericSpecPlaceholder(val) && !/^catalogue|source|availability|inventory|stock/i.test(k);
          })
          .map(([k, v]) => `- ${k}: ${v}`)
          .join('\n');

        const promptText = [
          `You are a senior B2B corporate catalog specialist for OfficeBazzar (India).`,
          `IMAGE-FIRST EXTRACTION: Inspect the provided product image(s) FIRST as your primary source of truth, then cross-check with the product name/metadata below.`,
          ``,
          `Product Title: ${title || '(unspecified)'}`,
          `Internal Reference (DO NOT include in output): ${sku || '(none)'}`,
          `Brand Input: ${brand || '(unspecified)'}`,
          `Category: ${category || '(unspecified)'}${subcategory ? ` / ${subcategory}` : ''}`,
          `Pack / UOM Input: ${packSize || '(unspecified)'}`,
          existingNonGenericSummary ? `Existing Verified Specs (preserve real values unless image clearly shows more specific printed text):\n${existingNonGenericSummary}` : '',
          lockedSummary ? `Locked Manual Specifications (MUST preserve & align with):\n${lockedSummary}` : '',
          `Requested Tone: ${toneDirective}`,
          ``,
          `STRICT RULES:`,
          `1. READ THE IMAGE FIRST: Carefully read ALL visible packaging text, printed labels, bottle/tub volumes ("225 ml", "500 ml", "1 L", "5 L", "500 g", "1 kg"), GSM/ply ratings, dimensions ("inches", "cm", "mm", "A4/A5"), cup/sheet/pull counts, and quantity badges ("10 N", "20 pcs", "50 Sheets", "Pack of 10") directly from THIS product image.`,
          `2. Return concise, authoritative B2B specifications for the 5 exact keys: Brand, Model / Variant, Material / Build, Size / Capacity, Pack Size / UOM.`,
          `3. Keep Material / Build strictly about material grade & construction observed in the image and title (never put sheet/page counts or pack counts in Material / Build).`,
          `4. For Size / Capacity: return ONLY a real, measurable volume, weight, paper format, cup/sheet count, or dimension visibly printed on the image or stated in the title/existing verified specs (e.g., "500 ml", "1 L", "10.5 × 7 cm", "A4, 80 GSM", "160 Pages"). If the image and title do NOT show a measurable size/capacity, you MUST return "" (empty string) — NEVER invent or fall back to "Commercial Standard" or any generic size.`,
          `5. For Pack Size / UOM: return the actual selling pack/quantity from the packaging or title (e.g., "1 Bottle (500 ml)", "1 Can (5 L)", "Pack of 10", "Box of 20", "1 Roll", "1 Set", "1 Unit (Piece)"). NEVER output "1 Pack / Unit" or "Standard Pack".`,
          `6. BANNED PLACEHOLDERS — NEVER output: "Commercial Standard", "Standard Commercial", "Commercial Grade", "Standard Size", "Regular Format", "Standard Format", "Standard Commercial Size", "Commercial Office-Grade Material", "Commercial Format", "Workplace Format", "Office Format", "1 Pack / Unit", "Standard Pack", "General", or "N/A".`,
          `7. NEVER output internal SKU codes like "OB-...", GST percentages, HSN codes, promotional taglines, or "Unit in Business".`,
          `8. If a field cannot be verified from the image, title, or existing verified specs, return "" so Admin flags it for manual entry while still accurately filling observable non-size fields (Material / Build, Pack Size / UOM, Brand, Model / Variant).`,
          `9. Return 4 to 6 scannable Amazon-style "About this item" bullets ({ highlight, text }). Each highlight must be a crisp 2-3 word uppercase label grounded in the image and product name (including Usage / Application), matching the exact returned specifications with zero banned placeholders.`,
        ]
          .filter(Boolean)
          .join('\n');

        const parts: Array<{ text: string } | { inlineData: LoadedInlineImage }> = [
          ...loadedImages.map((img) => ({ inlineData: img })),
          { text: promptText },
        ];

        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            temperature: 0.25,
            maxOutputTokens: 1024,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                specifications: {
                  type: Type.OBJECT,
                  properties: {
                    Brand: { type: Type.STRING },
                    'Model / Variant': { type: Type.STRING },
                    'Material / Build': { type: Type.STRING },
                    'Size / Capacity': { type: Type.STRING },
                    'Pack Size / UOM': { type: Type.STRING },
                  },
                },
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
              required: ['specifications', 'bullets'],
            },
          },
        });

        const rawText = response.text?.trim();
        if (rawText) {
          const parsed = JSON.parse(rawText);
          const aiSpecsRaw = parsed?.specifications || {};
          const keepExistingReal = (key: string): string => {
            const val = String(existingSpecs[key] || '').trim();
            return val && !isGenericSpecPlaceholder(val) ? val : '';
          };
          const specifications: StandardizedProductSpecs = {
            Brand: lockedSpecKeys['brand']
              ? String(existingSpecs['Brand'] || existingSpecs['brand'] || brand || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw.Brand) || keepExistingReal('Brand') || brand || '',
            'Model / Variant': lockedSpecKeys['model / variant']
              ? String(existingSpecs['Model / Variant'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Model / Variant']) || keepExistingReal('Model / Variant'),
            'Material / Build': lockedSpecKeys['material / build']
              ? String(existingSpecs['Material / Build'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Material / Build']) || keepExistingReal('Material / Build'),
            'Size / Capacity': lockedSpecKeys['size / capacity']
              ? String(existingSpecs['Size / Capacity'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Size / Capacity']) || keepExistingReal('Size / Capacity'),
            'Pack Size / UOM': lockedSpecKeys['pack size / uom']
              ? String(existingSpecs['Pack Size / UOM'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Pack Size / UOM']) || keepExistingReal('Pack Size / UOM'),
          };

          const bullets: AboutThisItemBullet[] = Array.isArray(parsed?.bullets)
            ? parsed.bullets
                .map((b: unknown) => sanitizeAiBullet(b))
                .filter((b: AboutThisItemBullet | null): b is AboutThisItemBullet => Boolean(b))
                .slice(0, 6)
            : [];

          const needsManualFields = (
            ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
          ).filter((k) => !specifications[k]);

          if (bullets.length >= 2) {
            return NextResponse.json({
              engine: 'gemini_vision',
              visionUsed: loadedImages.length > 0,
              imagesAnalyzed: loadedImages.length,
              specifications,
              bullets,
              needsManualFields,
            });
          }
        }
      } catch (visionErr) {
        visionError = visionErr instanceof Error ? visionErr.message : 'Gemini Vision request failed';
        console.warn('[ProductAdmin Analyze] Gemini Vision fallback notice:', visionError);
      }
    }

    // Deterministic fallback when GEMINI_API_KEY is absent or vision call fails:
    // Never emits "Standard Commercial Size", "Commercial Office-Grade Material", or "1 Pack / Unit" — returns "" for uncertain fields.
    const fallback = generateUnifiedProductCopyAndSpecs({
      name: title,
      brandName: brand,
      categoryName: category,
      subcategoryName: subcategory,
      packSize,
      imageHints,
      specifications: existingSpecs,
      lockedSpecKeys,
      toneIndex,
      forceRegenerate: true,
    });

    const needsManualFields = (
      ['Brand', 'Model / Variant', 'Material / Build', 'Size / Capacity', 'Pack Size / UOM'] as const
    ).filter((k) => !fallback.specifications[k]);

    return NextResponse.json({
      engine: 'heuristic_fallback',
      visionUsed: false,
      imagesAnalyzed: 0,
      apiKeyMissing: !geminiApiKey,
      visionError,
      specifications: fallback.specifications,
      bullets: fallback.bullets,
      needsManualFields,
    });
  } catch (error) {
    console.error('[ProductAdmin Analyze] Error:', error);
    return NextResponse.json({ error: 'Failed to analyze product.' }, { status: 500 });
  }
}
