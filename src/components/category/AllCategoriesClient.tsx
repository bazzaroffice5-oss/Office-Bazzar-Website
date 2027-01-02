'use client';

import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import {
  ChevronRight,
  ArrowRight,
  ShieldCheck,
  Truck,
  Headphones,
  Award,
} from 'lucide-react';
import { Subcategory, Category } from '@/types';
import BenefitAssetIcon from '@/components/common/BenefitAssetIcon';

interface AllCategoriesClientProps {
  categories: (Subcategory | Category)[];
  productCounts?: Record<string, number>;
  baseRoute?: string;
}

export default function AllCategoriesClient({
  categories,
  baseRoute,
}: AllCategoriesClientProps) {
  const pathname = usePathname();
  const categoryBase =
    baseRoute ||
    (pathname?.startsWith('/shop/categories') ? '/shop/categories' : '/category');

  // Track and restore scroll position for All Categories view
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    let timer: NodeJS.Timeout | null = null;
    const handleScroll = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const key = `ob_scroll_${window.location.pathname}${window.location.search}`;
          sessionStorage.setItem(key, String(window.scrollY));
        } catch {}
      }, 100);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (timer) clearTimeout(timer);
    };
  }, []);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const key = `ob_scroll_${window.location.pathname}${window.location.search}`;
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const y = parseInt(saved, 10);
        if (!isNaN(y) && y > 0) {
          requestAnimationFrame(() => {
            window.scrollTo({ top: y, behavior: 'instant' });
          });
          const t1 = setTimeout(() => {
            window.scrollTo({ top: y, behavior: 'instant' });
          }, 60);
          return () => clearTimeout(t1);
        }
      }
    } catch {}
  }, []);

  return (
    <div className="w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-10">
      {/* Breadcrumb Navigation: Home → All Categories */}
      <nav
        aria-label="Breadcrumb"
        className="flex items-center flex-wrap gap-1.5 text-xs sm:text-sm text-[#526174] mb-6"
      >
        <Link href="/" className="hover:text-[#163A5F] transition-colors font-medium">
          Home
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-[#526174]/50 shrink-0" />
        <span className="font-semibold text-[#111827]">All Categories</span>
      </nav>

      {/* Page Header: Clean, centered "All Categories" heading */}
      <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-12 px-2">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-[#111827] tracking-tight">
          All Categories
        </h1>
        <div className="w-16 h-[3px] bg-[#F97316] mx-auto mt-3 rounded-full" />
        <p className="text-xs sm:text-sm text-[#526174] mt-3 font-normal max-w-xl mx-auto leading-relaxed">
          Explore our complete workplace catalogue across specialized procurement categories for enterprises, institutions, and facility managers across India.
        </p>
      </div>

      {/* 10 Category Cards in Responsive Grid: Desktop 4 cols, Medium screens 3 cols, Tablets 2 cols, Mobile 1 col */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-5 sm:gap-6 mb-14">
        {categories.map((cat, index) => {
          const isAllProducts = cat.id === 'all-products' || cat.slug === 'all-products';
          const parentSlug =
            'categoryId' in cat && cat.categoryId && cat.categoryId !== 'all'
              ? cat.categoryId
              : 'office-stationery';
          const href = isAllProducts
            ? '/products'
            : `${categoryBase}/${parentSlug}?sub=${cat.slug}`;
          const imageUrl = cat.imageUrl || '/images/categories/office-supplies-stationery.jpg';

          return (
            <Link
              key={cat.id}
              href={href}
              className="group relative flex flex-col w-full aspect-[4/3] rounded-2xl overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 hover:-translate-y-1.5 bg-slate-100 border border-[#E2EBE3] hover:border-[#163A5F]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#163A5F] focus-visible:ring-offset-2"
            >
              {/* Category Image with Smooth Hover Zoom */}
              <Image
                src={imageUrl}
                alt={`${cat.name} Category`}
                fill
                priority={index < 4}
                className="object-cover object-center transition-transform duration-700 ease-out group-hover:scale-105"
                sizes="(max-width: 640px) 100vw, (max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw"
              />

              {/* Subtle Overall Gradient/Tint on Hover */}
              <div className="absolute inset-0 bg-slate-900/15 group-hover:bg-slate-900/25 transition-colors duration-300" />

              {/* Bottom Gradient Overlay with Category Name & Description */}
              <div className="absolute inset-x-0 bottom-0 z-10 pt-16 pb-4 sm:pb-5 px-4 sm:px-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white tracking-tight drop-shadow-sm group-hover:text-blue-100 transition-colors leading-snug">
                    {cat.name}
                  </h2>
                  <ArrowRight className="w-4 h-4 text-white/80 group-hover:text-white group-hover:translate-x-1 transition-all shrink-0" />
                </div>
                {cat.description && (
                  <p className="text-xs text-slate-200/90 line-clamp-2 mt-1 font-normal drop-shadow-sm leading-relaxed">
                    {cat.description}
                  </p>
                )}
              </div>
            </Link>
          );
        })}
      </div>

      {/* Corporate Procurement Trust Highlights */}
      <div className="mt-8 pt-8 border-t border-[#E2EBE3]">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-center">
          <div className="p-4 bg-white rounded-xl border border-[#E2EBE3] shadow-2xs space-y-1">
            <div className="w-11 h-11 p-1.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[#163A5F] mx-auto flex items-center justify-center mb-1.5">
              <BenefitAssetIcon
                src="/images/benefits/benefit-05-oem.png"
                alt="100% Genuine Supplies"
                size={32}
                className="w-8 h-8 object-contain select-none"
                fallback={<Award className="w-4 h-4" strokeWidth={1.75} />}
              />
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-[#111827]">100% Genuine Supplies</h3>
            <p className="text-[11px] text-[#526174]">Authorized brand distributors</p>
          </div>
          <div className="p-4 bg-white rounded-xl border border-[#E2EBE3] shadow-2xs space-y-1">
            <div className="w-11 h-11 p-1.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[#16a34a] mx-auto flex items-center justify-center mb-1.5">
              <BenefitAssetIcon
                src="/images/benefits/benefit-01-gst.png"
                alt="100% GST Tax Credit"
                size={32}
                className="w-8 h-8 object-contain select-none"
                fallback={<ShieldCheck className="w-4 h-4" strokeWidth={1.75} />}
              />
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-[#111827]">100% GST Tax Credit</h3>
            <p className="text-[11px] text-[#526174]">Valid GST B2B invoice with ITC</p>
          </div>
          <div className="p-4 bg-white rounded-xl border border-[#E2EBE3] shadow-2xs space-y-1">
            <div className="w-11 h-11 p-1.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[#163A5F] mx-auto flex items-center justify-center mb-1.5">
              <BenefitAssetIcon
                src="/images/benefits/benefit-03-fleet.png"
                alt="Doorstep Metro Fleet"
                size={32}
                className="w-8 h-8 object-contain select-none"
                fallback={<Truck className="w-4 h-4" strokeWidth={1.75} />}
              />
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-[#111827]">Doorstep Metro Fleet</h3>
            <p className="text-[11px] text-[#526174]">24-48 hr corporate dispatch</p>
          </div>
          <div className="p-4 bg-white rounded-xl border border-[#E2EBE3] shadow-2xs space-y-1">
            <div className="w-11 h-11 p-1.5 rounded-xl bg-slate-50 border border-slate-200/70 text-[#F97316] mx-auto flex items-center justify-center mb-1.5">
              <BenefitAssetIcon
                src="/images/benefits/benefit-02-arc.png"
                alt="ARC & Bulk Support"
                size={32}
                className="w-8 h-8 object-contain select-none"
                fallback={<Headphones className="w-4 h-4" strokeWidth={1.75} />}
              />
            </div>
            <h3 className="text-xs sm:text-sm font-bold text-[#111827]">ARC &amp; Bulk Support</h3>
            <p className="text-[11px] text-[#526174]">Custom pricing for institutions</p>
          </div>
        </div>
      </div>
    </div>
  );
}
