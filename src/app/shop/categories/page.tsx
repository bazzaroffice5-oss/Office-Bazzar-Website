import AllCategoriesPage from '@/app/categories/page';
import { constructMetadata } from '@/lib/seo/config';

export const metadata = constructMetadata({
  title: 'Shop Corporate Supply Categories',
  description:
    'Shop institutional workplace supply categories at Office Bazzar across stationery, hygiene chemicals, technology consumables, and packaging.',
  path: '/shop/categories',
  canonicalUrl: '/categories',
  noIndex: true,
});

export default AllCategoriesPage;
