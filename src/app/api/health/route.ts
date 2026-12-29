import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { isZohoConfigured, getZohoConfigDiagnostics } from '@/lib/zoho/client';
import { getProducts } from '@/lib/db/store';
import { getSessionFromRequest } from '@/lib/auth/service';
import { getDistributedDiagnostics, testDistributedKV } from '@/lib/distributed/coordinator';

export const dynamic = 'force-dynamic';

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  const h1 = crypto.createHash('sha256').update(a).digest();
  const h2 = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(h1, h2);
}

export async function GET(req: NextRequest) {
  const startTime = Date.now();

  // Check authorization BEFORE running internal diagnostics or KV write/read probes
  const sessionUser = getSessionFromRequest(req);
  const isAdmin = Boolean(sessionUser && (sessionUser.role === 'admin' || sessionUser.role === 'staff'));
  const internalAuth = req.headers.get('x-health-auth-key') || '';
  const cronSecret = process.env.CRON_SECRET?.trim() || '';
  const isAuthorized = isAdmin || (Boolean(cronSecret) && timingSafeMatch(internalAuth, cronSecret));

  // 1. Zoho CRM Connectivity Check
  let zohoHealthy = false;
  let zohoLatency = 0;
  let zohoDiagnostics: any = null;
  try {
    const zohoStart = Date.now();
    zohoHealthy = await isZohoConfigured();
    zohoLatency = Date.now() - zohoStart;
    if (isAuthorized) {
      zohoDiagnostics = await getZohoConfigDiagnostics();
    }
  } catch {
    zohoHealthy = false;
  }

  // 2. Product Catalog Store Check
  // Use a resilient floor (env-configurable, default 500) so legitimate admin curation/deletions
  // never trigger false 503s while still catching a genuine catalog wipe/load failure.
  const minHealthyCatalog = Math.max(1, Number(process.env.HEALTH_MIN_CATALOG_PRODUCTS) || 500);
  let catalogHealthy = false;
  let catalogCount = 0;
  let catalogLatency = 0;
  try {
    const catStart = Date.now();
    const { total } = await getProducts({ limit: 1 });
    catalogCount = total;
    catalogLatency = Date.now() - catStart;
    catalogHealthy = total >= minHealthyCatalog;
  } catch {
    catalogHealthy = false;
  }

  const overallHealthy = zohoHealthy && catalogHealthy;

  // 1. Clean, minimal public health response for anonymous callers / uptime monitors (zero internal metadata)
  if (!isAuthorized) {
    return NextResponse.json(
      {
        status: overallHealthy ? 'ok' : 'degraded',
        timestamp: new Date().toISOString(),
        services: {
          crm: zohoHealthy ? 'operational' : 'degraded',
          catalog: catalogHealthy ? 'operational' : 'degraded',
        },
      },
      {
        status: overallHealthy ? 200 : 503,
        headers: {
          'Cache-Control': 'no-store, max-age=0',
        },
      }
    );
  }

  // 2. Distributed Coordinator Health & Diagnostics (Admin-only)
  const coordDiag = getDistributedDiagnostics();
  let redisTestResult: any = null;
  if (coordDiag.isCloudKVConfigured) {
    try {
      redisTestResult = await testDistributedKV();
    } catch (err: any) {
      redisTestResult = { error: err?.message || 'Redis test failure' };
    }
  }

  // 2. Protected detailed diagnostics for authenticated administrators
  return NextResponse.json(
    {
      status: overallHealthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      executionTimeMs: Date.now() - startTime,
      environment: process.env.NODE_ENV || 'production',
      diagnostics: {
        zohoCrm: {
          status: zohoHealthy ? 'healthy' : 'degraded',
          latencyMs: zohoLatency,
          configured: zohoHealthy,
          accountsUrl: zohoDiagnostics?.accountsUrl,
          apiDomain: zohoDiagnostics?.apiDomain,
        },
        catalogStore: {
          status: catalogHealthy ? 'healthy' : 'degraded',
          activeProducts: catalogCount,
          latencyMs: catalogLatency,
        },
        coordinator: {
          ...coordDiag,
          test: redisTestResult,
        },
        memory: {
          rssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
          heapUsedMb: Math.round(process.memoryUsage().heapUsed / (1024 * 1024)),
        },
      },
    },
    {
      status: overallHealthy ? 200 : 503,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    }
  );
}
