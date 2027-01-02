'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Building2, Factory, Truck, CreditCard, ChevronDown } from 'lucide-react';
import BenefitAssetIcon from '@/components/common/BenefitAssetIcon';

export default function AboutSummarySection() {
  const [showFullAbout, setShowFullAbout] = useState(false);

  return (
    <section className="w-full py-6 sm:py-12 lg:py-16 bg-slate-50/70 border-b border-slate-100 overflow-x-clip">
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 lg:gap-10 items-center">
          {/* Left Text Column */}
          <div className="lg:col-span-6 min-w-0 space-y-3.5 sm:space-y-5 mobile-reveal-once">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 text-[#16a34a] text-xs font-medium">
              <Building2 className="w-3.5 h-3.5" />
              About OfficeBazzar
            </div>

            <h2 className="text-xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-tight">
              Your Trusted Partner for Office Supplies and Business Solutions
            </h2>

            <div>
              <p
                className={`text-sm sm:text-base text-slate-600 leading-relaxed font-normal ${
                  showFullAbout ? '' : 'line-clamp-3 md:line-clamp-none'
                }`}
              >
                Co-founded in 2005, <strong>Officebazzar E-Store Private Limited</strong> is a leading Indian provider of complete office supplies, housekeeping materials, printer cartridges, and packaging supplies. Headquartered at Officebazzar Tower in Royapettah, Chennai, we manufacture our own in-house <strong>Hi-Clean</strong> cleaning products and supply top corporate institutions, hospitals, banks, and schools across South India.
              </p>
              <button
                type="button"
                onClick={() => setShowFullAbout((prev) => !prev)}
                aria-expanded={showFullAbout}
                className="md:hidden mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#004b87] active:scale-[0.98] transition-transform"
              >
                <span>{showFullAbout ? 'Show less' : 'Show more'}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    showFullAbout ? 'rotate-180' : ''
                  }`}
                />
              </button>
            </div>

            {/* 3 Value Pillars from Official Profile */}
            <div className="flex overflow-x-auto snap-x snap-mandatory gap-2.5 -mx-4 px-4 pb-1 mobile-snap-rail sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-3 sm:gap-3 pt-1 sm:pt-2">
              <div className="w-[68vw] max-w-[230px] shrink-0 snap-start sm:w-auto sm:max-w-none p-3 sm:p-3.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs active:scale-[0.98] sm:active:scale-100 transition-transform">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <BenefitAssetIcon
                    src="/images/benefits/benefit-05-oem.png"
                    alt="In-House Brands"
                    size={28}
                    className="w-7 h-7 object-contain select-none shrink-0"
                    fallback={<Factory className="w-4 h-4 text-[#004b87] shrink-0" strokeWidth={1.75} />}
                  />
                  <span>In-House Brands</span>
                </div>
                <div className="text-xs text-slate-500 mt-1.5 leading-snug font-normal">
                  Manufacturers of Hi-Clean professional chemicals
                </div>
              </div>

              <div className="w-[68vw] max-w-[230px] shrink-0 snap-start sm:w-auto sm:max-w-none p-3 sm:p-3.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs active:scale-[0.98] sm:active:scale-100 transition-transform">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <BenefitAssetIcon
                    src="/images/benefits/benefit-03-fleet.png"
                    alt="Dedicated Fleet"
                    size={28}
                    className="w-7 h-7 object-contain select-none shrink-0"
                    fallback={<Truck className="w-4 h-4 text-[#16a34a] shrink-0" strokeWidth={1.75} />}
                  />
                  <span>Dedicated Fleet</span>
                </div>
                <div className="text-xs text-slate-500 mt-1.5 leading-snug font-normal">
                  Free door delivery in Chennai, Bangalore &amp; Kolkata
                </div>
              </div>

              <div className="w-[68vw] max-w-[230px] shrink-0 snap-start sm:w-auto sm:max-w-none p-3 sm:p-3.5 bg-white rounded-xl border border-slate-200/90 shadow-2xs active:scale-[0.98] sm:active:scale-100 transition-transform">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <BenefitAssetIcon
                    src="/images/benefits/benefit-06-credit.png"
                    alt="30-Day Credit"
                    size={28}
                    className="w-7 h-7 object-contain select-none shrink-0"
                    fallback={<CreditCard className="w-4 h-4 text-[#0284c7] shrink-0" strokeWidth={1.75} />}
                  />
                  <span>30-Day Credit</span>
                </div>
                <div className="text-xs text-slate-500 mt-1.5 leading-snug font-normal">
                  Available for corporate, hospital &amp; institution clients
                </div>
              </div>
            </div>

            <div className="pt-1 sm:pt-2">
              <Link
                href="/about"
                className="inline-flex items-center gap-2 text-sm font-semibold text-[#004b87] hover:text-[#16a34a] transition-colors active:scale-[0.98]"
              >
                <span>Read Our Full Story &amp; Facility Details</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>

          {/* Right Image Column: Office Bazzar Corporate Building & Storefront */}
          <div className="lg:col-span-6 relative flex items-center justify-center">
            <div className="relative w-full max-w-[250px] sm:max-w-[420px] aspect-[4/3] sm:aspect-[3/4] rounded-2xl overflow-hidden border border-slate-200/90 shadow-md bg-slate-100">
              <Image
                src="/images/officebazzar-building.webp?v=20261204"
                alt="Office Bazzar corporate building and storefront"
                fill
                loading="lazy"
                quality={85}
                sizes="(max-width: 768px) 100vw, 45vw"
                className="object-cover object-top sm:object-center rounded-2xl"
              />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

