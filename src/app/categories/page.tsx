import React from 'react';
import { permanentRedirect } from 'next/navigation';
import { getCatalogFilterMetadata } from '@/lib/db/store';
import { MAIN_CATEGORIES, APPROVED_CATEGORIES } from '@/lib/data/catalog';
import AllCategoriesClient from '@/components/category/AllCategoriesClient';
import { getCanonicalUrl, getBreadcrumbJsonLd, getCollectionPageJsonLd, SITE_CONFIG, formatSeoTitle } from '@/lib/seo/config';
import JsonLd from '@/components/seo/JsonLd';
import { Subcategory } from '@/types';

export const revalidate = 86400; // Hybrid ISR: 24 hour fallback with instant on-demand revalidation

export const ALL_PRODUCTS_CARD: Subcategory = {
  id: 'all-products',
  name: 'All Products',
  slug: 'all-products',
  categoryId: 'all',
  description: 'Browse our complete workplace catalogue across all 9 categories with direct wholesale pricing and GST input credit.',
  imageUrl: '/images/categories/office-supplies-stationery.jpg',
  itemCount: 0,
};

export async function generateMetadata() {
  const metaTitle = formatSeoTitle('Workplace Procurement Categories');
  const metaDescription =
    'Explore Office Bazzar workplace procurement categories: Office Stationery, Housekeeping & Hygiene, Printers & Technology, and Packaging Supplies across India.';
  const canonical = getCanonicalUrl('/categories');
  const ogImageUrl = `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`;

  return {
    title: metaTitle,
    description: metaDescription,
    alternates: { canonical },
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      url: canonical,
      siteName: SITE_CONFIG.name,
      locale: 'en_IN',
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: metaTitle,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description: metaDescription,
      images: [ogImageUrl],
    },
  };
}

export default async function AllCategoriesPage({
  searchParams,
}: {
  searchParams?: Promise<{ category?: string; sub?: string; view?: string }>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : undefined;

  // Handle legacy query params by redirecting to category-specific landing page
  if (resolvedSearchParams?.category) {
    const targetSlug = resolvedSearchParams.category;
    const subQuery = resolvedSearchParams.sub ? `?sub=${resolvedSearchParams.sub}` : '';
    const viewQuery = resolvedSearchParams.view ? `?view=${resolvedSearchParams.view}` : '';
    const query = subQuery || viewQuery;
    permanentRedirect(`/category/${targetSlug}${query}`);
  }

  // 1. Read cached catalog filter metadata (avoids scanning all 1,900+ products per request)
  const filterMetadata = await getCatalogFilterMetadata();

  // 2. Render strictly the 4 canonical categories in canonical order
  const categories = APPROVED_CATEGORIES.map((slug) =>
    MAIN_CATEGORIES.find((c) => c.slug === slug || c.id === slug)
  ).filter((c): c is NonNullable<typeof c> => Boolean(c));

  // 3. Compute accurate product counts from cached metadata
  const productCounts: Record<string, number> = {};
  categories.forEach((cat) => {
    const count =
      filterMetadata.categoryCounts[cat.id] ||
      filterMetadata.categoryCounts[cat.slug] ||
      0;
    const resolvedCount = count > 0 ? count : (cat.itemCount || 0);
    productCounts[cat.id] = resolvedCount;
    productCounts[cat.slug] = resolvedCount;
  });

  const collectionJsonLd = getCollectionPageJsonLd({
    name: 'Workplace Procurement Categories',
    description:
      'Explore Office Bazzar workplace procurement categories: Office Stationery, Housekeeping & Hygiene, Printers & Technology, and Packaging Supplies across India.',
    path: '/categories',
  });

  return (
    <main className="min-h-screen bg-[#F5FAF6]">
      <JsonLd data={getBreadcrumbJsonLd([{ name: 'Home', url: '/' }, { name: 'All Categories', url: '/categories' }])} />
      <JsonLd data={collectionJsonLd} />
      <AllCategoriesClient
        categories={categories}
        productCounts={productCounts}
      />
    </main>
  );
}
