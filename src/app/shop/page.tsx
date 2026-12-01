import React from 'react';
import { getCategories, getCatalogFilterMetadata } from '@/lib/db/store';
import ShopPageClient from '@/components/shop/ShopPageClient';
import { getCanonicalUrl, SITE_CONFIG } from '@/lib/seo/config';

export const revalidate = 3600;

export async function generateMetadata() {
  const metaTitle = 'Shop Workplace Solutions | Corporate Procurement | OfficeBazzar Chennai';
  const metaDescription =
    'Browse our complete range of corporate office supplies, housekeeping chemicals, technology consumables, and packaging materials at wholesale rates.';
  const canonical = getCanonicalUrl('/shop');

  return {
    title: metaTitle,
    description: metaDescription,
    alternates: { canonical },
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      url: canonical,
      siteName: SITE_CONFIG.name,
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description: metaDescription,
    },
  };
}

const APPROVED_CATEGORIES = [
  'office-stationery',
  'housekeeping-hygiene',
  'printers-technology',
  'packaging-supplies',
];

export default async function ShopPage() {
  // 1. Parallelize cached metadata + categories reads for fast SSR
  const [filterMetadata, allCategories] = await Promise.all([
    getCatalogFilterMetadata(),
    getCategories(),
  ]);

  // 2. Strictly filter to the 4 approved categories
  const categories = APPROVED_CATEGORIES.map((slug) =>
    allCategories.find((c) => c.slug === slug)
  ).filter((c): c is NonNullable<typeof c> => Boolean(c));

  // 3. Compute accurate product counts from cached metadata
  const totalBrands = Math.max(5, filterMetadata.availableBrands.length);
  const categoryStats: Record<string, { productCount: number; brandCount: number }> = {};
  categories.forEach((cat) => {
    const productCount =
      filterMetadata.categoryCounts[cat.id] ||
      filterMetadata.categoryCounts[cat.slug] ||
      cat.itemCount ||
      0;

    categoryStats[cat.id] = { productCount, brandCount: totalBrands };
    categoryStats[cat.slug] = categoryStats[cat.id];
  });

  return (
    <main className="min-h-screen bg-[#F5FAF6]">
      <ShopPageClient
        categories={categories}
        categoryStats={categoryStats}
      />
    </main>
  );
}
