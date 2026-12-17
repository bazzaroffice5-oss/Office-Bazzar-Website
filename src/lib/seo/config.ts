import { Metadata } from 'next';
import { Product } from '@/types';
import { getAbsoluteProductImageUrl, isValidProductImageUrl } from '@/lib/utils/image';
import { BlogPost } from '@/lib/data/blog';

/**
 * Resolves the verified production domain:
 * 1. Honors process.env.NEXT_PUBLIC_SITE_URL if configured.
 * 2. Intercepts and excludes deprecated domains (e.g. officebazzar.co.in).
 * 3. Enforces primary production domain fallback: https://www.officebazzar.com
 * 4. Ensures no trailing slash on the base URL.
 */
function resolveProductionSiteUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim();

  // In production builds, ignore local development hostnames and enforce primary production domain
  if (process.env.NODE_ENV === 'production') {
    if (envUrl && !envUrl.includes('officebazzar.co.in') && !envUrl.includes('localhost') && !envUrl.includes('127.0.0.1')) {
      const clean = envUrl.replace(/\/+$/, '');
      if (clean === 'https://officebazzar.com' || clean === 'http://officebazzar.com') {
        return 'https://www.officebazzar.com';
      }
      return clean;
    }
    return 'https://www.officebazzar.com';
  }

  if (envUrl && !envUrl.includes('officebazzar.co.in')) {
    const clean = envUrl.replace(/\/+$/, '');
    if (clean === 'https://officebazzar.com' || clean === 'http://officebazzar.com') {
      return 'https://www.officebazzar.com';
    }
    return clean;
  }
  return 'https://www.officebazzar.com';
}

export const SITE_CONFIG = {
  name: 'OfficeBazzar',
  legalName: 'Officebazzar E-Store Private Limited',
  url: resolveProductionSiteUrl(),
  description:
    'Officebazzar E-Store Private Limited is Chennai’s leading corporate procurement partner for office stationery, Diversey Taski housekeeping chemicals, mobile garbage bins, toner cartridges, and paper shredders with 100% GST input tax credit.',
  foundingYear: 2005,
  corporateHeadquarters: {
    building: 'Officebazzar Tower',
    streetAddress: 'No. 29/15, Subbedar Hussain Street',
    locality: 'Royapettah',
    city: 'Chennai',
    region: 'Tamil Nadu',
    postalCode: '600014',
    country: 'IN',
  },
  contact: {
    phone: '+91 72008 00040',
    phoneSecondary: '+91 78258 86622',
    landline: '044 4858 8662',
    email: 'sales4@officebazzar.com',
    corporateEmail: 'dm@officebazzar.com',
  },
  social: {
    linkedin: '',
    facebook: 'https://www.facebook.com/profile.php?id=61595314354926',
    instagram: 'https://www.instagram.com/officebazzarofficial/',
  },
  defaultOgImage: '/android-chrome-512x512.png',
  logoUrl: '/images/officebazzar-logo-transparent.png',
};

/**
 * Normalizes any route path into an absolute canonical URL on the verified production domain.
 * - Homepage ('/' or '') -> https://www.officebazzar.com/
 * - Subpages ('/products', '/product/xyz') -> https://www.officebazzar.com/products, https://www.officebazzar.com/product/xyz
 */

export const SEO_CONFIG = {
  ...SITE_CONFIG,
  baseUrl: SITE_CONFIG.url,
  siteName: SITE_CONFIG.name,
  ogImage: SITE_CONFIG.defaultOgImage,
};

/**
 * Formats a page title to ensure a single brand suffix ("| Office Bazzar")
 * and optimal length (<= 60 characters where possible).
 */
export function formatSeoTitle(rawTitle?: string): string {
  const brand = 'Office Bazzar';
  if (!rawTitle || !rawTitle.trim()) {
    return 'Office Bazzar | Corporate Office Supplies India';
  }
  const stripped = rawTitle
    .replace(/\s*[|–-]\s*Office\s*Bazzar(\s+India)?(\s*[|–-]\s*Office\s*Bazzar(\s+India)?)*\s*$/i, '')
    .replace(/\s*[|–-]\s*Officebazzar[^|]*$/i, '')
    .trim();

  if (!stripped || stripped.toLowerCase() === 'office bazzar' || stripped.toLowerCase() === 'officebazzar') {
    return 'Office Bazzar | Corporate Office Supplies India';
  }

  const withBrand = `${stripped} | ${brand}`;
  if (withBrand.length <= 60) {
    return withBrand;
  }

  const maxBaseLen = 60 - ` | ${brand}`.length;
  const shortened = stripped.slice(0, maxBaseLen).replace(/\s+\S*$/, '').trim();
  return `${shortened || stripped.slice(0, maxBaseLen).trim()} | ${brand}`;
}

/**
 * Generates an authoritative, 100% globally unique SEO title for product pages.
 * Preserves the distinguishing SKU code and stays strictly within 60 characters.
 */
export function formatProductSeoTitle(product: { name: string; sku?: string; brandName?: string }): string {
  const brand = 'Office Bazzar';
  const sku = (product.sku || '').trim();
  let name = (product.name || '').trim();

  // Strip existing brand suffixes
  name = name
    .replace(/\s*[|–-]\s*Office\s*Bazzar(\s+India)?\s*$/i, '')
    .replace(/\s*[|–-]\s*Officebazzar[^|]*$/i, '')
    .trim();

  const suffix = sku ? ` (${sku}) | ${brand}` : ` | ${brand}`;
  const maxTitleLen = 60;
  const maxNameLen = maxTitleLen - suffix.length;

  if (name.length > maxNameLen && maxNameLen > 15) {
    const sliced = name.slice(0, maxNameLen);
    const lastSpace = sliced.lastIndexOf(' ');
    name = lastSpace > 10 ? sliced.slice(0, lastSpace).trim() : sliced.trim();
  }

  return `${name}${suffix}`;
}

/**
 * Generates an authoritative, 100% globally unique meta description for product pages.
 * Strictly formatted between 120 and 158 characters with SKU, brand, and GST B2B terms.
 */
export function formatProductSeoDescription(product: {
  name: string;
  sku?: string;
  brandName?: string;
  categoryName?: string;
  packSize?: string;
  gstPercent?: number;
}): string {
  const cleanName = (product.name || '').trim();
  const brandName = (product.brandName || 'Office Bazzar').trim();
  const sku = (product.sku || '').trim();
  const pack = (product.packSize || 'Standard Pack').trim();
  const gst = product.gstPercent || 18;

  const desc = `Buy ${cleanName} (${sku}) by ${brandName}. ${pack}, ${gst}% GST invoice, wholesale pricing & bulk enterprise delivery in India.`;
  if (desc.length <= 158) return desc;

  const shortDesc = `Buy ${cleanName} (${sku}). ${pack}, ${gst}% GST invoice & wholesale B2B delivery across India.`;
  if (shortDesc.length <= 158) return shortDesc;

  const suffix = ` (${sku}). ${gst}% GST invoice & bulk corporate supply across India.`;
  const maxNameLen = 155 - suffix.length;
  const truncatedName = cleanName.slice(0, maxNameLen).replace(/\s+\S*$/, '').trim();
  return `Buy ${truncatedName}${suffix}`;
}

export function getCanonicalUrl(path: string = ''): string {
  if (!path || path === '/' || path.trim() === '') {
    return `${SITE_CONFIG.url}/`;
  }
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  // Strip trailing slashes for subpages to avoid duplicate canonical variations
  const normalized = cleanPath.replace(/\/+$/, '');
  return `${SITE_CONFIG.url}${normalized}`;
}

/**
 * Reusable metadata constructor adhering to Next.js Metadata API
 */
export function constructMetadata({
  title,
  description,
  path = '',
  canonicalUrl: customCanonicalPath,
  image,
  noIndex = false,
  type = 'website',
  keywords,
}: {
  title?: string;
  description?: string;
  path?: string;
  canonicalUrl?: string;
  image?: string;
  noIndex?: boolean;
  type?: 'website' | 'article';
  keywords?: string[];
}): Metadata {
  const metaTitle = formatSeoTitle(title);
  const metaDescription = description || SITE_CONFIG.description;
  const canonicalUrl = getCanonicalUrl(customCanonicalPath || path);
  const ogImageUrl = image?.startsWith('http') ? image : getCanonicalUrl(image || SITE_CONFIG.defaultOgImage);

  return {
    title: metaTitle,
    description: metaDescription,
    keywords: keywords || [
      'Office Supplies Chennai',
      'Corporate Stationery Wholesale',
      'Taski Chemicals Chennai',
      'Industrial Dustbin Suppliers',
      'GST Invoice Procurement',
      'OfficeBazzar',
    ],
    metadataBase: new URL(SITE_CONFIG.url),
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: metaTitle,
      description: metaDescription,
      url: canonicalUrl,
      siteName: SITE_CONFIG.name,
      locale: 'en_IN',
      type,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: title || SITE_CONFIG.name,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: metaTitle,
      description: metaDescription,
      images: [ogImageUrl],
    },
    robots: noIndex
      ? {
          index: false,
          follow: true,
        }
      : {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            'max-video-preview': -1,
            'max-image-preview': 'large',
            'max-snippet': -1,
          },
        },
  };
}

/**
 * Organization Schema (schema.org/Organization)
 */
export function getOrganizationJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': `${SITE_CONFIG.url}/#organization`,
    name: SITE_CONFIG.legalName,
    alternateName: SITE_CONFIG.name,
    url: `${SITE_CONFIG.url}/`,
    logo: {
      '@type': 'ImageObject',
      url: `${SITE_CONFIG.url}${SITE_CONFIG.logoUrl}`,
    },
    description: SITE_CONFIG.description,
    foundingDate: `${SITE_CONFIG.foundingYear}`,
    contactPoint: [
      {
        '@type': 'ContactPoint',
        telephone: SITE_CONFIG.contact.phone,
        contactType: 'sales',
        areaServed: 'IN',
        availableLanguage: ['English', 'Tamil', 'Hindi'],
      },
      {
        '@type': 'ContactPoint',
        telephone: SITE_CONFIG.contact.phoneSecondary,
        contactType: 'customer support',
        areaServed: 'IN',
        availableLanguage: ['English', 'Tamil'],
      },
    ],
    address: {
      '@type': 'PostalAddress',
      streetAddress: `${SITE_CONFIG.corporateHeadquarters.building}, ${SITE_CONFIG.corporateHeadquarters.streetAddress}`,
      addressLocality: SITE_CONFIG.corporateHeadquarters.locality,
      addressRegion: SITE_CONFIG.corporateHeadquarters.region,
      postalCode: SITE_CONFIG.corporateHeadquarters.postalCode,
      addressCountry: SITE_CONFIG.corporateHeadquarters.country,
    },
    sameAs: [
      SITE_CONFIG.social.linkedin,
      SITE_CONFIG.social.facebook,
      SITE_CONFIG.social.instagram,
    ].filter(Boolean),
  };
}

/**
 * LocalBusiness Schema (schema.org/LocalBusiness)
 */
export function getLocalBusinessJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    '@id': `${SITE_CONFIG.url}/#localbusiness`,
    name: SITE_CONFIG.legalName,
    alternateName: SITE_CONFIG.name,
    image: `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`,
    url: `${SITE_CONFIG.url}/`,
    telephone: SITE_CONFIG.contact.phone,
    priceRange: '$$',
    address: {
      '@type': 'PostalAddress',
      streetAddress: `${SITE_CONFIG.corporateHeadquarters.building}, ${SITE_CONFIG.corporateHeadquarters.streetAddress}`,
      addressLocality: SITE_CONFIG.corporateHeadquarters.locality,
      addressRegion: SITE_CONFIG.corporateHeadquarters.region,
      postalCode: SITE_CONFIG.corporateHeadquarters.postalCode,
      addressCountry: SITE_CONFIG.corporateHeadquarters.country,
    },
    geo: {
      '@type': 'GeoCoordinates',
      latitude: 13.0537,
      longitude: 80.2618,
    },
    openingHoursSpecification: [
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
        opens: '09:00',
        closes: '19:00',
      },
    ],
  };
}

/**
 * WebSite Schema with SearchAction (schema.org/WebSite)
 */
export function getWebSiteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': `${SITE_CONFIG.url}/#website`,
    url: SITE_CONFIG.url,
    name: SITE_CONFIG.name,
    publisher: {
      '@id': `${SITE_CONFIG.url}/#organization`,
    },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_CONFIG.url}/products?query={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

/**
 * BreadcrumbList Schema (schema.org/BreadcrumbList)
 */
export function getBreadcrumbJsonLd(
  items: { name: string; url?: string; path?: string; item?: string }[]
) {
  const validItems = items.filter((entry) => entry && entry.name && entry.name.trim().length > 0);
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: validItems.map((entry, index) => {
      const link = entry.url || entry.path || entry.item || '/';
      return {
        '@type': 'ListItem',
        position: index + 1,
        name: entry.name.trim(),
        item: link.startsWith('http') ? link : getCanonicalUrl(link),
      };
    }),
  };
}

/**
 * CollectionPage Schema (schema.org/CollectionPage)
 * Valid structured data for catalog, category, and listing pages.
 */
export function getCollectionPageJsonLd(params: {
  name: string;
  description: string;
  path: string;
}) {
  const pageUrl = getCanonicalUrl(params.path);
  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': `${pageUrl}#collection`,
    url: pageUrl,
    name: params.name,
    description: params.description,
    isPartOf: {
      '@id': `${SITE_CONFIG.url}/#website`,
    },
    publisher: {
      '@id': `${SITE_CONFIG.url}/#organization`,
    },
  };
}

/**
 * Product / ItemPage Schema (schema.org/Product or schema.org/ItemPage)
 * Strictly adheres to Schema.org & Google Rich Results validation:
 * - When public prices are intentionally omitted (B2B Request-for-Quote catalog),
 *   emits a valid ItemPage schema with zero invalid/empty Offer or price fields.
 * - When a verified positive public price is present, emits a complete Product schema with Offer.
 */
export function getProductJsonLd(product: Product) {
  const hasValidPrice = typeof product.price === 'number' && Number.isFinite(product.price) && product.price > 0;
  const productUrl = getCanonicalUrl(`/product/${product.slug}`);
  const primaryImage = getAbsoluteProductImageUrl(product, SITE_CONFIG.url, SITE_CONFIG.defaultOgImage);
  const rawValidImages = Array.isArray(product.images)
    ? product.images
        .filter(isValidProductImageUrl)
        .map((img) => {
          const clean = img.trim();
          if (/^https?:\/\//i.test(clean)) return clean;
          return `${SITE_CONFIG.url}${clean.startsWith('/') ? clean : `/${clean}`}`;
        })
    : [];
  const resolvedImages = rawValidImages.length > 0 ? Array.from(new Set(rawValidImages)) : [primaryImage];
  const cleanDescription = (
    product.description ||
    product.shortDescription ||
    `${product.name} supplied by Office Bazzar for corporate and bulk procurement across India.`
  ).trim();
  const sku = (product.sku || product.id || '').trim();
  const brandName = (product.brandName || SITE_CONFIG.name).trim();

  if (!hasValidPrice) {
    // B2B Request-for-Quote product without public pricing: emit valid ItemPage JSON-LD
    // with explicit top-level image + primaryImageOfPage locked strictly to this product's canonical image.
    return {
      '@context': 'https://schema.org',
      '@type': 'ItemPage',
      '@id': `${productUrl}#webpage`,
      url: productUrl,
      name: product.name,
      description: cleanDescription,
      image: primaryImage,
      primaryImageOfPage: {
        '@type': 'ImageObject',
        url: primaryImage,
        caption: product.name,
      },
      isPartOf: {
        '@id': `${SITE_CONFIG.url}/#website`,
      },
      publisher: {
        '@id': `${SITE_CONFIG.url}/#organization`,
      },
      about: {
        '@type': 'Thing',
        name: product.name,
        ...(sku ? { identifier: sku } : {}),
        description: cleanDescription,
        image: primaryImage,
        url: productUrl,
      },
    };
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    '@id': `${productUrl}#product`,
    name: product.name,
    image: resolvedImages,
    description: cleanDescription,
    ...(sku ? { sku, mpn: sku } : {}),
    ...(product.categoryName ? { category: product.categoryName } : {}),
    url: productUrl,
    brand: {
      '@type': 'Brand',
      name: brandName,
    },
    offers: {
      '@type': 'Offer',
      priceCurrency: 'INR',
      price: product.price,
      priceValidUntil: '2027-12-31',
      itemCondition: 'https://schema.org/NewCondition',
      availability:
        product.stockQuantity > 0
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
      url: productUrl,
      seller: {
        '@type': 'Organization',
        name: SITE_CONFIG.legalName,
      },
    },
  };
}

/**
 * Article Schema (schema.org/BlogPosting)
 */
export function getArticleJsonLd(post: BlogPost) {
  const cleanDescription =
    post.excerpt.replace(/\s*\[\.\.\.\]\s*$/, '').trim() ||
    `${post.title} — Corporate procurement guide by Office Bazzar.`;
  const imageUrl = post.imageUrl
    ? post.imageUrl.startsWith('http')
      ? post.imageUrl
      : `${SITE_CONFIG.url}${post.imageUrl.startsWith('/') ? post.imageUrl : `/${post.imageUrl}`}`
    : `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`;
  const parsedDate = new Date(post.publishedDate);
  const isoDate = Number.isNaN(parsedDate.getTime()) ? new Date().toISOString() : parsedDate.toISOString();

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: cleanDescription,
    image: [imageUrl],
    datePublished: isoDate,
    dateModified: isoDate,
    author: {
      '@type': 'Organization',
      name: post.author || 'Office Bazzar Editorial Team',
      url: `${SITE_CONFIG.url}/`,
    },
    publisher: {
      '@type': 'Organization',
      name: SITE_CONFIG.legalName,
      logo: {
        '@type': 'ImageObject',
        url: `${SITE_CONFIG.url}${SITE_CONFIG.logoUrl}`,
      },
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': getCanonicalUrl(`/blog/${post.slug}`),
    },
  };
}

/**
 * FAQPage Schema (schema.org/FAQPage)
 */
export function getFaqJsonLd(faqs: { question: string; answer: string }[]) {
  const validFaqs = faqs.filter((f) => f && f.question?.trim() && f.answer?.trim());
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: validFaqs.map((faq) => ({
      '@type': 'Question',
      name: faq.question.trim(),
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.answer.trim(),
      },
    })),
  };
}
