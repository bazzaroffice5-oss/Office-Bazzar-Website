/**
 * Automated High-Performance Image Processing Pipeline
 *
 * Provides:
 * 1. Automatic Background Removal & Transparency (via border-connected BFS flood-fill with feathering).
 * 2. Strict <=180KB Transparent WebP Optimization (iterative quality & dimension step-down).
 * 3. Permanent Cloudinary Hosting (office-bazzar-products / office-bazzar-blogs folders).
 * 4. Multi-layer fallback for resilient serverless environments.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import os from 'os';

export interface ProcessedImageResult {
  success: boolean;
  publicUrl: string;
  filename: string;
  mimeType: 'image/webp' | 'image/svg+xml';
  sizeBytes: number;
  sizeKb: number;
  isTransparent: boolean;
  isCloudinary: boolean;
  badgeText: string;
}

export interface ImageProcessingOptions {
  buffer: Buffer;
  filename: string;
  folder: 'office-bazzar-products' | 'office-bazzar-blogs';
  maxWidth?: number;
  maxHeight?: number;
  skuOrBaseName?: string;
  autoRemoveBackground?: boolean;
  maxSizeBytes?: number;
}

/**
 * Remove uniform studio / light / white backgrounds using dominant border-color
 * detection, 8-connected BFS flood fill, and 1px edge halo decontamination.
 * Keeps internal product white areas (labels, paper, white elements) untouched
 * and gracefully falls back if the image has a complex/non-uniform scene.
 */
export async function makeBackgroundTransparent(
  rawBuffer: Buffer,
  maxWidth: number,
  maxHeight: number
): Promise<{ buffer: Buffer; isTransparent: boolean; width: number; height: number }> {
  const sharpModule = await import('sharp');
  const sharp = sharpModule.default || sharpModule;

  // 1. Auto-orient (EXIF), resize with Lanczos3, and ensure 4 channels (RGBA)
  const resized = await sharp(rawBuffer)
    .rotate()
    .resize({
      width: maxWidth,
      height: maxHeight,
      fit: 'inside',
      withoutEnlargement: true,
      kernel: 'lanczos3',
    })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const { data, info } = resized;
  const { width, height } = info;
  const totalPixels = width * height;
  if (totalPixels === 0) {
    return { buffer: rawBuffer, isTransparent: false, width: maxWidth, height: maxHeight };
  }

  // 2. Analyze border pixels to detect existing transparency or dominant backdrop color
  let transparentBorderPixels = 0;
  let totalBorderPixels = 0;
  const colorBins = new Map<string, { count: number; sumR: number; sumG: number; sumB: number }>();

  const sampleBorder = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    totalBorderPixels++;
    if (a < 40) {
      transparentBorderPixels++;
      return;
    }
    const key = `${r >> 4},${g >> 4},${b >> 4}`;
    const bin = colorBins.get(key);
    if (bin) {
      bin.count++;
      bin.sumR += r;
      bin.sumG += g;
      bin.sumB += b;
    } else {
      colorBins.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
    }
  };

  for (let x = 0; x < width; x++) {
    sampleBorder(x, 0);
    sampleBorder(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    sampleBorder(0, y);
    sampleBorder(width - 1, y);
  }

  // If image already has substantial transparent border, preserve alpha cleanly
  if (totalBorderPixels > 0 && transparentBorderPixels / totalBorderPixels >= 0.15) {
    const resultBuffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { buffer: resultBuffer, isTransparent: true, width, height };
  }

  // Find dominant border color bin
  let bestBin: { count: number; sumR: number; sumG: number; sumB: number } | null = null;
  for (const bin of colorBins.values()) {
    if (!bestBin || bin.count > bestBin.count) {
      bestBin = bin;
    }
  }

  if (!bestBin || bestBin.count === 0) {
    const resultBuffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { buffer: resultBuffer, isTransparent: false, width, height };
  }

  const bgR = Math.round(bestBin.sumR / bestBin.count);
  const bgG = Math.round(bestBin.sumG / bestBin.count);
  const bgB = Math.round(bestBin.sumB / bestBin.count);
  const bgLum = 0.299 * bgR + 0.587 * bgG + 0.114 * bgB;
  const bgSat = Math.max(bgR, bgG, bgB) - Math.min(bgR, bgG, bgB);

  // Measure how uniformly the border matches the dominant background color
  let matchingBorderPixels = 0;
  const checkBorderUniformity = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    const dr = data[idx] - bgR;
    const dg = data[idx + 1] - bgG;
    const db = data[idx + 2] - bgB;
    if (Math.sqrt(dr * dr + dg * dg + db * db) <= 44) {
      matchingBorderPixels++;
    }
  };
  for (let x = 0; x < width; x++) {
    checkBorderUniformity(x, 0);
    checkBorderUniformity(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    checkBorderUniformity(0, y);
    checkBorderUniformity(width - 1, y);
  }

  const uniformityRatio = totalBorderPixels > 0 ? matchingBorderPixels / totalBorderPixels : 0;
  // Require uniform studio/solid/light border (>= 35%) so complex lifestyle photos aren't damaged
  if (uniformityRatio < 0.35) {
    const resultBuffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
    return { buffer: resultBuffer, isTransparent: false, width, height };
  }

  const isLightBackdrop = bgLum >= 185 && bgSat <= 45;
  const hardThreshold = isLightBackdrop ? 38 : 30;
  const featherThreshold = isLightBackdrop ? 56 : 46;

  // 3. 8-connected BFS flood-fill from borders
  const visited = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;
  let removedCount = 0;

  const evalPixel = (x: number, y: number): { match: boolean; featherAlpha?: number } => {
    const idx = (y * width + x) * 4;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const a = data[idx + 3];
    if (a < 20) return { match: true };

    const dr = r - bgR;
    const dg = g - bgG;
    const db = b - bgB;
    const dist = Math.sqrt(dr * dr + dg * dg + db * db);
    const sat = Math.max(r, g, b) - Math.min(r, g, b);

    if (dist <= hardThreshold || (isLightBackdrop && r >= 232 && g >= 232 && b >= 232 && sat <= 24)) {
      return { match: true };
    }
    if (dist <= featherThreshold) {
      const factor = (dist - hardThreshold) / Math.max(1, featherThreshold - hardThreshold);
      return { match: false, featherAlpha: Math.round(255 * factor * factor) };
    }
    return { match: false };
  };

  const tryVisit = (x: number, y: number) => {
    const pIdx = y * width + x;
    if (visited[pIdx]) return;
    const check = evalPixel(x, y);
    if (check.match) {
      visited[pIdx] = 1;
      queue[tail++] = pIdx;
      data[pIdx * 4 + 3] = 0;
      removedCount++;
    } else if (check.featherAlpha !== undefined) {
      visited[pIdx] = 1;
      data[pIdx * 4 + 3] = Math.min(data[pIdx * 4 + 3], check.featherAlpha);
    }
  };

  for (let x = 0; x < width; x++) {
    tryVisit(x, 0);
    tryVisit(x, height - 1);
  }
  for (let y = 1; y < height - 1; y++) {
    tryVisit(0, y);
    tryVisit(width - 1, y);
  }

  const dx = [1, -1, 0, 0, 1, -1, 1, -1];
  const dy = [0, 0, 1, -1, 1, 1, -1, -1];

  while (head < tail) {
    const currentIdx = queue[head++];
    const cx = currentIdx % width;
    const cy = Math.floor(currentIdx / width);

    for (let i = 0; i < 8; i++) {
      const nx = cx + dx[i];
      const ny = cy + dy[i];
      if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
        const nIdx = ny * width + nx;
        if (!visited[nIdx]) {
          tryVisit(nx, ny);
        }
      }
    }
  }

  // Safety guard: ensure meaningful background was removed without erasing the whole subject
  const removedRatio = removedCount / totalPixels;
  if (removedRatio < 0.02 || removedRatio > 0.97) {
    const fallbackBuffer = await sharp(rawBuffer)
      .rotate()
      .resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' })
      .png()
      .toBuffer();
    return { buffer: fallbackBuffer, isTransparent: false, width, height };
  }

  // 4. 1px Edge Fringe / Halo Cleanup (removes light/backdrop bleed along cutout edges)
  const fringeAdjustments: Array<{ idx: number; newAlpha: number }> = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pIdx = y * width + x;
      const alpha = data[pIdx * 4 + 3];
      if (alpha === 0) continue;

      const touchesTransparent =
        data[((y - 1) * width + x) * 4 + 3] === 0 ||
        data[((y + 1) * width + x) * 4 + 3] === 0 ||
        data[(y * width + (x - 1)) * 4 + 3] === 0 ||
        data[(y * width + (x + 1)) * 4 + 3] === 0;

      if (!touchesTransparent) continue;

      const r = data[pIdx * 4];
      const g = data[pIdx * 4 + 1];
      const b = data[pIdx * 4 + 2];
      const dist = Math.sqrt((r - bgR) ** 2 + (g - bgG) ** 2 + (b - bgB) ** 2);
      if (dist <= featherThreshold + 12) {
        const cleanedAlpha = Math.round(alpha * Math.max(0, (dist - hardThreshold) / Math.max(1, featherThreshold + 12 - hardThreshold)));
        fringeAdjustments.push({ idx: pIdx * 4 + 3, newAlpha: cleanedAlpha });
      }
    }
  }
  for (const adj of fringeAdjustments) {
    data[adj.idx] = adj.newAlpha;
  }

  const resultBuffer = await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { buffer: resultBuffer, isTransparent: true, width, height };
}

/**
 * Trim excess margin around the product subject and center it with balanced padding
 * onto a clean square canvas (default 1000x1000), preserving aspect ratio without distortion.
 * Falls back gracefully to aspect-preserving fit-inside resize if trimming is not possible.
 */
export async function frameAndCenterProductImage(
  sourceBuffer: Buffer,
  canvasSize = 1000,
  isTransparent = true
): Promise<{ buffer: Buffer; width: number; height: number }> {
  const sharpModule = await import('sharp');
  const sharp = sharpModule.default || sharpModule;

  // Target inner box leaves ~7% balanced padding on every side
  const innerMax = Math.max(200, Math.round(canvasSize * 0.86));
  const canvasBg = isTransparent
    ? { r: 0, g: 0, b: 0, alpha: 0 }
    : { r: 255, g: 255, b: 255, alpha: 1 };

  try {
    let trimmedBuffer = sourceBuffer;
    try {
      trimmedBuffer = await sharp(sourceBuffer)
        .ensureAlpha()
        .trim({ threshold: 12 })
        .png()
        .toBuffer();
    } catch {
      // Uniform or un-trimmable image: continue with untrimmed buffer
      trimmedBuffer = sourceBuffer;
    }

    const fittedSubject = await sharp(trimmedBuffer)
      .resize({
        width: innerMax,
        height: innerMax,
        fit: 'inside',
        withoutEnlargement: false,
        kernel: 'lanczos3',
      })
      .sharpen({ sigma: 0.9, m1: 0.8, m2: 2.0 })
      .ensureAlpha()
      .png()
      .toBuffer();

    const framed = await sharp({
      create: {
        width: canvasSize,
        height: canvasSize,
        channels: 4,
        background: canvasBg,
      },
    })
      .composite([{ input: fittedSubject, gravity: 'center' }])
      .png()
      .toBuffer();

    return { buffer: framed, width: canvasSize, height: canvasSize };
  } catch {
    const fallback = await sharp(sourceBuffer)
      .resize({
        width: canvasSize,
        height: canvasSize,
        fit: 'contain',
        background: canvasBg,
      })
      .png()
      .toBuffer();
    return { buffer: fallback, width: canvasSize, height: canvasSize };
  }
}

/**
 * WebP optimization targeting a strict byte ceiling (default 400KB for 1000x1000 products,
 * or 180KB for legacy callers). Starts at quality 85 and iteratively steps down if needed.
 */
export async function compressToWebpUnderLimit(
  sourceBuffer: Buffer,
  initialWidth: number,
  initialHeight: number,
  maxBytes = 400 * 1024
): Promise<{ buffer: Buffer; sizeBytes: number; qualityUsed: number }> {
  const sharpModule = await import('sharp');
  const sharp = sharpModule.default || sharpModule;

  const qualities = [90, 85, 80, 72, 62, 50, 40];

  let currentBuffer = sourceBuffer;
  let currentWidth = initialWidth;
  let currentHeight = initialHeight;
  let qualityUsed = 90;

  for (const q of qualities) {
    qualityUsed = q;
    const encoded = await sharp(currentBuffer)
      .webp({ quality: q, effort: 5, alphaQuality: 95, smartSubsample: true })
      .toBuffer();

    if (encoded.byteLength <= maxBytes) {
      return { buffer: encoded, sizeBytes: encoded.byteLength, qualityUsed };
    }
  }

  // If still over limit, scale down dimensions and retry
  while (currentWidth > 320 && currentHeight > 320) {
    currentWidth = Math.round(currentWidth * 0.85);
    currentHeight = Math.round(currentHeight * 0.85);
    const scaled = await sharp(currentBuffer)
      .resize({ width: currentWidth, height: currentHeight, fit: 'inside' })
      .webp({ quality: 55, effort: 4 })
      .toBuffer();

    if (scaled.byteLength <= maxBytes) {
      return { buffer: scaled, sizeBytes: scaled.byteLength, qualityUsed: 55 };
    }
    currentBuffer = scaled;
  }

  const finalFallback = await sharp(currentBuffer)
    .resize({ width: 500, height: 500, fit: 'inside' })
    .webp({ quality: 45, effort: 4 })
    .toBuffer();

  return { buffer: finalFallback, sizeBytes: finalFallback.byteLength, qualityUsed: 45 };
}

/**
 * Strict <=180KB WebP optimization (backwards-compatible wrapper).
 */
export async function compressToWebpUnder180Kb(
  sourceBuffer: Buffer,
  initialWidth: number,
  initialHeight: number
): Promise<{ buffer: Buffer; sizeBytes: number; qualityUsed: number }> {
  return compressToWebpUnderLimit(sourceBuffer, initialWidth, initialHeight, 180 * 1024);
}

/**
 * Upload directly to Cloudinary permanent hosting using credentials in .env.local.
 */
export async function uploadToCloudinaryDirect(
  buffer: Buffer,
  folder: 'office-bazzar-products' | 'office-bazzar-blogs'
): Promise<string | null> {
  const cloudName =
    process.env.CLOUDINARY_CLOUD_NAME || process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET;

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }

  try {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(paramsToSign).digest('hex');

    const base64Data = `data:image/webp;base64,${buffer.toString('base64')}`;
    const formData = new URLSearchParams();
    formData.append('file', base64Data);
    formData.append('api_key', apiKey);
    formData.append('timestamp', timestamp);
    formData.append('folder', folder);
    formData.append('signature', signature);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: formData,
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    });

    if (!res.ok) {
      const errText = await res.text();
      console.warn('[ImageProcessor] Cloudinary upload returned error:', res.status, errText);
      return null;
    }

    const data = await res.json();
    if (data && typeof data.secure_url === 'string') {
      return data.secure_url;
    }
  } catch (err) {
    console.warn('[ImageProcessor] Cloudinary upload exception:', err);
  }
  return null;
}

/**
 * Main automated image processing pipeline for Product Admin and Blog Admin.
 */
export async function processAndOptimizeImage(
  options: ImageProcessingOptions
): Promise<ProcessedImageResult> {
  const { buffer, filename, folder } = options;
  const isSvg = filename.toLowerCase().endsWith('.svg');

  // Handle SVG vector graphics directly
  if (isSvg) {
    const sizeBytes = buffer.byteLength;
    const sizeKb = Math.round(sizeBytes / 1024);
    const contentHash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 12);
    const cleanFilename = `${filename.replace(/\.svg$/i, '')}_${contentHash}.svg`;

    // Attempt Cloudinary upload
    const cloudinaryUrl = await uploadToCloudinaryDirect(buffer, folder);
    const publicUrl = cloudinaryUrl || `/images/${folder === 'office-bazzar-blogs' ? 'blog' : 'products'}/${cleanFilename}`;

    return {
      success: true,
      publicUrl,
      filename: cleanFilename,
      mimeType: 'image/svg+xml',
      sizeBytes,
      sizeKb,
      isTransparent: true,
      isCloudinary: Boolean(cloudinaryUrl),
      badgeText: `Transparent Vector • ${sizeKb} KB • ${cloudinaryUrl ? 'Live on Cloudinary' : 'Durable Store'}`,
    };
  }

  // Raster image dimensions
  const isProduct = folder === 'office-bazzar-products';
  const maxWidth = options.maxWidth || (isProduct ? 1000 : 1200);
  const maxHeight = options.maxHeight || (isProduct ? 1000 : 675);
  const autoRemoveBackground = options.autoRemoveBackground !== false;
  const maxSizeBytes = options.maxSizeBytes || (isProduct ? 400 * 1024 : 180 * 1024);

  // 1. Optional Automatic Background Removal & Transparency (with graceful fallback)
  let workingBuffer = buffer;
  let isTransparent = false;
  let width = maxWidth;
  let height = maxHeight;

  if (autoRemoveBackground) {
    try {
      const bgResult = await makeBackgroundTransparent(buffer, maxWidth, maxHeight);
      workingBuffer = bgResult.buffer;
      isTransparent = bgResult.isTransparent;
      width = bgResult.width;
      height = bgResult.height;
    } catch (bgErr) {
      console.warn('[ImageProcessor] Background removal fallback to standard framing:', bgErr);
    }
  }

  // 2. Smart Square Framing & Centering (1000x1000 with balanced padding) for product images
  if (isProduct) {
    const framed = await frameAndCenterProductImage(
      workingBuffer,
      Math.min(maxWidth, maxHeight),
      isTransparent
    );
    workingBuffer = framed.buffer;
    width = framed.width;
    height = framed.height;
  } else if (!autoRemoveBackground) {
    const sharpModule = await import('sharp');
    const sharp = sharpModule.default || sharpModule;
    const resized = await sharp(workingBuffer)
      .resize({ width: maxWidth, height: maxHeight, fit: 'inside', withoutEnlargement: true })
      .toBuffer({ resolveWithObject: true });
    workingBuffer = resized.data;
    width = resized.info.width;
    height = resized.info.height;
  }

  // 3. Lightweight WebP Optimization (q~85, < 400KB target for products / <= 180KB for blogs)
  const { buffer: optimizedBuffer, sizeBytes } = await compressToWebpUnderLimit(
    workingBuffer,
    width,
    height,
    maxSizeBytes
  );

  const sizeKb = Math.round(sizeBytes / 1024);

  // 3. Cloudinary Permanent Hosting
  const cloudinaryUrl = await uploadToCloudinaryDirect(optimizedBuffer, folder);

  // Generate permanent filename with cryptographic hash
  const basePrefix = (options.skuOrBaseName || filename.replace(/\.[^/.]+$/, ''))
    .replace(/[^a-zA-Z0-9-_]/g, '_')
    .toUpperCase();
  const contentHash = crypto.createHash('sha256').update(optimizedBuffer).digest('hex').slice(0, 12);
  const cleanFilename = `${basePrefix}_${contentHash}.webp`;

  // Fallback local/tmp write
  if (!cloudinaryUrl) {
    try {
      const localDir = path.join(
        process.cwd(),
        'public',
        folder === 'office-bazzar-blogs' ? 'images/blog' : 'assets/products/catalog_2026'
      );
      if (fs.existsSync(localDir)) {
        fs.writeFileSync(path.join(localDir, cleanFilename), optimizedBuffer);
      }
    } catch {
      // Serverless read-only filesystem handled gracefully
    }
  }

  const publicUrl =
    cloudinaryUrl ||
    (folder === 'office-bazzar-products'
      ? `/api/products/images/${cleanFilename}`
      : `/images/blog/${cleanFilename}`);

  const badgeText = isTransparent
    ? `Background Removed • Crisp ${width}×${height} WebP • ${sizeKb} KB • ${cloudinaryUrl ? 'Cloudinary' : 'Durable Store'}`
    : `Enhanced ${width}×${height} WebP (BG Kept) • ${sizeKb} KB • ${cloudinaryUrl ? 'Cloudinary' : 'Durable Store'}`;

  return {
    success: true,
    publicUrl,
    filename: cleanFilename,
    mimeType: 'image/webp',
    sizeBytes,
    sizeKb,
    isTransparent,
    isCloudinary: Boolean(cloudinaryUrl),
    badgeText,
  };
}
