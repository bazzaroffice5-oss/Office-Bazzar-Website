'use client';

import { useEffect } from 'react';

/**
 * Mobile-only (< 768px) GPU-safe motion orchestrator for the Home Page.
 * - Activates IntersectionObserver (threshold: 0.05) reveals for `.mobile-reveal-once`
 * - Guarantees immediate mount reveal for above-the-fold elements + safety fallback so
 *   nothing can ever remain stuck at opacity: 0.
 * - Honors `prefers-reduced-motion: reduce` and leaves desktop (>= 768px) untouched.
 */
export default function MobileMotionEnhancer() {
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const root = document.documentElement;
    const isPhone = window.matchMedia('(max-width: 767px)').matches;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!isPhone || reducedMotion) {
      delete root.dataset.mobileMotion;
      return;
    }

    const targets = Array.from(document.querySelectorAll<HTMLElement>('.mobile-reveal-once'));
    if (targets.length === 0) return;

    const revealElement = (el: HTMLElement) => {
      if (el.dataset.revealed !== 'true') {
        el.dataset.revealed = 'true';
      }
    };

    // Enable progressive reveal styles only after JS mounts on mobile
    root.dataset.mobileMotion = 'active';

    // Immediately reveal elements already within or above the initial viewport
    const revealVisibleNow = () => {
      const vh = window.innerHeight || 800;
      for (const el of targets) {
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 0.96 && rect.bottom > 0) {
          revealElement(el);
        }
      }
    };

    // Run on next animation frame so initial hidden state paints cleanly for below-fold items
    const rafId = window.requestAnimationFrame(revealVisibleNow);

    let observer: IntersectionObserver | null = null;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting || entry.intersectionRatio >= 0.05) {
              const target = entry.target as HTMLElement;
              revealElement(target);
              observer?.unobserve(target);
            }
          }
        },
        {
          threshold: 0.05,
          rootMargin: '0px 0px -10px 0px',
        }
      );

      for (const el of targets) {
        if (el.dataset.revealed !== 'true') {
          observer.observe(el);
        }
      }
    } else {
      // Fallback if IntersectionObserver is unavailable
      for (const el of targets) {
        revealElement(el);
      }
    }

    // Passive scroll fallback for fast flings on iOS/Android Safari & Chrome
    const handleScroll = () => {
      revealVisibleNow();
    };
    window.addEventListener('scroll', handleScroll, { passive: true });

    // Hard safety fallback: guarantee nothing stays hidden after 1.6s even if IO misfires
    const safetyTimer = window.setTimeout(() => {
      const vh = window.innerHeight || 800;
      for (const el of targets) {
        const rect = el.getBoundingClientRect();
        if (rect.top < vh * 1.15) {
          revealElement(el);
        }
      }
    }, 1600);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(safetyTimer);
      window.removeEventListener('scroll', handleScroll);
      observer?.disconnect();
      delete root.dataset.mobileMotion;
    };
  }, []);

  return null;
}
