'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';

export default function PageTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastTrackedRef = useRef<string>('');

  useEffect(() => {
    if (!pathname) return;

    // Fire analytics ONLY on live production domain (never on localhost, staging, or preview builds)
    if (typeof window !== 'undefined') {
      const host = window.location.hostname.toLowerCase();
      if (host !== 'www.officebazzar.com' && host !== 'officebazzar.com') {
        return;
      }
    }

    // Do not track admin panels, api, or static assets
    if (
      pathname.startsWith('/product-admin-panel') ||
      pathname.startsWith('/blog-admin-panel') ||
      pathname.startsWith('/analytics-admin-panel') ||
      pathname.startsWith('/admin') ||
      pathname.startsWith('/api')
    ) {
      return;
    }

    const currentFull = `${pathname}${searchParams?.toString() ? `?${searchParams.toString()}` : ''}`;
    if (lastTrackedRef.current === currentFull) {
      return;
    }
    lastTrackedRef.current = currentFull;

    const sendVisit = () => {
      try {
        const payload = JSON.stringify({
          path: pathname,
          referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
        });

        // Prefer same-origin fetch(keepalive) so reverse-proxy Origin/Referer/JSON headers are always intact
        if (typeof fetch === 'function') {
          fetch('/api/track-visit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: true,
            credentials: 'same-origin',
          }).catch(() => {
            if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
              const blob = new Blob([payload], { type: 'application/json' });
              navigator.sendBeacon('/api/track-visit', blob);
            }
          });
        } else if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon('/api/track-visit', blob);
        }
      } catch {}
    };

    const idleCb =
      typeof window !== 'undefined'
        ? (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
            .requestIdleCallback
        : undefined;
    const cancelIdle =
      typeof window !== 'undefined'
        ? (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback
        : undefined;

    if (typeof idleCb === 'function') {
      const id = idleCb(sendVisit, { timeout: 2500 });
      return () => {
        if (typeof cancelIdle === 'function') cancelIdle(id);
      };
    }

    const timer = setTimeout(sendVisit, 1800);
    return () => clearTimeout(timer);
  }, [pathname, searchParams]);

  return null;
}
