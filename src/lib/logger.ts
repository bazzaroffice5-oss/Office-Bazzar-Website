/**
 * Production-safe server logger to prevent stdout/stderr log bloat on shared hosting (MilesWeb app.log).
 * - `devLog` / `devWarn`: completely silent in production (`NODE_ENV === 'production'`).
 * - `prodError`: deduplicated, single-line production error logging (max once per 5 minutes per key).
 */

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PROD_ERROR_THROTTLE_MS = 5 * 60 * 1000;
const recentProdErrors = new Map<string, number>();

export function devLog(...args: unknown[]): void {
  if (!IS_PRODUCTION) {
    console.log(...args);
  }
}

export function devWarn(...args: unknown[]): void {
  if (!IS_PRODUCTION) {
    console.warn(...args);
  }
}

export function prodError(key: string, message: string, err?: unknown): void {
  const now = Date.now();
  const last = recentProdErrors.get(key) || 0;
  if (IS_PRODUCTION && now - last < PROD_ERROR_THROTTLE_MS) {
    return;
  }
  recentProdErrors.set(key, now);
  if (recentProdErrors.size > 200) {
    for (const [k, ts] of recentProdErrors.entries()) {
      if (now - ts >= PROD_ERROR_THROTTLE_MS) recentProdErrors.delete(k);
    }
  }
  const detail = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  console.error(detail ? `${message} (${detail})` : message);
}
