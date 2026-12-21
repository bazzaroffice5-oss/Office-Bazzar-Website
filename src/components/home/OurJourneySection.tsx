import React from 'react';
import Image from 'next/image';
import { Users, Lightbulb, TrendingUp } from 'lucide-react';

const JOURNEY_PILLARS = [
  {
    icon: Users,
    title: 'Trusted by Thousands',
    detail: 'Serving corporate offices, hospitals, banks & campuses',
  },
  {
    icon: Lightbulb,
    title: 'Driven by Innovation',
    detail: 'In-house Hi-Clean manufacturing & consolidated RFQs',
  },
  {
    icon: TrendingUp,
    title: 'Committed to Continuous Growth',
    detail: 'Regional hubs in Chennai, Bangalore, Mumbai & Hyderabad',
  },
];

export default function OurJourneySection() {
  return (
    <section
      id="our-journey"
      aria-label="Our Journey"
      className="w-full py-6 sm:py-12 lg:py-14 bg-white border-b border-slate-200/80 overflow-x-clip"
    >
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-12 items-center">
          {/* Left Column: Editorial Story + 3-Column Hairline Strip */}
          <div className="lg:col-span-6 min-w-0 text-left">
            <div className="flex items-center gap-3 mb-2.5 sm:mb-3">
              <span className="w-6 h-px bg-[#004b87] shrink-0" aria-hidden="true" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#004b87]">
                Our Journey
              </span>
            </div>

            <h2 className="text-xl sm:text-3xl font-bold text-slate-900 tracking-tight leading-snug">
              Two Decades of Institutional Workplace Supply Across India
            </h2>

            <p className="mt-3 text-sm sm:text-[15px] text-slate-600 leading-relaxed font-normal max-w-2xl">
              Founded in 2005 and headquartered at Officebazzar Tower in Royapettah, Chennai,{' '}
              <strong className="font-semibold text-slate-800">Officebazzar E-Store Private Limited</strong>{' '}
              delivers consolidated stationery, housekeeping chemicals, printer consumables, and packaging supplies.
              Operating across Chennai, Bangalore, Mumbai, and Hyderabad, we combine in-house Hi-Clean production with
              dedicated fleet dispatch and 100% GST ITC compliance.
            </p>

            {/* 3-Column Hairline Divider Strip */}
            <div className="mt-5 sm:mt-6 pt-4 sm:pt-5 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
              {JOURNEY_PILLARS.map((pillar, idx) => {
                const Icon = pillar.icon;
                return (
                  <div
                    key={pillar.title}
                    className={`min-w-0 py-2.5 first:pt-0 last:pb-0 sm:py-0 ${
                      idx === 0
                        ? 'sm:pr-4'
                        : idx === 1
                        ? 'sm:px-4'
                        : 'sm:pl-4'
                    }`}
                  >
                    <div className="flex items-start gap-2.5 sm:block">
                      <Icon
                        className="w-4 h-4 text-[#004b87] shrink-0 mt-0.5 sm:mt-0 sm:mb-2"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <h3 className="text-xs sm:text-[13px] font-semibold text-slate-900 leading-snug">
                          {pillar.title}
                        </h3>
                        <p className="text-[11px] sm:text-xs text-slate-500 mt-0.5 leading-snug font-normal">
                          {pillar.detail}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Column: Clean 1px-Framed Architectural Photograph */}
          <div className="lg:col-span-6 min-w-0">
            <figure className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
              <div className="relative w-full aspect-[4/3] sm:aspect-[16/10] bg-slate-100">
                <Image
                  src="/images/officebazzar-building.webp?v=20261204"
                  alt="Officebazzar Tower corporate headquarters and logistics hub in Royapettah, Chennai"
                  fill
                  loading="lazy"
                  quality={85}
                  sizes="(max-width: 1024px) 100vw, 48vw"
                  className="object-cover object-[center_42%]"
                />
              </div>
              <figcaption className="px-3.5 py-2 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span className="truncate">Officebazzar Tower — Royapettah, Chennai</span>
                <span className="shrink-0 font-medium text-slate-600">Est. 2005</span>
              </figcaption>
            </figure>
          </div>
        </div>
      </div>
    </section>
  );
}
