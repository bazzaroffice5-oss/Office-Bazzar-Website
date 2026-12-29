import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  experimental: {
    optimizePackageImports: ['lucide-react', 'framer-motion'],
  },
  images: {
    unoptimized: true,
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: 'cms.officebazzar.com',
      },
      {
        protocol: 'https',
        hostname: '*.officebazzar.com',
      },
      {
        protocol: 'https',
        hostname: 'officebazzar.com',
      },
      {
        protocol: 'https',
        hostname: 'officebazzar.co.in',
        pathname: '/wp-content/uploads/**',
      },
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
    ],
  },
  serverExternalPackages: ['sharp'],
  outputFileTracingExcludes: {
    '/*': [
      'node_modules/@img/sharp-libvips-darwin-*/**',
      'node_modules/@img/sharp-libvips-win32-*/**',
      'node_modules/@img/sharp-darwin-*/**',
      'node_modules/@img/sharp-win32-*/**',
      'node_modules/@img/sharp-win32-*',
      'node_modules/@img/sharp-darwin-*',
      'public/assets/**',
      'public/images/**',
      'public/assets/products/catalog_2026/**',
      'scripts/**',
      '.git/**',
    ],
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          {
            key: 'X-XSS-Protection',
            value: '1; mode=block',
          },
          {
            key: 'X-Frame-Options',
            value: 'SAMEORIGIN',
          },
          {
            key: 'Referrer-Policy',
            value: 'strict-origin-when-cross-origin',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), microphone=(), geolocation=(self)',
          },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "img-src 'self' data: blob: https:",
              "media-src 'self' data: blob: https:",
              "font-src 'self' data: https://fonts.gstatic.com",
              "frame-src 'self' https://www.google.com https://maps.google.com https://www.youtube.com https://www.youtube-nocookie.com https://player.vimeo.com",
              "connect-src 'self' https:",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'self'",
              "upgrade-insecure-requests",
            ].join('; '),
          },
        ],
      },
      {
        source: '/images/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/assets/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=31536000, immutable',
          },
        ],
      },
      {
        source: '/(favicon.ico|favicon-16x16.png|favicon-32x32.png|favicon.png|apple-touch-icon.png|android-chrome-192x192.png|android-chrome-512x512.png|icon.png|icon.svg|llms.txt)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        source: '/uploads/:path*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        source: '/assets/brands/best-print-f3d515e.png',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=300, must-revalidate',
          },
        ],
      },
      {
        source: '/assets/brands/hi-clean-f3d515e.png',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=300, must-revalidate',
          },
        ],
      },
      {
        source: '/assets/brands/best-print.png',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=300, must-revalidate',
          },
        ],
      },
      {
        source: '/assets/brands/hi-clean.png',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, max-age=300, must-revalidate',
          },
        ],
      },
      {
        source: '/(about|careers|contact|bulk-orders|faq)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=3600, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/(blog|products|categories|shop)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=600, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/blog/:slug*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=300, stale-while-revalidate=3600',
          },
        ],
      },
      {
        source: '/category/:slug*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=900, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/product/:slug*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=60, stale-while-revalidate=300',
          },
        ],
      },
      {
        source: '/(sitemap.xml|robots.txt)',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=3600, stale-while-revalidate=86400',
          },
        ],
      },
      {
        source: '/api/products/images/:filename*',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=86400, max-age=86400, stale-while-revalidate=604800',
          },
        ],
      },
      {
        source: '/',
        headers: [
          {
            key: 'Cache-Control',
            value: 'public, s-maxage=300, stale-while-revalidate=3600',
          },
        ],
      },
      {
        source: '/(cart|checkout|account|login|register|admin|product-admin-panel|blog-admin-panel|analytics-admin-panel)',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow',
          },
        ],
      },
      {
        source: '/(cart|checkout|account|admin|product-admin-panel|blog-admin-panel|analytics-admin-panel)/:path*',
        headers: [
          {
            key: 'X-Robots-Tag',
            value: 'noindex, nofollow',
          },
        ],
      },
    ];
  },
  async redirects() {
    const legacyCategoryMap: Record<string, string> = {
      'office-supplies-stationery': 'office-stationery',
      'paper-products-copier-reams': 'office-stationery',
      'files-folders-archival': 'office-stationery',
      'whiteboards-notice-display': 'office-stationery',
      'housekeeping-facility-supplies': 'housekeeping-hygiene',
      'cleaning-chemicals-sanitizers': 'housekeeping-hygiene',
      'tissue-paper-dispensers': 'housekeeping-hygiene',
      'pantry-cafeteria-supplies': 'housekeeping-hygiene',
      'safety-ppe-equipment': 'housekeeping-hygiene',
      'printer-supplies-toner': 'printers-technology',
      'office-machines-automation': 'printers-technology',
      'packaging-tape-dispatch': 'packaging-supplies',
    };

    const legacyRedirects = Object.entries(legacyCategoryMap).flatMap(([oldSlug, newSlug]) => [
      {
        source: `/category/${oldSlug}`,
        destination: `/category/${newSlug}`,
        permanent: true,
      },
      {
        source: `/categories/${oldSlug}`,
        destination: `/category/${newSlug}`,
        permanent: true,
      },
    ]);

    const mainCategoryAliases = [
      'office-stationery',
      'housekeeping-hygiene',
      'printers-technology',
      'packaging-supplies',
    ].map((slug) => ({
      source: `/categories/${slug}`,
      destination: `/category/${slug}`,
      permanent: true,
    }));

    const apexToWwwRedirects = [
      {
        source: '/:path*',
        has: [
          {
            type: 'host' as const,
            value: 'officebazzar.com',
          },
        ],
        destination: 'https://www.officebazzar.com/:path*',
        statusCode: 301,
      },
    ];

    const duplicateProductRedirects = [
      {
        source: '/product/tissue-paper-napkin-1',
        destination: '/product/tissue-paper-napkin',
        permanent: true,
      },
    ];

    const blogLegacyRedirects = [
      {
        source: '/index.php',
        destination: '/',
        statusCode: 301,
      },
      {
        source: '/index.php/:path*',
        destination: '/',
        statusCode: 301,
      },
      {
        source: '/get-quote',
        destination: '/request-quote',
        permanent: true,
      },
      {
        source: '/blogs',
        destination: '/blog',
        permanent: true,
      },
      {
        source: '/blogs/:slug*',
        destination: '/blog/:slug*',
        permanent: true,
      },
    ];

    return [
      ...apexToWwwRedirects,
      ...legacyRedirects,
      ...mainCategoryAliases,
      ...duplicateProductRedirects,
      ...blogLegacyRedirects,
    ];
  },
  async rewrites() {
    const adminSubdomainRewrites = [
      {
        source: '/',
        has: [
          {
            type: 'host' as const,
            value: 'admin.officebazzar.com',
          },
        ],
        destination: '/analytics-admin-panel',
      },
      {
        source: '/analytics',
        has: [
          {
            type: 'host' as const,
            value: 'admin.officebazzar.com',
          },
        ],
        destination: '/analytics-admin-panel',
      },
      {
        source: '/products',
        has: [
          {
            type: 'host' as const,
            value: 'admin.officebazzar.com',
          },
        ],
        destination: '/product-admin-panel',
      },
      {
        source: '/blog',
        has: [
          {
            type: 'host' as const,
            value: 'admin.officebazzar.com',
          },
        ],
        destination: '/blog-admin-panel',
      },
      {
        source: '/orders',
        has: [
          {
            type: 'host' as const,
            value: 'admin.officebazzar.com',
          },
        ],
        destination: '/admin',
      },
    ];

    return [
      ...adminSubdomainRewrites,
      {
        source: '/assets/supplier-library/:path*',
        destination: '/assets/product/:path*',
      },
    ];
  },
};

export default nextConfig;
