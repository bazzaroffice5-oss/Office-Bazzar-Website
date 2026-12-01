import AllCategoriesPage from '@/app/categories/page';
import { constructMetadata } from '@/lib/seo/config';

export const metadata = constructMetadata({
  title: 'Browse Office Supply Categories',
  description:
    'Navigate Office Bazzar product categories including corporate stationery, housekeeping supplies, printer consumables, and packaging materials.',
  path: '/category',
  canonicalUrl: '/categories',
  noIndex: true,
});

export default AllCategoriesPage;
