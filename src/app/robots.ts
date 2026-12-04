import { MetadataRoute } from 'next';
import { SITE_CONFIG } from '@/lib/seo/config';

const PRIVATE_DISALLOW = [
  '/search',
  '/search/',
  '/*?srchval=',
  '/*?city=',
  '/*?query=',
  '/blog-admin',
  '/blog-admin/',
  '/blog-admin-panel',
  '/blog-admin-panel/',
  '/product-admin-panel',
  '/product-admin-panel/',
  '/analytics-admin-panel',
  '/analytics-admin-panel/',
  '/admin',
  '/admin/',
  '/account',
  '/account/',
  '/checkout',
  '/checkout/',
  '/cart',
  '/cart/',
  '/quote-cart',
  '/quote-cart/',
  '/quotation',
  '/quotation/',
  '/quotation-success',
  '/quotation-success/',
  '/order-success',
  '/order-success/',
  '/login',
  '/register',
  // Block private/admin/mutating API routes while keeping public client-boot & catalog endpoints accessible
  '/api/admin/',
  '/api/blog-admin/',
  '/api/product-admin/',
  '/api/analytics/',
  '/api/quotations/',
  '/api/orders/',
  '/api/zoho/',
  '/api/webhooks/',
  '/api/health/',
  '/api/contact/',
  '/api/bulk-orders/',
  '/api/auth/send-otp',
  '/api/auth/verify-otp',
];

const PUBLIC_ALLOW = [
  '/',
  '/_next/static/',
  '/_next/image',
  '/images/',
  '/api/auth/me',
  '/api/track-visit',
  '/api/products',
  '/api/categories',
];

const AI_AND_SEARCH_BOTS = [
  'Googlebot',
  'Google-Extended',
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'PerplexityBot',
  'Perplexity-User',
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: '*',
        allow: PUBLIC_ALLOW,
        disallow: PRIVATE_DISALLOW,
      },
      ...AI_AND_SEARCH_BOTS.map((bot) => ({
        userAgent: bot,
        allow: PUBLIC_ALLOW,
        disallow: PRIVATE_DISALLOW,
      })),
    ],
    sitemap: `${SITE_CONFIG.url}/sitemap.xml`,
    host: SITE_CONFIG.url,
  };
}
