import { MetadataRoute } from 'next';
import { getCategories, getProducts } from '@/lib/db/store';
import { getBlogPosts } from '@/lib/keystatic/reader';
import { getCanonicalUrl, SITE_CONFIG } from '@/lib/seo/config';
import { getAbsoluteProductImageUrl, isValidProductImageUrl } from '@/lib/utils/image';

// Verified catalogue and website update timestamp
const LATEST_UPDATE_DATE = new Date('2026-12-04T00:00:00.000Z');
export const revalidate = 3600;

const EXCLUDED_OR_REDIRECTED_SLUGS = new Set<string>([
  'kangaro-staplers-hd-10d',
  'kangaro-staplers-hd-10d-1',
  'tissue-paper-napkin-1',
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

  // 2. Main Categories & All Valid Subcategory Landing URLs
  const categories = await getCategories();
  const categoryRoutes: MetadataRoute.Sitemap = [];
  const seenCategoryUrls = new Set<string>();

  for (const cat of categories) {
    if (!cat?.slug) continue;
    const catUrl = getCanonicalUrl(`/category/${cat.slug}`);
    if (!seenCategoryUrls.has(catUrl)) {
      seenCategoryUrls.add(catUrl);
      categoryRoutes.push({
        url: catUrl,
        lastModified: LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: 0.85,
      });
    }

    if (Array.isArray(cat.subcategories)) {
      for (const sub of cat.subcategories) {
        if (!sub?.slug) continue;
        const subUrl = getCanonicalUrl(`/category/${cat.slug}?sub=${encodeURIComponent(sub.slug)}`);
        if (!seenCategoryUrls.has(subUrl)) {
          seenCategoryUrls.add(subUrl);
          categoryRoutes.push({
            url: subUrl,
            lastModified: LATEST_UPDATE_DATE,
            changeFrequency: 'weekly' as const,
            priority: 0.75,
          });
        }
      }
    }
  }

  // 3. Published Product Detail Pages (Canonical: /product/${slug})
  const { products } = await getProducts({ limit: 5000 });
  const seenSlugs = new Set<string>(EXCLUDED_OR_REDIRECTED_SLUGS);
  const productRoutes: MetadataRoute.Sitemap = products
    .filter((prod) => {
      if (!prod?.slug || prod.isActive === false || seenSlugs.has(prod.slug)) return false;
      seenSlugs.add(prod.slug);
      return true;
    })
    .map((prod) => {
      const updated = prod.updatedAt ? new Date(prod.updatedAt) : LATEST_UPDATE_DATE;
      const hasOwnImage =
        (Array.isArray(prod.images) && prod.images.some(isValidProductImageUrl)) ||
        isValidProductImageUrl((prod as any).image) ||
        isValidProductImageUrl((prod as any).imageUrl);
      const canonicalImage = hasOwnImage
        ? getAbsoluteProductImageUrl(prod, SITE_CONFIG.url)
        : undefined;
      return {
        url: getCanonicalUrl(`/product/${prod.slug}`),
        lastModified: !isNaN(updated.getTime()) ? updated : LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: prod.featured ? 0.9 : 0.8,
        ...(canonicalImage ? { images: [canonicalImage] } : {}),
      };
    });

  // 4. Published Blog Posts (Canonical: /blog/${slug})
  const { posts: blogPosts } = await getBlogPosts({ perPage: 1000, includeDrafts: false });
  const seenBlogSlugs = new Set<string>();
  const blogRoutes: MetadataRoute.Sitemap = blogPosts
    .filter((post) => {
      if (!post?.slug || post.status !== 'published' || seenBlogSlugs.has(post.slug)) return false;
      seenBlogSlugs.add(post.slug);
      return true;
    })
    .map((post) => {
      const modDate = new Date(post.modifiedIsoDate || post.publishedIsoDate);
      return {
        url: getCanonicalUrl(`/blog/${post.slug}`),
        lastModified: !isNaN(modDate.getTime()) ? modDate : LATEST_UPDATE_DATE,
        changeFrequency: 'weekly' as const,
        priority: 0.75,
      };
    });

  return [...staticRoutes, ...categoryRoutes, ...productRoutes, ...blogRoutes];
}
