import React from 'react';
import { Metadata } from 'next';
import { cookies } from 'next/headers';
import AdminDashboardClient from '@/components/admin/AdminDashboardClient';
import { verifySessionToken } from '@/lib/auth/service';
import {
  getAdminProducts,
  getAllOrders,
  getBulkRFQs,
  getCategories,
  getBrands,
  getAllQuotations,
  getNotificationLogs,
} from '@/lib/db/store';

export const metadata: Metadata = {
  title: 'Admin & Sales Management Console | OfficeBazzar',
  description: 'Manage products, inventory, orders, customer shipments, and Request for Quotations (RFQs).',
  robots: {
    index: false,
    follow: false,
  },
};

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  // Strictly verify signed admin session on the server before querying or serializing sensitive data
  const cookieStore = await cookies();
  const token = cookieStore.get('ob_session')?.value;
  const verified = token ? verifySessionToken(token) : { valid: false };
  const isAuthorizedAdmin = Boolean(
    verified.valid &&
      verified.user &&
      (verified.user.role === 'admin' || verified.user.role === 'staff')
  );

  if (!isAuthorizedAdmin) {
    return (
      <div className="bg-slate-100 min-h-screen">
        <AdminDashboardClient
          initialProducts={[]}
          initialOrders={[]}
          initialRFQs={[]}
          categories={[]}
          brands={[]}
          initialQuotations={[]}
          initialNotificationLogs={[]}
        />
      </div>
    );
  }

  const [products, orders, rfqs, categories, brands, quotations, notificationLogs] = await Promise.all([
    getAdminProducts(),
    getAllOrders(),
    getBulkRFQs(),
    getCategories(),
    getBrands(),
    getAllQuotations(),
    getNotificationLogs(),
  ]);

  return (
    <div className="bg-slate-100 min-h-screen">
      <AdminDashboardClient
        initialProducts={products}
        initialOrders={orders}
        initialRFQs={rfqs}
        categories={categories}
        brands={brands}
        initialQuotations={quotations}
        initialNotificationLogs={notificationLogs}
      />
    </div>
  );
}
