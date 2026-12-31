import type { Metadata, Viewport } from 'next';
import { Inter, Plus_Jakarta_Sans } from 'next/font/google';
import './globals.css';
import Providers from '@/components/Providers';
import PublicLayoutShell from '@/components/layout/PublicLayoutShell';
import JsonLd from '@/components/seo/JsonLd';
import PageTracker from '@/components/analytics/PageTracker';
import { Suspense } from 'react';
import {
  SITE_CONFIG,
  getOrganizationJsonLd,
  getWebSiteJsonLd,
} from '@/lib/seo/config';

const inter = Inter({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
  fallback: ['Arial', 'Helvetica', 'sans-serif'],
});

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  display: 'swap',
  variable: '--font-heading',
  fallback: ['Inter', 'Arial', 'Helvetica', 'sans-serif'],
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_CONFIG.url),
  title: 'Office Bazzar | Corporate Office Supplies India',
  description:
    'Office Bazzar provides office stationery, housekeeping and hygiene products, printer consumables and packaging supplies for businesses across India. Explore corporate and bulk procurement solutions.',
  keywords: [
    'Office Supplies India',
    'Corporate Procurement India',
    'Office Stationery Wholesale',
    'Housekeeping & Hygiene Products',
    'Industrial Dustbin Suppliers',
    'Printer Consumables & Toner',
    'Packaging Supplies Wholesale',
    'Office Bazzar',
  ],
  authors: [{ name: SITE_CONFIG.legalName, url: `${SITE_CONFIG.url}/` }],
  creator: SITE_CONFIG.legalName,
  publisher: SITE_CONFIG.legalName,
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  alternates: {
    canonical: `${SITE_CONFIG.url}/`,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-video-preview': -1,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    title: 'Office Bazzar | Corporate Office Supplies India',
    description:
      'Office Bazzar provides office stationery, housekeeping and hygiene products, printer consumables and packaging supplies for businesses across India. Explore corporate and bulk procurement solutions.',
    url: `${SITE_CONFIG.url}/`,
    siteName: SITE_CONFIG.name,
    locale: 'en_IN',
    type: 'website',
    images: [
      {
        url: `${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`,
        width: 1200,
        height: 630,
        alt: `${SITE_CONFIG.name} Corporate Procurement`,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Office Bazzar | Corporate Office Supplies India',
    description:
      'Office Bazzar provides office stationery, housekeeping and hygiene products, printer consumables and packaging supplies for businesses across India. Explore corporate and bulk procurement solutions.',
    images: [`${SITE_CONFIG.url}${SITE_CONFIG.defaultOgImage}`],
  },
  icons: {
    icon: [
      { url: '/favicon.ico', sizes: 'any' },
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32x32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon-16x16.png', sizes: '16x16', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
    shortcut: ['/favicon.ico'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  const { ['@context']: _orgCtx, ...organizationNode } = getOrganizationJsonLd();
  const { ['@context']: _webCtx, ...websiteNode } = getWebSiteJsonLd();
  const rootGraphSchema = {
    '@context': 'https://schema.org',
    '@graph': [organizationNode, websiteNode],
  };

  return (
    <html lang="en" className={`${inter.variable} ${plusJakartaSans.variable} h-full antialiased`}>
      <body
        className="min-h-full flex flex-col font-sans bg-white text-slate-900 overflow-x-clip selection:bg-emerald-500 selection:text-white"
      >
        <JsonLd data={rootGraphSchema} id="root-schema-graph" />
        <Providers>
          <Suspense fallback={null}>
            <PageTracker />
          </Suspense>
          <PublicLayoutShell>{children}</PublicLayoutShell>
        </Providers>
      </body>
    </html>
  );
}
