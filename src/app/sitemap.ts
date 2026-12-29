import { MetadataRoute } from 'next';
import { getCategories, getProducts } from '@/lib/db/store';
import { getBlogPosts } from '@/lib/keystatic/reader';
import { getCanonicalUrl, SITE_CONFIG } from '@/lib/seo/config';
import { getAbsoluteProductImageUrl, isValidProductImageUrl } from '@/lib/utils/image';

// Verified catalogue and website update timestamp
const LATEST_UPDATE_DATE = new Date('2026-12-04T00:00:00.000Z');
export const revalidate = 3600;

// Bounded in-memory last-known-good sitemap snapshot (1 entry, 10-minute TTL)
const SITEMAP_SNAPSHOT_TTL_MS = 10 * 60 * 1000;
let lastKnownGoodSitemap: { entries: MetadataRoute.Sitemap; savedAt: number; productCount: number } | null = null;

const EXCLUDED_OR_REDIRECTED_SLUGS = new Set<string>([
  'kangaro-staplers-hd-10d',
  'kangaro-staplers-hd-10d-1',
  'tissue-paper-napkin-1',
  'epson-ecotank-l6160-printer',
  'epson-ecotank-l6160-wi-fi-duplex-multi-function-ink-tank-printer',
  'epson-ecotank-16160-wi-fi-duplex-multi-function-ink-tank-printer',
  'lazzo-sanitary-cubes-wonder-clean-flush-mate-kwick-drain-cleaner-ob-hou-2127',
]);

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // 1. Core Public Static & Commercial Landing Pages
  const staticPages = [
    { path: '', changeFrequency: 'daily' as const, priority: 1.0 },
    { path: '/products', changeFrequency: 'daily' as const, priority: 0.9 },
    { path: '/categories', changeFrequency: 'weekly' as const, priority: 0.85 },
    { path: '/blog', changeFrequency: 'weekly' as const, priority: 0.85 },
    { path: '/about', changeFrequency: 'monthly' as const, priority: 0.75 },
    { path: '/bulk-orders', changeFrequency: 'monthly' as const, priority: 0.8 },
    { path: '/request-quote', changeFrequency: 'weekly' as const, priority: 0.8 },
    { path: '/contact', changeFrequency: 'monthly' as const, priority: 0.7 },
    { path: '/faq', changeFrequency: 'monthly' as const, priority: 0.7 },
    { path: '/careers', changeFrequency: 'monthly' as const, priority: 0.65 },
    { path: '/shipping-policy', changeFrequency: 'yearly' as const, priority: 0.5 },
    { path: '/returns-refunds', changeFrequency: 'yearly' as const, priority: 0.5 },
    { path: '/cancellation-policy', changeFrequency: 'yearly' as const, priority: 0.5 },
    { path: '/terms', changeFrequency: 'yearly' as const, priority: 0.5 },
    { path: '/privacy-policy', changeFrequency: 'yearly' as const, priority: 0.5 },
  ];

  const staticRoutes: MetadataRoute.Sitemap = staticPages.map((page) => ({
    url: getCanonicalUrl(page.path),
    lastModified: LATEST_UPDATE_DATE,
    changeFrequency: page.changeFrequency,
    priority: page.priority,
  }));

  try {
    // 2. Main Categories (Canonical URLs only — no ?sub=... query-param URLs)
    const categories = await getCategories();
    const categoryRoutes: MetadataRoute.Sitemap = [];
    const seenCategorySlugs = new Set<string>();

    for (const cat of categories) {
      const cleanSlug = (cat?.slug || '').trim().toLowerCase();
      if (!cleanSlug || seenCategorySlugs.has(cleanSlug)) continue;
      seenCategorySlugs.add(cleanSlug);
      categoryRoutes.push({
        url: getCanonicalUrl(`/category/${cleanSlug}`),
        lastModified: LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: 0.85,
      });
    }

    // 3. Published Product Detail Pages (Canonical: /product/${slug})
    const { products } = await getProducts({ limit: 5000 });
    const seenSlugs = new Set<string>(EXCLUDED_OR_REDIRECTED_SLUGS);
    const productRoutes: MetadataRoute.Sitemap = [];
    for (const prod of products) {
      const cleanSlug = (prod?.slug || '').trim().toLowerCase();
      if (!cleanSlug || prod.isActive === false || seenSlugs.has(cleanSlug)) continue;
      seenSlugs.add(cleanSlug);

      const updated = prod.updatedAt ? new Date(prod.updatedAt) : LATEST_UPDATE_DATE;
      const hasOwnImage =
        (Array.isArray(prod.images) && prod.images.some(isValidProductImageUrl)) ||
        isValidProductImageUrl((prod as any).image) ||
        isValidProductImageUrl((prod as any).imageUrl);
      const canonicalImage = hasOwnImage
        ? getAbsoluteProductImageUrl(prod, SITE_CONFIG.url)
        : undefined;

      productRoutes.push({
        url: getCanonicalUrl(`/product/${cleanSlug}`),
        lastModified: !isNaN(updated.getTime()) ? updated : LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: prod.featured ? 0.9 : 0.8,
        ...(canonicalImage ? { images: [canonicalImage] } : {}),
      });
    }

    // 4. Published Blog Posts (Canonical: /blog/${slug})
    const { posts: blogPosts } = await getBlogPosts({ perPage: 1000, includeDrafts: false });
    const seenBlogSlugs = new Set<string>();
    const blogRoutes: MetadataRoute.Sitemap = [];
    for (const post of blogPosts) {
      const cleanSlug = (post?.slug || '').trim().toLowerCase();
      if (!cleanSlug || post.status !== 'published' || seenBlogSlugs.has(cleanSlug)) continue;
      seenBlogSlugs.add(cleanSlug);

      const modDate = new Date(post.modifiedIsoDate || post.publishedIsoDate);
      blogRoutes.push({
        url: getCanonicalUrl(`/blog/${cleanSlug}`),
        lastModified: !isNaN(modDate.getTime()) ? modDate : LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: 0.75,
      });
    }

    // If live product fetch degraded dramatically while a fresh last-known-good snapshot exists, serve snapshot
    const now = Date.now();
    if (
      lastKnownGoodSitemap &&
      now - lastKnownGoodSitemap.savedAt < SITEMAP_SNAPSHOT_TTL_MS &&
      lastKnownGoodSitemap.productCount >= 1000 &&
      productRoutes.length < Math.floor(lastKnownGoodSitemap.productCount * 0.85)
    ) {
      return lastKnownGoodSitemap.entries;
    }

    const combined = [...staticRoutes, ...categoryRoutes, ...productRoutes, ...blogRoutes];
    combined.sort((a, b) => a.url.localeCompare(b.url));

    if (productRoutes.length > 0) {
      lastKnownGoodSitemap = {
        entries: combined,
        savedAt: now,
        productCount: productRoutes.length,
      };
    }

    return combined;
  } catch {
    if (
      lastKnownGoodSitemap &&
      Date.now() - lastKnownGoodSitemap.savedAt < SITEMAP_SNAPSHOT_TTL_MS
    ) {
      return lastKnownGoodSitemap.entries;
    }
    return [...staticRoutes].sort((a, b) => a.url.localeCompare(b.url));
  }
}
