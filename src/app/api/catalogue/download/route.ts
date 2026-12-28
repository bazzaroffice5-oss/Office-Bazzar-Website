import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const DEFAULT_DRIVE_FILE_ID = '102h95ZhvOVrcP4MYKigNNlQEn3_cs5Qs';
const DOWNLOAD_FILENAME = 'OfficeBazzar-Product-Catalogue.pdf';
const UPSTREAM_TIMEOUT_MS = 12000;

function resolveUpstreamUrls(): string[] {
  const configured = (process.env.NEXT_PUBLIC_CATALOGUE_URL || '').trim();
  const driveIdMatch =
    configured.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    configured.match(/[?&]id=([a-zA-Z0-9_-]+)/);

  if (configured && !driveIdMatch && /^https?:\/\//i.test(configured)) {
    return [configured];
  }

  const fileId = driveIdMatch?.[1] || DEFAULT_DRIVE_FILE_ID;
  return [
    `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`,
    `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}&confirm=t`,
  ];
}

async function fetchPdfStream(url: string): Promise<Response | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        Accept: 'application/pdf,application/octet-stream,*/*;q=0.8',
        'User-Agent': 'OfficeBazzar-Catalogue-Proxy/1.0',
      },
    });

    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    // Reject Google Drive HTML login, 403, or virus-scan interstitial pages
    if (contentType.includes('text/html') || contentType.includes('application/xhtml')) {
      await res.body.cancel().catch(() => {});
      return null;
    }

    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function GET() {
  const upstreamUrls = resolveUpstreamUrls();

  for (const url of upstreamUrls) {
    const upstream = await fetchPdfStream(url);
    if (upstream && upstream.body) {
      const headers = new Headers({
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${DOWNLOAD_FILENAME}"`,
        'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        'X-Content-Type-Options': 'nosniff',
      });
      const contentLength = upstream.headers.get('content-length');
      if (contentLength && /^\d+$/.test(contentLength)) {
        headers.set('Content-Length', contentLength);
      }

      return new NextResponse(upstream.body, {
        status: 200,
        headers,
      });
    }
  }

  return NextResponse.json(
    {
      error: 'Unable to fetch the Product Catalogue PDF from upstream storage right now. Please try again shortly.',
    },
    {
      status: 502,
      headers: { 'Cache-Control': 'no-store' },
    }
  );
}
