import React from 'react';
import CategoryPage from '@/app/category/[slug]/page';
import { getCategoryBySlug } from '@/lib/db/store';
import { constructMetadata } from '@/lib/seo/config';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const category = await getCategoryBySlug(slug);

  if (!category) {
    return constructMetadata({
      title: 'Category Catalogue Not Found',
      description: 'The requested category product catalogue could not be found.',
      path: `/shop/categories/${slug}/products`,
      noIndex: true,
    });
  }

  return constructMetadata({
    title: `${category.name} Full Catalogue`,
    description: `Explore the complete ${category.name} product listing for institutional and corporate procurement at Office Bazzar India.`,
    path: `/shop/categories/${category.slug}/products`,
    canonicalUrl: `/category/${category.slug}`,
    noIndex: true,
  });
}

export default async function CategoryProductsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ sub?: string; query?: string; brand?: string; view?: string }>;
}) {
  const resolvedSearchParams = searchParams ? await searchParams : {};
  return (
    <CategoryPage
      params={params}
      searchParams={Promise.resolve({ ...resolvedSearchParams, view: 'all' })}
    />
  );
}
