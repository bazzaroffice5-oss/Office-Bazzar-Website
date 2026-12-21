import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight } from 'lucide-react';
import { Category } from '@/types';

export default function CategoriesSection({
  categories = [],
}: {
  categories?: Category[];
}) {
  const displayCategories = categories || [];
  return (
    <section className="w-full py-5 sm:py-12 lg:py-16 bg-slate-50/70 border-b border-slate-100 overflow-x-clip">
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        {/* Touch-Friendly Mobile Category Jump Bar (< 768px only, zero desktop impact) */}
        <nav
          aria-label="Quick category jump"
          className="md:hidden -mx-4 px-4 mb-4 flex items-center gap-2 overflow-x-auto snap-x snap-mandatory mobile-snap-rail pb-1"
        >
          {displayCategories.map((cat) => (
            <Link
              key={`jump-${cat.id}`}
              href={`/category/${cat.slug}`}
              prefetch={true}
              className="snap-start shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white border border-slate-200 text-xs font-semibold text-[#004b87] shadow-2xs active:scale-[0.98] transition-transform mobile-rail-peek"
            >
              <span>{cat.name}</span>
            </Link>
          ))}
          <Link
            href="/request-quote"
            className="snap-start shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-full bg-[#004b87] border border-[#004b87] text-xs font-semibold text-white shadow-2xs active:scale-[0.98] transition-transform mobile-rail-peek"
          >
            <span>Get Quote</span>
            <ArrowRight className="w-3 h-3 mobile-arrow-nudge" />
          </Link>
        </nav>

        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between mb-3.5 sm:mb-8 gap-2 sm:gap-4">
          <div>
            <h2 className="text-xl sm:text-3xl font-bold text-slate-900 tracking-tight">
              Workplace Procurement Categories
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 mt-1 max-w-xl font-normal">
              From daily desk essentials to heavy-duty facility maintenance, source everything directly at pre-negotiated corporate rates.
            </p>
          </div>

          <Link
            href="/categories"
            prefetch={true}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#004b87] hover:text-[#003866] transition-colors"
          >
            <span>Explore All Categories</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {/* 4 Category Cards: Compact 2-column on mobile, 4-column on desktop */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 lg:gap-5 mobile-reveal-once">
          {displayCategories.map((cat) => (
            <Link
              key={cat.id}
              href={`/category/${cat.slug}`}
              prefetch={true}
              className="group relative flex flex-col bg-white rounded-xl sm:rounded-2xl border border-slate-200/90 hover:border-slate-300 overflow-hidden transition-all duration-300 hover:shadow-lg hover:-translate-y-1 active:scale-[0.98] sm:active:scale-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#004b87] focus-visible:ring-offset-2 h-full"
            >
              {/* Category Image Banner with Consistent Sizing and Smooth Hover */}
              <div className="relative w-full aspect-[16/10] sm:aspect-auto sm:h-40 md:h-44 bg-slate-100 overflow-hidden flex items-center justify-center">
                <Image
                  src={cat.imageUrl || '/images/categories/office-supplies-stationery.jpg'}
                  alt={`${cat.name} wholesale catalog`}
                  fill
                  loading="lazy"
                  className="object-cover object-center transition-transform duration-700 ease-out group-hover:scale-105"
                  sizes="(max-width: 768px) 50vw, 25vw"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-slate-900/30 via-transparent to-transparent opacity-50 group-hover:opacity-30 transition-opacity" />
              </div>

              {/* Category Content Body */}
              <div className="flex-1 p-2.5 sm:p-4.5 flex flex-col justify-between">
                <div>
                  <h3 className="text-xs sm:text-base font-semibold text-slate-900 group-hover:text-[#004b87] transition-colors tracking-tight leading-snug">
                    {cat.name}
                  </h3>

                  <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 sm:mt-1 line-clamp-1 sm:line-clamp-2 leading-relaxed font-normal">
                    {cat.description || 'Corporate bulk supply and GST invoicing available.'}
                  </p>
                </div>

                {/* View Products Navy Brand Button */}
                <div className="mt-2.5 pt-2 sm:mt-4 sm:pt-3 border-t border-slate-100">
                  <div className="w-full py-1.5 sm:py-2 px-2.5 sm:px-3 rounded-lg sm:rounded-xl bg-[#004b87] group-hover:bg-[#003866] active:bg-[#002f57] border border-[#004b87] text-white flex items-center justify-center gap-1.5 sm:gap-2 text-[11px] sm:text-sm font-semibold shadow-2xs transition-colors duration-200">
                    <span>View Products</span>
                    <ArrowRight className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-white transition-transform duration-200 group-hover:translate-x-1" />
                  </div>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
