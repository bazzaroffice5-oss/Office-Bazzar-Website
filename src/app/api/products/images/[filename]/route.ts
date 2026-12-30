import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getProductImage, resolveDurableImageUrlForFilename } from '@/lib/products/image-store';

export const dynamic = 'force-dynamic';

const PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400"><rect width="400" height="400" fill="#f8fafc"/><rect x="24" y="24" width="352" height="352" rx="20" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/><circle cx="200" cy="170" r="52" fill="#eff6ff"/><path d="M168 156l12-16h40l12 16h10a10 10 0 0 1 10 10v36a10 10 0 0 1-10 10h-84a10 10 0 0 1-10-10v-36a10 10 0 0 1 10-10h10z" fill="#ffffff" stroke="#2563eb" stroke-width="5" stroke-linejoin="round"/><circle cx="200" cy="184" r="14" fill="#eff6ff" stroke="#2563eb" stroke-width="5"/><text x="200" y="268" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" fill="#0f172a" text-anchor="middle" letter-spacing="2">OFFICEBAZZAR</text><text x="200" y="292" font-family="Arial,Helvetica,sans-serif" font-size="10" font-weight="600" fill="#64748b" text-anchor="middle" letter-spacing="1">CORPORATE PROCUREMENT</text></svg>';

function placeholderSvgResponse(noStore = false) {
  return new NextResponse(PLACEHOLDER_SVG, {
    status: 200,
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      // Short TTL on transient misses; strict no-store on error paths
      'Cache-Control': noStore ? 'no-store, max-age=0' : 'public, s-maxage=60, max-age=60',
    },
  });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ filename: string }> }
) {
  try {
    const { filename } = await params;
    if (!filename) {
      return placeholderSvgResponse();
    }

    const image = await getProductImage(filename);
    if (!image) {
      // Fallback: if a durable Cloudinary/external image URL exists for this SKU, redirect to it
      const durableUrl = await resolveDurableImageUrlForFilename(filename);
      if (durableUrl) {
        return NextResponse.redirect(durableUrl, {
          status: 302,
          headers: { 'Cache-Control': 'public, s-maxage=3600, max-age=300' },
        });
      }
      return placeholderSvgResponse();
    }

    const etag = `"${crypto.createHash('sha256').update(image.buffer).digest('hex').slice(0, 24)}"`;
    const clientEtag = request.headers.get('if-none-match');

    if (clientEtag === etag) {
      return new NextResponse(null, { status: 304 });
    }

    return new NextResponse(new Uint8Array(image.buffer), {
      status: 200,
      headers: {
        'Content-Type': image.mimeType,
        'Content-Length': image.buffer.length.toString(),
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        ETag: etag,
      },
    });
  } catch (err) {
    console.error('[Product Image API] Serving error:', err);
    return placeholderSvgResponse(true);
  }
}
