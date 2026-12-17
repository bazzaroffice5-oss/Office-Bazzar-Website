import React from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import ProductDetailClient from '@/components/product/ProductDetailClient';
import { getProductBySlug, getRelatedProducts, getBrands } from '@/lib/db/store';
import { getCanonicalProductImages, getAbsoluteProductImageUrl } from '@/lib/utils/image';
import {
  getProductJsonLd,
  getBreadcrumbJsonLd,
  getCanonicalUrl,
  SITE_CONFIG,
  formatProductSeoTitle,
  formatProductSeoDescription,
} from '@/lib/seo/config';

export const revalidate = 3600; // Hybrid ISR: 1 hour stale fallback with instant on-demand revalidation
export const dynamicParams = true; // Always allow newly published / custom product slugs on-demand

const DUPLICATE_PRODUCT_REDIRECTS: Record<string, string> = {
  'tissue-paper-napkin-1': '/product/tissue-paper-napkin',
  'epson-ecotank-l6160-wi-fi-duplex-multi-function-ink-tank-printer': '/product/epson-ecotank-l6160-ink-tank-printer',
  'epson-ecotank-16160-wi-fi-duplex-multi-function-ink-tank-printer': '/product/epson-ecotank-l6160-ink-tank-printer',
  'lazzo-sanitary-cubes-wonder-clean-flush-mate-kwick-drain-cleaner-ob-hou-2127': '/product/lazzo-sanitary-cubes-drain-cleaner-ob-hou-2127',
};
import JsonLd from '@/components/seo/JsonLd';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (slug === 'kangaro-staplers-hd-10d' || slug === 'kangaro-staplers-hd-10d-1') {
    return {
      title: 'Product Not Found | Office Bazzar',
      robots: { index: false, follow: false },
    };
  }
  if (DUPLICATE_PRODUCT_REDIRECTS[slug]) {
    return {
      alternates: {
        canonical: getCanonicalUrl(DUPLICATE_PRODUCT_REDIRECTS[slug]),
      },
    };
  }
  const product = await getProductBySlug(slug);

  if (!product) {
    return {
      title: 'Product Not Found | Office Bazzar',
      robots: { index: false, follow: false },
    };
  }

  const metaTitle = formatProductSeoTitle(product);
  const metaDescription = formatProductSeoDescription(product);

  const canonicalUrl = getCanonicalUrl(`/product/${product.slug}`);
  const ogImage = getAbsoluteProductImageUrl(product, SITE_CONFIG.url, SITE_CONFIG.defaultOgImage);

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
          url: ogImage,
          secureUrl: ogImage,
          width: 800,
          height: 800,
          alt: product.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description: metaDescription,
      images: [ogImage],
    },
    other: {
      thumbnail: ogImage,
    },
  };
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (slug === 'kangaro-staplers-hd-10d' || slug === 'kangaro-staplers-hd-10d-1') {
    notFound();
  }
  if (DUPLICATE_PRODUCT_REDIRECTS[slug]) {
    permanentRedirect(DUPLICATE_PRODUCT_REDIRECTS[slug]);
  }
  const product = await getProductBySlug(slug);

  if (!product) {
    notFound();
  }

  // If resolved via legacy slug, PID, SKU, ID, or renamed alias, permanently redirect to the canonical /product/<slug> URL
  if (product.slug && product.slug.toLowerCase() !== decodeURIComponent(slug).toLowerCase().trim()) {
    permanentRedirect(`/product/${product.slug}`);
  }

  const [rawRelatedProducts, brands] = await Promise.all([
    getRelatedProducts(product.id, 8).catch(() => []),
    getBrands().catch(() => []),
  ]);

  // Trim heavy detail-only fields from related product cards to keep HTML size compact
  const relatedProducts = rawRelatedProducts.map((p) => ({
    ...p,
    description: '',
    shortDescription: '',
    specifications: {},
    tags: undefined,
    metaTitle: undefined,
    metaDescription: undefined,
    images: p.images && p.images.length > 0 ? [p.images[0]] : [],
  }));

  const brandNameClean = (product.brandName || 'OfficeBazzar').toLowerCase();
  const brand =
    brands.find(
      (b) =>
        (product.brandId && b.id === product.brandId) ||
        (brandNameClean && b.slug.toLowerCase() === brandNameClean.replace(/\s+/g, '-')) ||
        (brandNameClean && b.name.toLowerCase() === brandNameClean)
    ) || null;

  // Authentic Schema.org Product & Breadcrumb Structured Data
  const productJsonLd = getProductJsonLd(product);
  const breadcrumbJsonLd = getBreadcrumbJsonLd([
    { name: 'Home', url: '/' },
    { name: 'Products', url: '/products' },
    { name: product.categoryName || 'Office Supplies', url: `/category/${product.categoryId || 'office-supplies-stationery'}` },
    { name: product.name, url: `/product/${product.slug}` },
  ]);

  // Primary LCP Hero Image Preload (strictly from this product's canonical image)
  const primaryImage = getCanonicalProductImages(product)[0];

  return (
    <main className="min-h-screen bg-[#F5FAF6]">
      <link rel="preload" as="image" href={primaryImage} fetchPriority="high" />
      <JsonLd data={productJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />
      <ProductDetailClient
        product={product}
        relatedProducts={relatedProducts}
        brand={brand}
      />
    </main>
  );
}
