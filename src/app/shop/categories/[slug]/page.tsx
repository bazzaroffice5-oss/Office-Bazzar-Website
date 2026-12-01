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
      title: 'Shop Category Not Found',
      description: 'The requested corporate supply category could not be found.',
      path: `/shop/categories/${slug}`,
      noIndex: true,
    });
  }

  return constructMetadata({
    title: `Shop ${category.name} Supplies`,
    description: `Browse corporate ${category.name} items in the Office Bazzar shop directory with bulk B2B quotation support across India.`,
    path: `/shop/categories/${category.slug}`,
    canonicalUrl: `/category/${category.slug}`,
    noIndex: true,
  });
}

export default CategoryPage;
