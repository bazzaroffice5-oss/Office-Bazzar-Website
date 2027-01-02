'use client';

import React, { useState, useCallback } from 'react';
import {
  FileCheck2,
  Receipt,
  Truck,
  Users2,
  ShieldCheck,
  CreditCard,
} from 'lucide-react';

export default function ProcurementBenefitsSection() {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const markImageFailed = useCallback((key: string) => {
    setFailedImages((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);

  const benefits = [
    {
      key: 'gst',
      icon: Receipt,
      imageSrc: '/images/benefits/benefit-01-gst.png',
      imageAlt: '100% GST Input Tax Credit illustration',
      title: '100% GST Input Tax Credit',
      desc: 'Get authentic tax invoices with valid HSN/SAC codes and corporate GSTIN for direct Input Tax Credit (ITC) claiming.',
    },
    {
      key: 'arc',
      icon: FileCheck2,
      imageSrc: '/images/benefits/benefit-02-arc.png',
      imageAlt: 'Annual Rate Contracts illustration',
      title: 'Annual Rate Contracts (ARC)',
      desc: 'Lock in predictable wholesale rates for 12 months with customized periodic delivery schedules and price stability.',
    },
    {
      key: 'fleet',
      icon: Truck,
      imageSrc: '/images/benefits/benefit-03-fleet.png',
      imageAlt: 'Prompt 2-3 Day Fleet Delivery illustration',
      title: 'Prompt 2–3 Day Fleet Delivery',
      desc: 'Free door delivery in Chennai, Bangalore, and Kolkata with our dedicated fleet of 5 delivery vans and 8 vehicles.',
    },
    {
      key: 'manager',
      icon: Users2,
      imageSrc: '/images/benefits/benefit-04-manager.png',
      imageAlt: 'Dedicated Account Manager illustration',
      title: 'Dedicated Account Manager',
      desc: 'Single point of contact for custom sourcing requests, order consolidation, and consolidated monthly billing.',
    },
    {
      key: 'oem',
      icon: ShieldCheck,
      imageSrc: '/images/benefits/benefit-05-oem.png',
      imageAlt: 'In-House and OEM Sourcing illustration',
      title: 'In-House & OEM Sourcing',
      desc: 'Direct manufacturers of Hi-Clean formulations, alongside authorized distribution of top corporate brands.',
    },
    {
      key: 'credit',
      icon: CreditCard,
      imageSrc: '/images/benefits/benefit-06-credit.png',
      imageAlt: '30-Day Corporate Credit illustration',
      title: '30-Day Corporate Credit',
      desc: 'Institutional credit facilities available for corporate offices, hospitals, schools, and government bodies.',
    },
  ];


  return (
    <section className="w-full py-6 sm:py-18 bg-white border-b border-slate-100 overflow-x-clip">
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        <div className="text-center max-w-2xl mx-auto mb-5 sm:mb-12">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-50 text-[#004b87] text-xs font-medium mb-2">
            Why OfficeBazzar
          </div>
          <h2 className="text-xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Built for Modern Enterprise Procurement
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 mt-1.5 sm:mt-2 font-normal">
            Eliminate fragmented vendors, irregular pricing, and billing headaches with an institutional procurement partner.
          </p>
        </div>

        {/* Horizontal snap-peek carousel on phones (< 640px), 2/3-column grid on tablet/desktop */}
        <div className="flex items-stretch overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-2 mobile-snap-rail sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 mobile-reveal-once">
          {benefits.map((b) => {
            const Icon = b.icon;
            return (
              <div
                key={b.title}
                className="w-[78vw] max-w-[285px] min-w-0 shrink-0 snap-start sm:w-auto sm:max-w-none flex flex-col p-4 sm:p-5 rounded-xl sm:rounded-2xl bg-slate-50/70 border border-slate-200/80 hover:border-slate-300 hover:bg-white hover:shadow-md active:scale-[0.98] sm:active:scale-100 transition-all duration-300"
              >
                <div className="w-12 h-12 sm:w-14 sm:h-14 p-1.5 rounded-xl bg-white border border-slate-200/80 flex items-center justify-center mb-3 sm:mb-4 shadow-2xs">
                  {!failedImages[b.key] ? (
                    <img
                      src={b.imageSrc}
                      alt={b.imageAlt}
                      width={44}
                      height={44}
                      loading="lazy"
                      decoding="async"
                      onError={() => markImageFailed(b.key)}
                      className="w-10 h-10 sm:w-11 sm:h-11 object-contain select-none"
                    />
                  ) : (
                    <Icon className="w-5 h-5 text-[#004b87]" strokeWidth={1.75} />
                  )}
                </div>
                <h3 className="text-sm sm:text-base font-semibold text-slate-900 mb-1">{b.title}</h3>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-normal">{b.desc}</p>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
