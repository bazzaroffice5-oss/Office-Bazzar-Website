import React from 'react';
import {
  FileCheck2,
  Receipt,
  Truck,
  Users2,
  ShieldCheck,
  CreditCard,
} from 'lucide-react';

export default function ProcurementBenefitsSection() {
  const benefits = [
    {
      icon: Receipt,
      title: '100% GST Input Tax Credit',
      desc: 'Get authentic tax invoices with valid HSN/SAC codes and corporate GSTIN for direct Input Tax Credit (ITC) claiming.',
    },
    {
      icon: FileCheck2,
      title: 'Annual Rate Contracts (ARC)',
      desc: 'Lock in predictable wholesale rates for 12 months with customized periodic delivery schedules and price stability.',
    },
    {
      icon: Truck,
      title: 'Prompt 2–3 Day Fleet Delivery',
      desc: 'Free door delivery in Chennai, Bangalore, and Kolkata with our dedicated fleet of 5 delivery vans and 8 vehicles.',
    },
    {
      icon: Users2,
      title: 'Dedicated Account Manager',
      desc: 'Single point of contact for custom sourcing requests, order consolidation, and consolidated monthly billing.',
    },
    {
      icon: ShieldCheck,
      title: 'In-House & OEM Sourcing',
      desc: 'Direct manufacturers of Hi-Clean formulations, alongside authorized distribution of top corporate brands.',
    },
    {
      icon: CreditCard,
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
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-white border border-slate-200/80 flex items-center justify-center text-[#004b87] mb-2.5 sm:mb-3.5 shadow-2xs">
                  <Icon className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-[#004b87]" strokeWidth={1.75} />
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
