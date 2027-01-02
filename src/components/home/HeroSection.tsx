import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  FileText,
  Layers,
  Headphones,
  Box,
} from 'lucide-react';
import BenefitAssetIcon from '@/components/common/BenefitAssetIcon';

export default function HeroSection() {
  return (
    <section
      className="relative w-full bg-gradient-to-b from-[#f8fafc]/60 via-white to-white pt-4 pb-6 sm:pt-10 sm:pb-14 lg:pt-12 lg:pb-16 overflow-x-clip select-none border-b border-slate-100"
    >
      {/* Soft Ambient Radial Background Glow */}
      <div
        aria-hidden="true"
        className="absolute top-0 right-0 w-[340px] sm:w-[550px] lg:w-[720px] h-[300px] sm:h-[450px] lg:h-[600px] bg-gradient-to-bl from-sky-100/50 via-emerald-50/40 to-transparent blur-3xl pointer-events-none"
      />
      <div
        aria-hidden="true"
        className="absolute top-1/4 left-0 w-64 sm:w-80 h-64 sm:h-80 bg-emerald-50/40 blur-3xl pointer-events-none"
      />

      {/* Main Container */}
      <div className="relative w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-8 lg:gap-6 xl:gap-10 items-center">

          {/* ================= LEFT COLUMN: COPY, HEADLINE & CTAS ================= */}
          <div className="lg:col-span-6 flex flex-col items-start z-10 text-left">

            {/* Eyebrow: OFFICE SUPPLIES • HOUSEKEEPING • CORPORATE PROCUREMENT */}
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1.5 sm:gap-2.5 text-xs sm:text-[13px] font-medium mb-3.5 sm:mb-5">
              <span className="w-2 h-2 rounded-full bg-[#16a34a] shrink-0 mobile-dot-pulse" />
              <span className="text-slate-700">Office Supplies</span>

              <span className="w-2 h-2 rounded-full bg-[#16a34a] shrink-0 mobile-dot-pulse" />
              <span className="text-slate-700">Housekeeping</span>

              <span className="w-2 h-2 rounded-full bg-[#2563eb] shrink-0 mobile-dot-pulse" />
              <span className="text-slate-700">Corporate Procurement</span>
            </div>

            {/* Main Headline */}
            <h1 className="text-left font-bold tracking-tight text-[#0f172a] text-[28px] sm:text-4xl lg:text-[42px] xl:text-[48px] leading-[1.16] mb-3.5 sm:mb-5">
              <span className="block font-bold sm:whitespace-nowrap">Everything Your</span>
              <span className="block font-bold sm:whitespace-nowrap">Workplace Needs.</span>
              <span className="block font-bold sm:whitespace-nowrap text-[#057a3b]">All in One Place.</span>
            </h1>

            {/* Subtitle / Supporting text */}
            <p className="text-sm sm:text-base lg:text-[17px] text-slate-600 max-w-[480px] leading-relaxed mb-5 sm:mb-8 font-normal">
              Direct wholesale supply for office stationery, housekeeping chemicals, printer consumables, and workplace essentials — with 100% GST input tax credit and prompt Chennai fleet delivery.
            </p>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-3 sm:gap-4 w-full sm:w-auto">
              <Link
                href="/products"
                className="group w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-7 sm:px-8 py-3 bg-[#057a3b] hover:bg-[#046330] active:scale-[0.98] text-white text-sm sm:text-base font-semibold rounded-full transition-all shadow-sm hover:shadow-md hover:-translate-y-0.5 cursor-pointer"
              >
                <span>Explore Products</span>
                <span className="text-lg leading-none transition-transform duration-200 group-hover:translate-x-1 mobile-arrow-nudge">→</span>
              </Link>
            </div>
          </div>

          {/* ================= RIGHT COLUMN: INDIVIDUAL ASSET PRODUCT COLLAGE ================= */}
          <div className="lg:col-span-6 relative flex items-center justify-center pt-2 sm:pt-4 lg:pt-0">
            <div className="relative w-full max-w-[560px] lg:max-w-[660px] aspect-[580/430] select-none">
              {/* Background Pastel Abstract Shapes */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none overflow-hidden"
              >
                <div className="absolute top-[6%] right-[4%] w-[75%] h-[26%] -rotate-[28deg] bg-gradient-to-r from-sky-200/60 via-sky-100/40 to-transparent rounded-3xl blur-md" />
                <div className="absolute bottom-[10%] left-[6%] w-[78%] h-[22%] -rotate-[26deg] bg-gradient-to-r from-emerald-200/50 via-teal-100/40 to-transparent rounded-3xl blur-md" />
                <div className="absolute top-0 right-1/4 w-44 sm:w-52 h-44 sm:h-52 bg-sky-100/60 rounded-full blur-3xl" />
              </div>

              {/* CARD 1: TOP-LEFT — Mesh Pen Stand */}
              <div
                className="absolute left-[1%] top-[12%] w-[27%] aspect-[1/1.2] -rotate-[5deg] z-10 transition-transform duration-300 hover:scale-105 hover:-rotate-2 hover:z-30"
                title="Office Stationery & Desk Organizers"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden mobile-hero-float-a">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/pen-stand.jpg"
                      alt="Desk Pen Stand with Scissors and Stationery"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 28vw, 180px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 2: TOP-CENTER — Corrugated Shipping Box */}
              <div
                className="absolute left-[26%] top-[2%] w-[28%] aspect-[1.25/1] -rotate-[2deg] z-5 transition-transform duration-300 hover:scale-105 hover:rotate-0 hover:z-30"
                title="Packaging & Corrugated Boxes"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/carton-box.jpg"
                      alt="Corrugated Packaging Shipping Box"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 28vw, 190px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 3: TOP-RIGHT — Colored Pens Desktop Organizer Tray */}
              <div
                className="absolute left-[53%] top-[0%] w-[28%] aspect-[1/1.08] -rotate-[3deg] z-5 transition-transform duration-300 hover:scale-105 hover:-rotate-1 hover:z-30"
                title="Writing Instruments & Gel Pens"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden mobile-hero-float-b">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/colored-pens.jpg"
                      alt="Writing Pens Display Organizer"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 28vw, 190px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 4: CENTER MAIN FOCAL LCP IMAGE — Premium A4 Copy Paper Reams */}
              <div
                className="absolute left-[32%] top-[30%] w-[45%] aspect-[1.22/1] -rotate-[3.5deg] z-20 transition-transform duration-300 hover:scale-105 hover:-rotate-1 hover:z-35"
                title="A4 Copier Paper Bulk Reams"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-2 sm:p-3 md:p-3.5 shadow-[0_20px_40px_-6px_rgba(0,0,0,0.18),0_10px_22px_-6px_rgba(0,0,0,0.08)] border-[3.5px] border-white relative overflow-hidden">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/copy-paper.jpg"
                      alt="Premium A4 Office Copy Paper Reams"
                      fill
                      priority
                      fetchPriority="high"
                      className="object-contain"
                      sizes="(max-width: 768px) 46vw, 310px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 5: FAR-RIGHT — Dark Green Heavy-Duty Office Waste Bin */}
              <div
                className="absolute right-[0%] top-[16%] w-[28%] aspect-[1/1.28] rotate-[3.5deg] z-10 transition-transform duration-300 hover:scale-105 hover:rotate-1 hover:z-30"
                title="Industrial & Commercial Waste Bins"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/green-bin.jpg"
                      alt="Dark Green Commercial Office Waste Bin"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 28vw, 190px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 6: BOTTOM-LEFT — Housekeeping Cleaning Supplies Set */}
              <div
                className="absolute left-[14%] bottom-[1%] w-[38%] aspect-[1.32/1] -rotate-[3deg] z-10 transition-transform duration-300 hover:scale-105 hover:-rotate-1 hover:z-30"
                title="Housekeeping Chemicals & Cleaning Supplies"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/cleaning-supplies.jpg"
                      alt="Office Housekeeping Cleaning Spray, Sponge, Cleaner and Wipes"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 38vw, 240px"
                    />
                  </div>
                </div>
              </div>

              {/* CARD 7: BOTTOM-RIGHT — Stacked Packaging Boxes & Detergent */}
              <div
                className="absolute right-[4%] bottom-[2%] w-[34%] aspect-[1.22/1] rotate-[4deg] z-15 transition-transform duration-300 hover:scale-105 hover:rotate-1 hover:z-30"
                title="Packaging Materials & Heavy Cleaners"
              >
                <div className="w-full h-full bg-white rounded-xl sm:rounded-2xl md:rounded-3xl p-1.5 sm:p-2.5 md:p-3 shadow-[0_14px_30px_-6px_rgba(0,0,0,0.12),0_6px_14px_-4px_rgba(0,0,0,0.06)] border-[3px] border-white relative overflow-hidden">
                  <div className="relative w-full h-full">
                    <Image
                      src="/images/hero-collage/stacked-boxes.jpg"
                      alt="Stacked Packaging Boxes and Heavy-Duty Cleaning Chemical"
                      fill
                      loading="lazy"
                      className="object-contain"
                      sizes="(max-width: 768px) 34vw, 220px"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ================= TRUST HIGHLIGHTS FEATURE ROW ================= */}
        <div className="mt-5 sm:mt-14 lg:mt-16 pt-4 sm:pt-10 border-t border-slate-100">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5 sm:gap-6 lg:gap-8">

            {/* 1. Wide Product Range */}
            <div className="flex items-center gap-2.5 sm:gap-3.5">
              <div className="w-10 h-10 sm:w-12 sm:h-12 p-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center text-[#057a3b] shrink-0">
                <BenefitAssetIcon
                  src="/images/benefits/benefit-02-arc.png"
                  alt="Direct Bulk Pricing"
                  size={36}
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain select-none"
                  fallback={<Layers className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-[13.5px] font-semibold text-slate-900 leading-tight">
                  Direct Bulk Pricing
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 leading-tight mt-0.5 font-normal">
                  Tiered wholesale slabs
                </div>
              </div>
            </div>

            {/* 2. 100% GST ITC Invoicing */}
            <div className="flex items-center gap-2.5 sm:gap-3.5">
              <div className="w-10 h-10 sm:w-12 sm:h-12 p-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center text-[#2563eb] shrink-0">
                <BenefitAssetIcon
                  src="/images/benefits/benefit-01-gst.png"
                  alt="100% GST ITC Invoicing"
                  size={36}
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain select-none"
                  fallback={<FileText className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-[13.5px] font-semibold text-slate-900 leading-tight">
                  100% GST ITC Invoicing
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 leading-tight mt-0.5 font-normal">
                  Full HSN/SAC compliance
                </div>
              </div>
            </div>

            {/* 3. Dedicated Account Desk */}
            <div className="flex items-center gap-2.5 sm:gap-3.5">
              <div className="w-10 h-10 sm:w-12 sm:h-12 p-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center text-[#057a3b] shrink-0">
                <BenefitAssetIcon
                  src="/images/benefits/benefit-04-manager.png"
                  alt="Dedicated Account Desk"
                  size={36}
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain select-none"
                  fallback={<Headphones className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-[13.5px] font-semibold text-slate-900 leading-tight">
                  Dedicated Account Desk
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 leading-tight mt-0.5 font-normal">
                  Phone &amp; WhatsApp support
                </div>
              </div>
            </div>

            {/* 4. Royapettah Dispatch Hub */}
            <div className="flex items-center gap-2.5 sm:gap-3.5">
              <div className="w-10 h-10 sm:w-12 sm:h-12 p-1.5 rounded-xl bg-white border border-slate-200/80 shadow-2xs flex items-center justify-center text-[#2563eb] shrink-0">
                <BenefitAssetIcon
                  src="/images/benefits/benefit-03-fleet.png"
                  alt="Royapettah Dispatch Hub"
                  size={36}
                  className="w-7 h-7 sm:w-9 sm:h-9 object-contain select-none"
                  fallback={<Box className="w-4 h-4 sm:w-5 sm:h-5" strokeWidth={1.75} />}
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-[13.5px] font-semibold text-slate-900 leading-tight">
                  Royapettah Dispatch Hub
                </div>
                <div className="text-[11px] sm:text-xs text-slate-500 leading-tight mt-0.5 font-normal">
                  Same-day Chennai fleet delivery
                </div>
              </div>
            </div>

          </div>
        </div>
      </div>
    </section>
  );
}
