'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { CartProvider } from '@/context/CartContext';
import { WishlistProvider } from '@/context/WishlistContext';
import { LocationProvider } from '@/context/LocationContext';
import { AuthProvider } from '@/context/AuthContext';
import { RFQProvider } from '@/context/RFQContext';

const CartDrawer = dynamic(() => import('@/components/cart/CartDrawer'), {
  ssr: false,
});
const PincodeModal = dynamic(() => import('@/components/modals/PincodeModal'), {
  ssr: false,
});
const BazzarAIChatbot = dynamic(() => import('@/components/chatbot/BazzarAIChatbot'), {
  ssr: false,
});

export default function Providers({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [isAdminHost, setIsAdminHost] = React.useState(false);
  const [mountDeferredWidgets, setMountDeferredWidgets] = React.useState(false);

  React.useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hostname.includes('admin.officebazzar.com')) {
      setIsAdminHost(true);
    }
  }, []);

  // Defer non-critical floating chatbot widget until browser is idle or user interacts
  React.useEffect(() => {
    if (mountDeferredWidgets || typeof window === 'undefined') return;
    let cancelled = false;
    const activate = () => {
      if (!cancelled) setMountDeferredWidgets(true);
    };

    const idleCb = (window as unknown as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback;
    const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;

    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    if (typeof idleCb === 'function') {
      idleId = idleCb(activate, { timeout: 3000 });
    } else {
      timerId = setTimeout(activate, 2500);
    }

    window.addEventListener('pointerdown', activate, { once: true, passive: true });
    window.addEventListener('keydown', activate, { once: true, passive: true });

    return () => {
      cancelled = true;
      if (idleId !== null && typeof cancelIdle === 'function') cancelIdle(idleId);
      if (timerId !== null) clearTimeout(timerId);
      window.removeEventListener('pointerdown', activate);
      window.removeEventListener('keydown', activate);
    };
  }, [mountDeferredWidgets]);

  const isAdmin =
    pathname?.startsWith('/blog-admin-panel') ||
    pathname?.startsWith('/product-admin-panel') ||
    pathname?.startsWith('/analytics-admin-panel') ||
    pathname === '/admin' ||
    pathname?.startsWith('/admin/') ||
    isAdminHost;

  // Complete isolation for standalone admin dashboards (blog, product catalog, analytics, orders):
  // Do not load public e-commerce providers, floating cart drawer, pincode modal, or customer AI chatbot
  if (isAdmin) {
    return <>{children}</>;
  }

  return (
    <AuthProvider>
      <LocationProvider>
        <CartProvider>
          <WishlistProvider>
            <RFQProvider>
              {children}
              {mountDeferredWidgets ? (
                <>
                  <CartDrawer />
                  <PincodeModal />
                  <BazzarAIChatbot />
                </>
              ) : null}
            </RFQProvider>
          </WishlistProvider>
        </CartProvider>
      </LocationProvider>
    </AuthProvider>
  );
}
