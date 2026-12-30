import React from 'react';
import ProductListingClient from '@/components/product/ProductListingClient';
import { getProducts, getCategories, getCatalogFilterMetadata } from '@/lib/db/store';
import { FilterParams, Product } from '@/types';
import { getCanonicalUrl, getBreadcrumbJsonLd, getCollectionPageJsonLd, SITE_CONFIG, formatSeoTitle } from '@/lib/seo/config';
import { getCanonicalProductImages } from '@/lib/utils/image';
import JsonLd from '@/components/seo/JsonLd';

export const revalidate = 3600; // Hybrid ISR: 1-hour edge cache with instant on-demand revalidation on admin updates

function formatSlugLabel(raw: string): string {
  return raw
    .replace(/^brand-/, '')
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ query?: string; category?: string; brand?: string; sub?: string; page?: string; sort?: string }>;
}) {
  const resolved = await searchParams;
  const parsedPage = resolved?.page ? parseInt(resolved.page, 10) : 1;
  const isPaginated = !isNaN(parsedPage) && parsedPage > 1;
  const hasEphemeralFilter = Boolean(resolved?.query || resolved?.sort);

  let rawTitle = 'Corporate Office Supplies & B2B Catalogue';
  let description =
    'Browse verified corporate office stationery, housekeeping chemicals, printer toners, tissue napkins, and packaging supplies with bulk GST billing in India.';

  const parts: string[] = [];
  if (resolved?.sub) {
    parts.push(formatSlugLabel(resolved.sub));
  }
  if (resolved?.category) {
    parts.push(formatSlugLabel(resolved.category));
  }
  if (resolved?.brand) {
    parts.push(formatSlugLabel(resolved.brand));
  }

  if (resolved?.query) {
    const cleanQuery = resolved.query.trim();
    rawTitle = `Search: "${cleanQuery}" - Corporate Supplies`;
    description = `Explore bulk corporate procurement options for "${cleanQuery}" at Office Bazzar with 100% GST input tax credit and pan-India delivery.`;
  } else if (parts.length > 0) {
    const label = parts.join(' - ');
    rawTitle = `${label} | B2B Supplies`;
    description = `Explore genuine ${label} for corporate offices and institutions at Office Bazzar. Request bulk B2B quotations with GST invoicing across India.`;
  }

  if (isPaginated) {
    rawTitle = `${rawTitle} - Page ${parsedPage}`;
    description = `Page ${parsedPage} — ${description}`;
  }

  const title = formatSeoTitle(rawTitle);
  const canonicalParams = new URLSearchParams();
  if (resolved?.category) canonicalParams.set('category', resolved.category);
  if (resolved?.sub) canonicalParams.set('sub', resolved.sub);
  if (resolved?.brand) canonicalParams.set('brand', resolved.brand);
  if (isPaginated) canonicalParams.set('page', String(parsedPage));
  const qs = canonicalParams.toString();
  const canonicalPath = qs ? `/products?${qs}` : '/products';
  const canonicalUrl = getCanonicalUrl(canonicalPath);
  const ogImageUrl = `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`;

  return {
    title,
    description,
    alternates: {
      canonical: canonicalUrl,
    },
    ...(hasEphemeralFilter
      ? {
          robots: {
            index: false,
            follow: true,
          },
        }
      : {}),
    openGraph: {
      title,
      description,
      url: canonicalUrl,
      siteName: SITE_CONFIG.name,
      locale: 'en_IN',
      type: 'website',
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

const APPROVED_CATEGORIES = [
  'office-stationery',
  'housekeeping-hygiene',
  'printers-technology',
  'packaging-supplies',
];

export default async function ProductsPage({
  searchParams,
}: {
  searchParams: Promise<{ query?: string; category?: string; brand?: string; sub?: string; page?: string; sort?: string }>;
}) {
  const resolvedSearchParams = await searchParams;
  const parsedPage = resolvedSearchParams?.page ? parseInt(resolvedSearchParams.page, 10) : 1;
  const currentPage = !isNaN(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit = 24;

  const [filterMetadata, { products: paginatedProducts, total: totalProducts }, allCategories] =
    await Promise.all([
      getCatalogFilterMetadata().catch(() => ({
        categoryCounts: {},
        subcategoryCounts: {},
        brandCounts: {},
        availableBrands: [],
        totalActiveProducts: 0,
      })),
      getProducts({
        query: resolvedSearchParams?.query,
        category: resolvedSearchParams?.category,
        subcategory: resolvedSearchParams?.sub,
        brand: resolvedSearchParams?.brand,
        sortBy: resolvedSearchParams?.sort as FilterParams['sortBy'],
        page: currentPage,
        limit,
      }).catch(() => ({ products: [] as Product[], total: 0 })),
      getCategories().catch(() => []),
    ]);

  // Trim heavy detail-only fields from listing cards while preserving up to 4 normalized canonical image URLs for reliable fallback
  const leanProducts: Product[] = paginatedProducts.map((p) => {
    const canonicalImages = getCanonicalProductImages(p)
      .filter((u) => !u.includes('placeholder-product.svg'))
      .slice(0, 4);
    const primaryImg = canonicalImages[0] || '';
    return {
      ...p,
      description: '',
      shortDescription: '',
      specifications: {},
      tags: undefined,
      metaTitle: undefined,
      metaDescription: undefined,
      images: canonicalImages,
      image: primaryImg,
      imageUrl: primaryImg,
    } as Product;
  });

  const categories = APPROVED_CATEGORIES.map((slug) =>
    allCategories.find((c) => c.slug === slug)
  )
    .filter((c): c is NonNullable<typeof c> => Boolean(c))
    .map((c) => ({ ...c, subcategories: [] }));

  const totalPages = Math.max(1, Math.ceil(totalProducts / limit));

  const breadcrumbJsonLd = getBreadcrumbJsonLd([
    { name: 'Home', url: '/' },
    { name: 'All Products', url: '/products' },
  ]);
  const collectionJsonLd = getCollectionPageJsonLd({
    name: 'Corporate Office Supplies & B2B Catalogue',
    description:
      'Browse verified corporate office stationery, housekeeping chemicals, printer toners, tissue napkins, and packaging supplies across India.',
    path: '/products',
  });

  return (
    <main className="min-h-screen bg-[#F5FAF6]">
      <JsonLd data={breadcrumbJsonLd} />
      <JsonLd data={collectionJsonLd} />
      <ProductListingClient
        initialProducts={leanProducts}
        totalProducts={totalProducts}
        currentPage={currentPage}
        totalPages={totalPages}
        categories={categories}
        availableBrands={filterMetadata.availableBrands}
        categoryCounts={filterMetadata.categoryCounts}
        subcategoryCounts={filterMetadata.subcategoryCounts}
        brandCounts={filterMetadata.brandCounts}
        totalActiveProducts={filterMetadata.totalActiveProducts}
        initialQuery={resolvedSearchParams?.query || ''}
        initialCategorySlug={resolvedSearchParams?.category || ''}
        initialSubcategorySlug={resolvedSearchParams?.sub || ''}
        initialBrandSlug={resolvedSearchParams?.brand || ''}
        initialSort={resolvedSearchParams?.sort as 'relevance' | 'price-low' | 'price-high' | 'rating' | 'name' || 'relevance'}
      />
    </main>
  );
}
