import React from 'react';
import { Metadata } from 'next';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import { getAllAdminProducts } from '@/lib/db/store';
import ProductAdminDashboardClient from './ProductAdminDashboardClient';
import AdminLoginForm from './AdminLoginForm';

export const metadata: Metadata = {
  title: 'OfficeBazzar Product Admin | Standalone Management Dashboard',
  robots: { index: false, follow: false },
};

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function ProductAdminPanelPage() {
  const session = await getProductAdminSession();

  // If not authenticated, render standalone login form
  if (!session.authenticated) {
    return <AdminLoginForm />;
  }

  // Load authoritative products from canonical store (preserves instant local publishes & prevents stale Zoho reversion)
  const products = await getAllAdminProducts(false);

  return (
    <ProductAdminDashboardClient
      initialProducts={products}
      adminEmail={session.email || 'admin@officebazzar.com'}
    />
  );
}
