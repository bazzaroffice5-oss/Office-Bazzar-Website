import React from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import {
  Calendar,
  Clock,
  Tag,
  ArrowRight,
  Package,
  Share2,
  BookOpen,
} from 'lucide-react';
import {
  getCanonicalUrl,
  SITE_CONFIG,
  formatSeoTitle,
  getBreadcrumbJsonLd,
} from '@/lib/seo/config';
import JsonLd from '@/components/seo/JsonLd';
import { DocumentRenderer } from '@keystatic/core/renderer';
import {
  getBlogPostBySlug,
  getBlogPosts,
  KeystaticBlogPost,
} from '@/lib/keystatic/reader';

export const dynamic = 'force-dynamic'; // Always resolve live Cloudinary/durable + Keystatic posts without build-time static 404s
export const revalidate = 0;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);

  if (!post || post.status !== 'published') {
    return {
      title: 'Article Not Found | OfficeBazzar',
      robots: { index: false, follow: false },
    };
  }

  const metaTitle = formatSeoTitle(post.seo?.title || post.title);
  const metaDescription =
    post.seo?.description || post.excerpt.replace(/\s*\[\.\.\.\]\s*$/, '').trim();
  const canonicalUrl = post.seo?.canonical || getCanonicalUrl(`/blog/${post.slug}`);
  const ogImageUrl = post.seo?.ogImage || (post.imageUrl.startsWith('http')
    ? post.imageUrl
    : `${SITE_CONFIG.url}${post.imageUrl}`);

  return {
    title: metaTitle,
    description: metaDescription,
    alternates: {
      canonical: canonicalUrl,
    },
    openGraph: {
      title: post.seo?.ogTitle || metaTitle,
      description: post.seo?.ogDescription || metaDescription,
      url: canonicalUrl,
      siteName: SITE_CONFIG.name,
      locale: 'en_IN',
      type: 'article',
      publishedTime: post.publishedIsoDate,
      modifiedTime: post.modifiedIsoDate,
      authors: [post.author || 'Office Bazzar Editorial Team'],
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: post.imageAlt || post.title,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: post.seo?.ogTitle || metaTitle,
      description: post.seo?.ogDescription || metaDescription,
      images: [ogImageUrl],
    },
    robots: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  };
}

/**
 * Generate Article / BlogPosting schema for search engine rich results.
 */
function getUnifiedArticleJsonLd(post: KeystaticBlogPost) {
  const imageUrl = post.imageUrl
    ? post.imageUrl.startsWith('http')
      ? post.imageUrl
      : `${SITE_CONFIG.url}${post.imageUrl.startsWith('/') ? post.imageUrl : `/${post.imageUrl}`}`
    : `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`;
  const cleanDescription =
    (post.excerpt || '').replace(/\s*\[\.\.\.\]\s*$/, '').trim() ||
    `${post.title} — Corporate procurement guide by Office Bazzar.`;

  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    description: cleanDescription,
    image: [imageUrl],
    datePublished: post.publishedIsoDate,
    dateModified: post.modifiedIsoDate || post.publishedIsoDate,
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

export default async function BlogDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);

  if (!post || post.status !== 'published') {
    notFound();
  }

  // If resolved via an older, case-variant, category-prefixed, or normalized slug, redirect cleanly to canonical /blog/<slug>
  if (post.slug && post.slug !== slug) {
    permanentRedirect(`/blog/${post.slug}`);
  }

  // Fetch related articles
  const { posts: allPosts } = await getBlogPosts({ perPage: 4 });
  const relatedPosts = allPosts.filter((p) => p.slug !== post.slug).slice(0, 3);

  // Structured Data
  const articleJsonLd = getUnifiedArticleJsonLd(post);
  const breadcrumbJsonLd = getBreadcrumbJsonLd([
    { name: 'Home', url: '/' },
    { name: 'Blog', url: '/blog' },
    { name: post.title, url: `/blog/${post.slug}` },
  ]);

  // Contextual procurement internal links based on article tags / category
  const lowerCat = post.category.toLowerCase();
  const lowerSlug = post.slug.toLowerCase();

  let relatedCategoryLink = {
    name: 'Office Stationery & Desk Supplies',
    href: '/category/office-stationery',
    desc: 'Explore bulk copy paper, filing folders, ballpoint pens, and desktop essentials with GST invoices.',
  };

  if (
    lowerCat.includes('hygiene') ||
    lowerCat.includes('housekeeping') ||
    lowerSlug.includes('dustbin') ||
    lowerSlug.includes('clean')
  ) {
    relatedCategoryLink = {
      name: 'Housekeeping & Facility Supplies',
      href: '/category/housekeeping-hygiene',
      desc: 'Buy Diversey Taski chemicals, industrial dustbins, and facility sanitation tools wholesale.',
    };
  } else if (
    lowerCat.includes('print') ||
    lowerCat.includes('tech') ||
    lowerSlug.includes('toner') ||
    lowerSlug.includes('cartridge')
  ) {
    relatedCategoryLink = {
      name: 'Printers & Imaging Consumables',
      href: '/category/printers-technology',
      desc: 'Shop original HP/Canon laser toner cartridges, label tapes, and barcode ribbons.',
    };
  } else if (
    lowerCat.includes('pack') ||
    lowerSlug.includes('box') ||
    lowerSlug.includes('tape')
  ) {
    relatedCategoryLink = {
      name: 'Packaging & Warehouse Dispatch Supplies',
      href: '/category/packaging-supplies',
      desc: 'Procure heavy-duty BOPP packing tapes, corrugated boxes, and stretch film wraps.',
    };
  }

  const shareUrl = getCanonicalUrl(`/blog/${post.slug}`);

  return (
    <main className="min-h-screen bg-white py-8 sm:py-12">
      <JsonLd data={articleJsonLd} />
      <JsonLd data={breadcrumbJsonLd} />

      <article className="w-full max-w-4xl mx-auto px-4 sm:px-6">
        {/* Breadcrumb Navigation */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center space-x-2 text-xs text-slate-500 mb-6 font-medium"
        >
          <Link href="/" className="hover:text-[#004b87] transition-colors">
            Home
          </Link>
          <span>/</span>
          <Link href="/blog" className="hover:text-[#004b87] transition-colors">
            Blog
          </Link>
          <span>/</span>
          <span className="text-slate-900 font-bold truncate max-w-[280px] sm:max-w-md">
            {post.title}
          </span>
        </nav>

        {/* Header Section */}
        <header className="space-y-3 mb-6">
          <span className="inline-block px-3 py-1 bg-emerald-50 text-[#16a34a] border border-emerald-200 rounded-md text-xs font-semibold">
            {post.category}
          </span>
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-slate-900 tracking-tight leading-snug">
            {post.title}
          </h1>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-500 pt-1">
            <span className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-slate-400" />
              {post.publishedDate}
            </span>
            <span>•</span>
            <span className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              {post.readTime}
            </span>
            <span>•</span>
            <span>By {post.author}</span>
          </div>
        </header>

        {/* Hero Featured Image */}
        <div className="relative w-full aspect-[16/9] rounded-2xl overflow-hidden border border-slate-200 mb-8 shadow-xs">
          <Image
            src={post.imageUrl}
            alt={post.imageAlt || post.title}
            fill
            priority
            quality={95}
            className="object-cover"
            sizes="(max-width: 896px) 100vw, 896px"
          />
        </div>

        {/* Article Content Rendered via Sanitized Semantic HTML or Keystatic DocumentRenderer */}
        <div
          className="prose prose-slate max-w-none text-sm sm:text-base text-slate-700 leading-relaxed border-b border-slate-200 pb-10
            [&_h2]:text-xl sm:[&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-slate-900 [&_h2]:mt-8 [&_h2]:mb-3
            [&_h3]:text-lg sm:[&_h3]:text-xl [&_h3]:font-semibold [&_h3]:text-slate-900 [&_h3]:mt-6 [&_h3]:mb-2
            [&_p]:leading-relaxed [&_p]:mb-4
            [&_strong]:font-semibold [&_strong]:text-slate-900
            [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-4 [&_ul>li]:mb-1.5
            [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-4 [&_ol>li]:mb-1.5
            [&_blockquote]:border-l-4 [&_blockquote]:border-[#004b87] [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-slate-600 [&_blockquote]:my-4
            [&_a]:text-[#004b87] [&_a]:underline [&_a]:decoration-[#004b87]/50 [&_a]:underline-offset-2 [&_a]:font-medium hover:[&_a]:text-[#ea580c] hover:[&_a]:decoration-[#ea580c]
            [&_img]:rounded-xl [&_img]:border [&_img]:border-slate-200 [&_img]:my-4
            [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:p-2 [&_th]:text-left [&_td]:border [&_td]:border-slate-200 [&_td]:p-2"
        >
          {post.htmlContent ? (
            <div dangerouslySetInnerHTML={{ __html: post.htmlContent }} />
          ) : Array.isArray(post.content) ? (
            <DocumentRenderer document={post.content} />
          ) : (
            <p className="leading-relaxed">{post.excerpt}</p>
          )}
        </div>

        {/* Tags */}
        {post.tags && post.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-6 mb-8">
            <span className="text-xs font-medium text-slate-500 flex items-center gap-1 mr-2">
              <Tag className="w-3.5 h-3.5" />
              Tags:
            </span>
            {post.tags.map((t) => (
              <span
                key={t}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-md text-xs font-medium transition-colors"
              >
                #{t}
              </span>
            ))}
          </div>
        )}

        {/* Contextual Commercial Linking: Relevant Procurement Category */}
        <section className="mb-10 p-5 rounded-2xl bg-slate-50 border border-slate-200/90 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#004b87]">
              <Package className="w-3.5 h-3.5" />
              <span>Related Procurement Supplies</span>
            </div>
            <h2 className="text-sm sm:text-base font-semibold text-slate-900">
              {relatedCategoryLink.name}
            </h2>
            <p className="text-xs text-slate-600 max-w-lg">
              {relatedCategoryLink.desc}
            </p>
          </div>
          <Link
            href={relatedCategoryLink.href}
            className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#004b87] hover:bg-[#003866] text-white text-xs font-semibold shadow-xs transition-colors"
          >
            <span>View Catalogue</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </section>

        {/* Social Share Strip */}
        <div className="py-4 border-y border-slate-100 mb-10 flex items-center justify-between text-xs text-slate-500">
          <div className="flex items-center gap-2 font-medium">
            <Share2 className="w-4 h-4 text-slate-400" />
            <span>Share this guide:</span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(
                post.title + ' ' + shareUrl
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 rounded-lg font-medium transition-colors"
            >
              WhatsApp
            </a>
            <a
              href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(
                shareUrl
              )}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1 bg-blue-50 text-blue-700 hover:bg-blue-100 rounded-lg font-medium transition-colors"
            >
              LinkedIn
            </a>
            <a
              href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(
                post.title
              )}&url=${encodeURIComponent(shareUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg font-medium transition-colors"
            >
              X (Twitter)
            </a>
          </div>
        </div>

        {/* Related Articles */}
        {relatedPosts.length > 0 && (
          <section className="pt-8 border-t border-slate-200">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-[#004b87]" />
                More Procurement Guides
              </h2>
              <Link
                href="/blog"
                className="text-xs font-semibold text-[#16a34a] hover:text-[#15803d]"
              >
                View All
              </Link>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5">
              {relatedPosts.map((rel) => (
                <Link
                  key={rel.id}
                  href={`/blog/${rel.slug}`}
                  className="group block p-4 rounded-xl border border-slate-200/80 hover:border-slate-300 hover:shadow-xs transition-all"
                >
                  <span className="text-[11px] font-semibold text-[#16a34a]">
                    {rel.category}
                  </span>
                  <h3 className="text-sm font-semibold text-slate-900 group-hover:text-[#004b87] transition-colors mt-1 line-clamp-2">
                    {rel.title}
                  </h3>
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                    {rel.excerpt}
                  </p>
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Popular Supply Categories Internal Discovery Links */}
        <section className="mt-10 pt-6 border-t border-slate-200">
          <h2 className="text-sm font-bold text-slate-900 mb-3">
            Explore Popular Corporate Supply Categories
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href="/category/office-stationery"
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#004b87] text-slate-700 hover:text-white font-medium transition-colors"
            >
              Office Stationery
            </Link>
            <Link
              href="/category/housekeeping-hygiene"
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#004b87] text-slate-700 hover:text-white font-medium transition-colors"
            >
              Housekeeping &amp; Hygiene
            </Link>
            <Link
              href="/category/printers-technology"
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#004b87] text-slate-700 hover:text-white font-medium transition-colors"
            >
              Printers &amp; Technology
            </Link>
            <Link
              href="/category/packaging-supplies"
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-[#004b87] text-slate-700 hover:text-white font-medium transition-colors"
            >
              Packaging Supplies
            </Link>
            <Link
              href="/products"
              className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-[#16a34a] text-[#15803d] hover:text-white font-semibold transition-colors"
            >
              Browse All Products
            </Link>
          </div>
        </section>
      </article>
    </main>
  );
}
