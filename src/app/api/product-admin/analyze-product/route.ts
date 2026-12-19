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
  const cleaned = val
    .replace(/\bOB-[A-Z0-9-]+\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) return '';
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
  if (/unit\s+in\s+business|\bgst\b|\bhsn\b|standard commercial size|commercial office-grade material/i.test(`${highlight} ${text}`)) {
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
        const candidateImages = [imageDataUrl, imageUrl, ...galleryUrls].filter(Boolean).slice(0, 2);
        const loadedImages: LoadedInlineImage[] = [];
        for (const src of candidateImages) {
          const loaded = await loadImageAsInlineData(src);
          if (loaded) loadedImages.push(loaded);
          if (loadedImages.length >= 2) break;
        }

        const ai = new GoogleGenAI({ apiKey: geminiApiKey });
        const model = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
        const toneDirective = TONE_DIRECTIVES[toneIndex % TONE_DIRECTIVES.length];

        const lockedSummary = Object.entries(existingSpecs)
          .filter(([k, v]) => lockedSpecKeys[k.toLowerCase()] && String(v).trim())
          .map(([k, v]) => `- ${k}: ${v}`)
          .join('\n');

        const promptText = [
          `You are a senior B2B corporate catalog specialist for OfficeBazzar (India).`,
          `Inspect the provided product image(s) carefully together with the product metadata below.`,
          ``,
          `Product Title: ${title || '(unspecified)'}`,
          `Brand Input: ${brand || '(unspecified)'}`,
          `Category: ${category || '(unspecified)'}${subcategory ? ` / ${subcategory}` : ''}`,
          `Pack / UOM Input: ${packSize || '(unspecified)'}`,
          lockedSummary ? `Locked Manual Specifications (MUST preserve & align with):\n${lockedSummary}` : '',
          `Requested Tone: ${toneDirective}`,
          ``,
          `STRICT RULES:`,
          `1. Carefully read ALL visible packaging text, quantity badges (e.g., "10 N", "20 pcs", "50 Sheets", "100 Pulls", "Pack of 10", "500 ml", "5 L", "A4", "10.5 × 7 cm"), GSM ratings, material finishes, and dimensions shown on the product or box image(s).`,
          `2. Return concise, authoritative B2B specifications for the 5 exact keys: Brand, Model / Variant, Material / Build, Size / Capacity, Pack Size / UOM.`,
          `3. Keep Material / Build strictly about material grade & construction (never put sheet/page counts or pack counts in Material / Build).`,
          `4. For Size / Capacity: extract exact visible dimensions, paper format (A4/A5/Long), volume (500 ml / 5 L), weight, GSM, or page/sheet count (e.g., "10.5 × 7 cm", "500 ml", "A4, 80 GSM", "160 Pages").`,
          `5. For Pack Size / UOM: extract the actual selling pack/quantity from the packaging or title (e.g., "Pack of 10", "Box of 20", "1 Roll", "1 Set", "1 Bottle", "1 Ream (500 Sheets)", "1 Unit (Piece)"). NEVER output "1 Pack / Unit" or "Standard Pack".`,
          `6. NEVER output generic filler such as "Standard Commercial Size", "Commercial Office-Grade Material", "Commercial Format", "1 Pack / Unit", "Standard Pack", "General", or "N/A".`,
          `7. NEVER output internal SKU codes like "OB-...", GST percentages, HSN codes, or "Unit in Business".`,
          `8. If an attribute (Size / Capacity, Pack Size / UOM, or Material / Build) cannot be reliably determined from the image or title, return an empty string "" rather than guessing fake numbers or generic filler.`,
          `9. Return 4 to 6 scannable Amazon-style "About this item" bullets ({ highlight, text }). Each highlight must be a crisp 2-3 word uppercase label (e.g., MATERIAL & BUILD, SIZE & CAPACITY, PACK & SUPPLY, ORGANIZED WORKFLOW, WORKPLACE READY). Every bullet MUST match the exact Material / Build, Size / Capacity, and Pack Size / UOM values returned in specifications with zero contradiction.`,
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
            temperature: 0.35,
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
          const specifications: StandardizedProductSpecs = {
            Brand: lockedSpecKeys['brand']
              ? String(existingSpecs['Brand'] || existingSpecs['brand'] || brand || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw.Brand) || brand || '',
            'Model / Variant': lockedSpecKeys['model / variant']
              ? String(existingSpecs['Model / Variant'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Model / Variant']),
            'Material / Build': lockedSpecKeys['material / build']
              ? String(existingSpecs['Material / Build'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Material / Build']),
            'Size / Capacity': lockedSpecKeys['size / capacity']
              ? String(existingSpecs['Size / Capacity'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Size / Capacity']),
            'Pack Size / UOM': lockedSpecKeys['pack size / uom']
              ? String(existingSpecs['Pack Size / UOM'] || '').trim()
              : sanitizeAiSpecValue(aiSpecsRaw['Pack Size / UOM']),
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
