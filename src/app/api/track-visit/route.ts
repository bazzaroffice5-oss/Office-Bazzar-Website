import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { recordPageView, formatToIST } from '@/lib/analytics/store';

export const dynamic = 'force-dynamic';

const BOT_REGEX = /bot|crawler|spider|crawling|googlebot|bingbot|yandex|slurp|duckduckbot|baiduspider|headlesschrome|lighthouse|inspect|curl|wget|python-requests|go-http-client|axios|node-fetch|semrush|ahrefs|mj12bot|dotbot|screaming|seobility|siteaudit|pagespeed|gtmetrix|pingdom|uptimerobot|applebot|petalbot|bytespider|gptbot|claudebot|perplexitybot|facebookexternalhit|twitterbot|whatsapp|linkedinbot/i;

// Fast per-instance deduplication window to avoid burning Fluid CPU on rapid duplicate pings
const VISIT_DEDUP_TTL_MS = 60 * 1000;
const recentVisitsMap = new Map<string, number>();

function isDuplicateRecentVisit(key: string): boolean {
  const now = Date.now();
  const prev = recentVisitsMap.get(key);
  if (prev && now - prev < VISIT_DEDUP_TTL_MS) {
    return true;
  }
  if (recentVisitsMap.size > 2000) {
    for (const [k, ts] of recentVisitsMap.entries()) {
      if (now - ts >= VISIT_DEDUP_TTL_MS) recentVisitsMap.delete(k);
    }
  }
  recentVisitsMap.set(key, now);
  return false;
}

function getClientIp(req: NextRequest): string {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) return forwarded.split(',')[0].trim();
  const realIp = req.headers.get('x-real-ip');
  if (realIp) return realIp.trim();
  return '127.0.0.1';
}

function detectDevice(ua: string): 'desktop' | 'mobile' | 'tablet' | 'unknown' {
  if (!ua) return 'unknown';
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) return 'tablet';
  if (/mobile|iphone|ipod|blackberry|opera mini|iemobile|wpdesktop/i.test(ua)) return 'mobile';
  return 'desktop';
}

export async function POST(req: NextRequest) {
  try {
    // 0. Fire analytics ONLY on live production domain (never localhost, staging, or preview builds)
    const rawHost = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '')
      .split(',')[0]
      .split(':')[0]
      .trim()
      .toLowerCase();
    if (rawHost !== 'www.officebazzar.com' && rawHost !== 'officebazzar.com') {
      return NextResponse.json({ ok: true, ignored: 'non_production_host' }, { status: 200 });
    }

    // 1. Ignore prefetch requests immediately
    const purpose = req.headers.get('purpose') || req.headers.get('sec-purpose') || req.headers.get('x-purpose');
    if (purpose && purpose.includes('prefetch')) {
      return NextResponse.json({ ok: true, ignored: 'prefetch' }, { status: 200 });
    }

    // 2. Ignore empty UA, crawlers, scanners, and search bots immediately (0 network/CPU)
    const userAgent = req.headers.get('user-agent') || '';
    if (!userAgent || BOT_REGEX.test(userAgent)) {
      return NextResponse.json({ ok: true, ignored: 'bot' }, { status: 200 });
    }

    const body = await req.json().catch(() => ({}));
    const rawPath = typeof body.path === 'string' ? body.path.trim() : '';

    if (!rawPath) {
      return NextResponse.json({ ok: true, ignored: 'empty_path' }, { status: 200 });
    }

    // 3. Exclude admin routes, API endpoints, and static asset paths
    const cleanPath = rawPath.split('?')[0].split('#')[0];
    const isExcluded =
      cleanPath.startsWith('/api') ||
      cleanPath.startsWith('/product-admin-panel') ||
      cleanPath.startsWith('/blog-admin-panel') ||
      cleanPath.startsWith('/analytics-admin-panel') ||
      cleanPath.startsWith('/admin') ||
      cleanPath.includes('/_next') ||
      cleanPath.endsWith('.png') ||
      cleanPath.endsWith('.jpg') ||
      cleanPath.endsWith('.webp') ||
      cleanPath.endsWith('.svg') ||
      cleanPath.endsWith('.ico') ||
      cleanPath.endsWith('.txt') ||
      cleanPath.endsWith('.xml');

    if (isExcluded) {
      return NextResponse.json({ ok: true, ignored: 'excluded_path' }, { status: 200 });
    }

    // 4. Compute daily anonymous salt hash & deduplicate rapid repeat pings within 60s
    const clientIp = getClientIp(req);
    const today = new Date().toISOString().split('T')[0];
    const visitorHash = crypto
      .createHash('sha256')
      .update(`${today}:${clientIp}:${userAgent}`)
      .digest('hex')
      .substring(0, 16);

    if (isDuplicateRecentVisit(`${visitorHash}:${cleanPath || '/'}`)) {
      return NextResponse.json({ ok: true, ignored: 'dedup' }, { status: 200 });
    }

    const now = new Date();
    const referrer = typeof body.referrer === 'string' && body.referrer.trim() ? body.referrer.trim().substring(0, 300) : undefined;
    const deviceType = detectDevice(userAgent);

    // 5. Bounded await (1.5s cap) so Fluid Compute never stays held open by slow external stores
    await Promise.race([
      recordPageView({
        page_path: cleanPath || '/',
        visitor_hash: visitorHash,
        referrer,
        device_type: deviceType,
        visited_at: now.toISOString(),
        visited_at_ist: formatToIST(now),
      }).catch(() => {}),
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch {
    return NextResponse.json({ ok: true }, { status: 200 });
  }
}
