'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import Header from '@/components/layout/Header';

const Footer = dynamic(() => import('@/components/layout/Footer'));

/**
 * PublicLayoutShell handles strict layout isolation between the public website
 * and the standalone Admin Panels at /blog-admin-panel and /product-admin-panel.
 *
 * When accessing /blog-admin-panel or /product-admin-panel, public header, navigation, and footer
 * are completely omitted, rendering only the standalone management applications.
 */
export default function PublicLayoutShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const [isAdminHost, setIsAdminHost] = React.useState(false);

  React.useEffect(() => {
    if (typeof window !== 'undefined' && window.location.hostname.includes('admin.officebazzar.com')) {
      setIsAdminHost(true);
    }
  }, []);

  const isAdmin =
    pathname?.startsWith('/blog-admin-panel') ||
    pathname?.startsWith('/product-admin-panel') ||
    pathname?.startsWith('/analytics-admin-panel') ||
    pathname === '/admin' ||
    pathname?.startsWith('/admin/') ||
    isAdminHost;

  if (isAdmin) {
    return <main className="w-full min-h-screen">{children}</main>;
  }

  return (
    <>
      <Header />
      <div className="flex-1">{children}</div>
      <Footer />
    </>
  );
}

