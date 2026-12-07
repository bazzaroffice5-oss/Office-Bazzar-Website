import React from 'react';
import { notFound } from 'next/navigation';
import CategoryLandingClient from '@/components/category/CategoryLandingClient';
import { getProducts, getCategoryBySlug, getCatalogFilterMetadata } from '@/lib/db/store';
import { getCanonicalUrl, getBreadcrumbJsonLd, getCollectionPageJsonLd, SITE_CONFIG, formatSeoTitle } from '@/lib/seo/config';
import JsonLd from '@/components/seo/JsonLd';

export const revalidate = 3600; // Hybrid ISR: 1 hour stale fallback with instant on-demand revalidation

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ sub?: string; view?: string; page?: string }>;
}) {
  const { slug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const category = await getCategoryBySlug(slug);

  if (!category) {
    return {
      title: 'Category Not Found | OfficeBazzar',
      robots: { index: false, follow: false },
    };
  }

  const matchedSub = category.subcategories?.find(
    (s) => s.slug === slug || s.id === slug
  );
  const effectiveSub = resolvedSearchParams?.sub || matchedSub?.slug;

  const activeSub = category.subcategories?.find(
    (s) => s.slug === effectiveSub || s.id === effectiveSub
  );

  const isViewAll = resolvedSearchParams?.view === 'all' || resolvedSearchParams?.view === 'products';
  const parsedPage = resolvedSearchParams?.page ? parseInt(resolvedSearchParams.page, 10) : 1;
  const isPaginated = !isNaN(parsedPage) && parsedPage > 1;

  let rawTitle = activeSub
    ? `${activeSub.name} - ${category.name}`
    : isViewAll
    ? `All ${category.name} Products`
    : `${category.name} Corporate Supplies`;
  if (isPaginated) {
    rawTitle = `${rawTitle} - Page ${parsedPage}`;
  }
  const metaTitle = formatSeoTitle(rawTitle);

  let metaDescription = activeSub
    ? activeSub.description ||
      `Explore ${activeSub.name} in ${category.name} for corporate and institutional procurement. Request bulk B2B quotations with GST invoicing across India.`
    : isViewAll
    ? `Browse all ${category.name} products for corporate offices and institutions at Office Bazzar with GST tax invoicing across India.`
    : `${category.description} Request bulk B2B quotations and GST tax invoicing across India.`;
  if (isPaginated) {
    metaDescription = `Page ${parsedPage} — ${metaDescription}`;
  }

  // Self-referencing canonical aligned with sitemap URLs (/category/[slug] and /category/[slug]?sub=...)
  const canonicalParams = new URLSearchParams();
  if (activeSub) {
    canonicalParams.set('sub', activeSub.slug);
  } else if (isViewAll) {
    canonicalParams.set('view', 'all');
  }
  if (isPaginated) {
    canonicalParams.set('page', String(parsedPage));
  }
  const canonicalQs = canonicalParams.toString();
  const canonicalUrl = getCanonicalUrl(
    canonicalQs ? `/category/${category.slug}?${canonicalQs}` : `/category/${category.slug}`
  );

  return {
    title: metaTitle,
    description: metaDescription,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      url: canonicalUrl,
      siteName: SITE_CONFIG.name,
      locale: 'en_IN',
      type: 'website',
      images: [
        {
          url: category.imageUrl?.startsWith('http')
            ? category.imageUrl
            : `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`,
          width: 800,
          height: 600,
          alt: category.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description: metaDescription,
    },
  };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ sub?: string; view?: string; page?: string }>;
}) {
  const { slug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const category = await getCategoryBySlug(slug);

  if (!category) {
    notFound();
  }

  const matchedSub = category.subcategories?.find(
    (s) => s.slug === slug || s.id === slug
  );
  const effectiveSub = resolvedSearchParams?.sub || matchedSub?.slug;
  const isProductListingOpen = Boolean(
    resolvedSearchParams?.view === 'all' ||
    resolvedSearchParams?.view === 'products' ||
    effectiveSub
  );

  const parsedPage = resolvedSearchParams?.page ? parseInt(resolvedSearchParams.page, 10) : 1;
  const currentPage = !isNaN(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const limit = 24;

  // Fetch filter metadata (subcategory counts) and paginated products if listing view is open
  const [filterMetadata, productsData] = await Promise.all([
    getCatalogFilterMetadata().catch(() => ({
      categoryCounts: {} as Record<string, number>,
      subcategoryCounts: {} as Record<string, number>,
      brandCounts: {} as Record<string, number>,
      availableBrands: [] as { id: string; name: string }[],
      totalActiveProducts: 0,
    })),
    isProductListingOpen
      ? getProducts({
          category: category.slug,
          subcategory: effectiveSub,
          page: currentPage,
          limit,
        }).catch(() => ({ products: [], total: 0 }))
      : Promise.resolve({ products: [], total: 0 }),
  ]);

  const totalProducts = productsData.total;
  const totalPages = Math.max(1, Math.ceil(totalProducts / limit));
  const categoryProductCount =
    filterMetadata.categoryCounts[category.id] ||
    filterMetadata.categoryCounts[category.slug] ||
    0;

  const breadcrumbItems = [
    { name: 'Home', url: '/' },
    { name: category.name, url: `/category/${category.slug}` },
  ];

  if (effectiveSub) {
    const activeSub = category.subcategories?.find(
      (s) => s.slug === effectiveSub || s.id === effectiveSub
    );
    if (activeSub) {
      breadcrumbItems.push({
        name: activeSub.name,
        url: `/category/${category.slug}?sub=${activeSub.slug}`,
      });
    }
  } else if (resolvedSearchParams?.view === 'all') {
    breadcrumbItems.push({
      name: 'All Products',
      url: `/category/${category.slug}?view=all`,
    });
  }

  const breadcrumbJsonLd = getBreadcrumbJsonLd(breadcrumbItems);
  const collectionJsonLd = getCollectionPageJsonLd({
    name: category.name,
    description: category.description || `Corporate ${category.name} supplies from Office Bazzar.`,
    path: `/category/${category.slug}`,
  });

  const leanProducts = productsData.products.map((p) => ({
    ...p,
    description: '',
    shortDescription: '',
    specifications: {},
    tags: undefined,
    metaTitle: undefined,
    metaDescription: undefined,
    images: p.images && p.images.length > 0 ? [p.images[0]] : [],
  }));

  return (
    <main className="min-h-screen bg-[#F5FAF6]">
      <JsonLd data={breadcrumbJsonLd} />
      <JsonLd data={collectionJsonLd} />
      <CategoryLandingClient
        category={category}
        initialProducts={leanProducts}
        totalProducts={totalProducts}
        currentPage={currentPage}
        totalPages={totalPages}
        subcategoryCounts={filterMetadata.subcategoryCounts}
        categoryProductCount={categoryProductCount}
        initialView={resolvedSearchParams?.view}
        initialSub={effectiveSub}
        baseRoute="/category"
      />
    </main>
  );
}
