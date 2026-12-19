import React from 'react';
import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import HeroSection from '@/components/home/HeroSection';
import CategoriesSection from '@/components/home/CategoriesSection';
import { SITE_CONFIG, getLocalBusinessJsonLd } from '@/lib/seo/config';
import JsonLd from '@/components/seo/JsonLd';
import { getCategories, CATEGORIES } from '@/lib/db/store';
import { getBlogPosts, normalizeBlogSlugCandidate } from '@/lib/keystatic/reader';

const OurBrandsSection = dynamic(() => import('@/components/home/OurBrandsSection'));
const ProcessTimelineSection = dynamic(() => import('@/components/home/ProcessTimelineSection'));
const ProcurementBenefitsSection = dynamic(() => import('@/components/home/ProcurementBenefitsSection'));
const AboutSummarySection = dynamic(() => import('@/components/home/AboutSummarySection'));
const HomeBlogSection = dynamic(() => import('@/components/home/HomeBlogSection'));
const HomeFaqSection = dynamic(() => import('@/components/home/HomeFaqSection'));

const HOMEPAGE_TITLE = 'Office Bazzar | Corporate Office Supplies India';

export const revalidate = 3600; // Hybrid ISR: 1-hour edge cache with instant on-demand revalidation on admin updates
const HOMEPAGE_DESCRIPTION =
  'Office Bazzar provides office stationery, housekeeping and hygiene products, printer consumables and packaging supplies for businesses across India. Explore corporate and bulk procurement solutions.';
const HOMEPAGE_CANONICAL = `${SITE_CONFIG.url}/`;

export const metadata: Metadata = {
  title: {
    absolute: HOMEPAGE_TITLE,
  },
  description: HOMEPAGE_DESCRIPTION,
  alternates: {
    canonical: HOMEPAGE_CANONICAL,
  },
  openGraph: {
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    url: HOMEPAGE_CANONICAL,
    siteName: SITE_CONFIG.name,
    locale: 'en_IN',
    type: 'website',
    images: [
      {
        url: `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`,
        width: 1200,
        height: 630,
        alt: HOMEPAGE_TITLE,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: HOMEPAGE_TITLE,
    description: HOMEPAGE_DESCRIPTION,
    images: [`${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`],
  },
};

export default async function HomePage() {
  const [rawCategories, blogResult] = await Promise.all([
    getCategories().catch(() => CATEGORIES),
    getBlogPosts({ perPage: 3, includeDrafts: false }).catch(() => ({
      posts: [],
      totalPages: 1,
      totalPosts: 0,
    })),
  ]);
  const rawLatestBlogPosts = blogResult.posts;

  // Strip nested subcategories from homepage category cards to keep inline HTML compact
  const categories = rawCategories.map((c) => ({
    ...c,
    subcategories: [],
  }));

  // Pass only lean preview fields to the client component (omit full blog AST content & SEO metadata from homepage HTML)
  const latestBlogPosts = rawLatestBlogPosts
    .map((post) => {
      const canonicalSlug = normalizeBlogSlugCandidate(post.slug) || post.slug;
      return {
        id: post.id,
        slug: canonicalSlug,
        title: post.title,
        category: post.category,
        excerpt: post.excerpt,
        publishedDate: post.publishedDate,
        readTime: post.readTime,
        imageUrl: post.imageUrl,
      };
    })
    .filter((post) => Boolean(post.slug));

  return (
    <main className="min-h-screen bg-white overflow-x-clip">
      <JsonLd data={getLocalBusinessJsonLd()} id="local-business-schema-home" />
      {/* 1. Hero Section + Trust Highlights Bar */}
      <HeroSection />

      {/* 2. Workplace Procurement Categories (4 Categories with View Products) */}
      <CategoriesSection categories={categories} />

      {/* 3. Our Brands (Continuous Scrolling Enterprise & In-House Hi-Clean Marquee) */}
      <OurBrandsSection />

      {/* 4. Process Oriented Timeline (Animated Procurement Workflow) */}
      <ProcessTimelineSection />

      {/* 5–8. Secondary Desktop Sections (Hidden on phones < 768px for focused mobile UX; kept in DOM for SEO & desktop) */}
      <div className="hidden md:block">
        {/* 5. Enterprise Procurement Benefits */}
        <ProcurementBenefitsSection />

        {/* 6. About OfficeBazzar Summary & Logistics Facility */}
        <AboutSummarySection />

        {/* 7. Genuine Workplace Insights & Blog Articles */}
        <HomeBlogSection posts={latestBlogPosts} />

        {/* 8. Frequently Asked Questions (FAQ Accordion) */}
        <HomeFaqSection defaultOpen={false} />
      </div>
    </main>
  );
}
