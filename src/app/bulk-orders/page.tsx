import React from 'react';
import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import { constructMetadata, getBreadcrumbJsonLd } from '@/lib/seo/config';
import JsonLd from '@/components/seo/JsonLd';

const BulkOrdersClient = dynamic(() => import('@/components/bulk-orders/BulkOrdersClient'));

export const revalidate = 86400;

export const metadata: Metadata = constructMetadata({
  title: 'Corporate Bulk Orders & B2B Rate Contracts',
  description:
    'Submit wholesale RFQ and corporate bulk supply inquiries to Office Bazzar. Tiered enterprise pricing, GST tax compliance, and scheduled deliveries across India.',
  path: '/bulk-orders',
  keywords: [
    'corporate bulk orders',
    'B2B RFQ',
    'wholesale office supplies',
    'institutional procurement Chennai',
    'GST invoice office supplies',
  ],
});

export default function BulkOrdersPage() {
  const breadcrumbSchema = getBreadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Bulk Orders & RFQ', path: '/bulk-orders' },
  ]);

  return (
    <>
      <JsonLd data={breadcrumbSchema} id="breadcrumb-schema-bulk-orders" />
      <BulkOrdersClient />
    </>
  );
}
