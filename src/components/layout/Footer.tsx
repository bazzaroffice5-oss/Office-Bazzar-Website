'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { Phone, Mail, MapPin, ArrowRight, Navigation, ExternalLink, ChevronDown, FileDown } from 'lucide-react';

const CONFIGURED_CATALOGUE_URL = (process.env.NEXT_PUBLIC_CATALOGUE_URL || '').trim();
const CATALOGUE_PDF_URL =
  CONFIGURED_CATALOGUE_URL && !/drive\.google\.com|drive\.usercontent\.google\.com/i.test(CONFIGURED_CATALOGUE_URL)
    ? CONFIGURED_CATALOGUE_URL
    : 'https://ik.imagekit.io/wh47wqglz/Office_Bazzar_Catalogue_2026_Compressed.pdf';

const GOOGLE_MAPS_DIRECTIONS_URL =
  'https://www.google.com/maps/dir/?api=1&destination=Officebazzar+Tower,+29/15+Subbedar+Hussain+Street,+Royapettah,+Chennai,+Tamil+Nadu+600014';
const GOOGLE_MAPS_VIEW_URL =
  'https://www.google.com/maps/search/?api=1&query=Officebazzar+Tower,+No.+29/15,+Subbedar+Hussain+Street,+Royapettah,+Chennai,+Tamil+Nadu+600014';
const GOOGLE_MAPS_EMBED_URL =
  'https://www.google.com/maps/embed?origin=mfe&pb=!1m3!2m1!1sOfficebazzar+Tower,+29/15+Subbedar+Hussain+Street,+Royapettah,+Chennai,+Tamil+Nadu+600014!6i15';

const SOCIAL_LINKS = [
  {
    name: 'Facebook',
    href: 'https://www.facebook.com/profile.php?id=61595314354926',
    hoverClass: 'hover:bg-[#1877F2] hover:border-[#1877F2] hover:text-white',
    svg: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
      </svg>
    ),
  },
  {
    name: 'Instagram',
    href: 'https://www.instagram.com/officebazzarofficial/',
    hoverClass: 'hover:bg-gradient-to-tr hover:from-[#f09433] hover:via-[#dc2743] hover:to-[#bc1888] hover:border-transparent hover:text-white',
    svg: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
      </svg>
    ),
  },
  {
    name: 'YouTube',
    href: 'https://www.youtube.com/@officebazzare-storeprivate1512',
    hoverClass: 'hover:bg-[#FF0000] hover:border-[#FF0000] hover:text-white',
    svg: (
      <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" />
      </svg>
    ),
  },
];

export default function Footer() {
  const [showMobileHub, setShowMobileHub] = useState(false);
  const [showMobileMap, setShowMobileMap] = useState(false);
  const [showMobilePopular, setShowMobilePopular] = useState(false);

  return (
    <footer id="footer" className="w-full bg-[#0a192f] text-slate-300 pt-6 md:pt-10 pb-4 md:pb-6 border-t border-slate-800 overflow-x-clip">
      <h2 className="sr-only">Footer Navigation and Corporate Contact Information</h2>
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        {/* Main Grid: 2-Column Compact on Phones, 12-Column on Tablet/Desktop */}
        <div className="grid grid-cols-2 md:grid-cols-12 gap-x-4 gap-y-4 md:gap-6 lg:gap-8 pb-4 md:pb-7 border-b border-slate-800 items-start">
          {/* Col 1: Brand & Office Details (col-span-2 on mobile, lg: col-span-4) */}
          <div className="col-span-2 md:col-span-6 lg:col-span-4 space-y-2 md:space-y-2.5">
            {/* Brand Mark + Social Icons Row (Side-by-side on mobile, stacked naturally on desktop) */}
            <div className="flex items-center justify-between gap-3 md:block">
              <div className="h-7 flex items-center">
                <Link href="/" className="inline-block">
                  <Image
                    src="/images/officebazzar-logo-transparent.webp"
                    alt="OfficeBazzar Logo"
                    width={150}
                    height={34}
                    className="h-6.5 md:h-7 w-auto object-contain brightness-0 invert opacity-95"
                  />
                </Link>
              </div>

              {/* Mobile-inline Social Links */}
              <div className="flex md:hidden items-center gap-2 shrink-0">
                {SOCIAL_LINKS.map((item) => (
                  <a
                    key={`mobile-${item.name}`}
                    href={item.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={item.name}
                    className={`w-7 h-7 rounded-lg bg-slate-800/90 text-slate-300 border border-slate-700/80 flex items-center justify-center transition-all duration-200 active:scale-[0.95] focus:outline-none focus:ring-2 focus:ring-[#ea580c] shadow-2xs ${item.hoverClass}`}
                  >
                    {item.svg}
                  </a>
                ))}
              </div>
            </div>

            <p className="text-xs text-slate-400 max-w-sm leading-relaxed line-clamp-2 md:line-clamp-none">
              OfficeBazzar E-Store Private Limited is a corporate procurement partner for stationery, housekeeping chemicals, waste management bins, and printer consumables.
            </p>

            {/* Desktop Social Media Links */}
            <div className="hidden md:flex items-center gap-2 pt-0.5">
              {SOCIAL_LINKS.map((item) => (
                <a
                  key={item.name}
                  href={item.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={item.name}
                  className={`w-7.5 h-7.5 rounded-lg bg-slate-800/90 text-slate-300 border border-slate-700/80 flex items-center justify-center transition-all duration-200 hover:scale-105 focus:outline-none focus:ring-2 focus:ring-[#ea580c] focus:ring-offset-1 focus:ring-offset-[#0a192f] shadow-2xs ${item.hoverClass}`}
                >
                  {item.svg}
                </a>
              ))}
            </div>

            {/* Mobile-Only Accordion Toggle for Logistics Hub & Branches */}
            <button
              type="button"
              onClick={() => setShowMobileHub((prev) => !prev)}
              aria-expanded={showMobileHub}
              className="md:hidden w-full flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-slate-800/60 border border-slate-800 text-xs font-semibold text-slate-200 active:scale-[0.99] transition-transform"
            >
              <span className="inline-flex items-center gap-1.5 truncate">
                <MapPin className="w-3.5 h-3.5 text-[#ea580c] shrink-0" />
                <span>Chennai Hub &amp; Branches (4 Cities)</span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                  showMobileHub ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Logistics Hub, CIN & Branches (Always visible on md+, collapsible on mobile — 100% in DOM) */}
            <div
              className={`grid transition-all duration-200 md:grid-rows-[1fr] md:opacity-100 ${
                showMobileHub ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
              }`}
            >
              <div className="overflow-hidden">
                <div className="space-y-1 text-xs text-slate-400 pt-1 md:pt-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-white font-semibold">Central Logistics Hub:</span>
                    <a
                      href={GOOGLE_MAPS_VIEW_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#ea580c] hover:underline font-normal"
                    >
                      <MapPin className="w-3 h-3 text-[#ea580c]" />
                      <span>View on Maps</span>
                      <ExternalLink className="w-2.5 h-2.5 opacity-70" />
                    </a>
                  </div>
                  <p className="leading-relaxed text-slate-400">
                    Officebazzar Tower, No. 29/15, Subbedar Hussain Street, Royapettah, Chennai, Tamil Nadu — 600014, India
                  </p>
                  <div className="text-[11px] text-slate-500 pt-0.5">
                    CIN: U51909TN2021PTC142348 • 100% GST ITC Invoicing
                  </div>

                  {/* Branches Section */}
                  <div className="pt-1 space-y-0.5">
                    <div className="text-xs font-semibold text-white">
                      Branches
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-400">
                      <span>Chennai</span>
                      <span className="text-slate-600">•</span>
                      <span>Bangalore</span>
                      <span className="text-slate-600">•</span>
                      <span>Mumbai</span>
                      <span className="text-slate-600">•</span>
                      <span>Hyderabad</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Download Product Catalogue (PDF) — directly below Branches */}
            <div className="pt-1.5">
              <a
                href={CATALOGUE_PDF_URL}
                download="OfficeBazzar-Product-Catalogue.pdf"
                className="inline-flex items-center justify-center gap-1.5 w-full sm:w-auto py-2 px-3.5 bg-orange-600 hover:bg-orange-700 active:scale-[0.98] text-white border border-orange-500/40 font-semibold rounded-lg text-xs transition-all shadow-2xs"
              >
                <FileDown className="w-3.5 h-3.5 text-white shrink-0" />
                <span>Download Catalogue (PDF)</span>
              </a>
            </div>
          </div>

          {/* Col 2: Navigation Links (1 of 2 cols on mobile, lg: col-span-2) */}
          <div className="col-span-1 md:col-span-3 lg:col-span-2 space-y-1.5 md:space-y-2.5 min-w-0">
            <h3 className="text-xs font-semibold text-white h-6 md:h-7 flex items-center">
              Company
            </h3>
            <ul className="space-y-1 md:space-y-1.5 text-xs">
              <li>
                <Link href="/about" className="hover:text-emerald-400 transition-colors">
                  About Us
                </Link>
              </li>
              <li>
                <Link href="/blog" className="hover:text-emerald-400 transition-colors">
                  Latest Insights
                </Link>
              </li>
              <li>
                <Link href="/careers" className="hover:text-emerald-400 transition-colors">
                  Careers
                </Link>
              </li>
              <li>
                <Link href="/contact" className="hover:text-emerald-400 transition-colors">
                  Contact Us
                </Link>
              </li>
              <li>
                <Link href="/bulk-orders" className="hover:text-emerald-400 transition-colors">
                  Bulk Orders &amp; RFQ
                </Link>
              </li>
              <li>
                <Link href="/faq" className="hover:text-emerald-400 transition-colors">
                  Procurement FAQ
                </Link>
              </li>
            </ul>
          </div>

          {/* Col 3: Workplace Catalogue (2 of 2 cols on mobile, lg: col-span-3) */}
          <div className="col-span-1 md:col-span-3 lg:col-span-3 space-y-1.5 md:space-y-2.5 min-w-0">
            <h3 className="text-xs font-semibold text-white h-6 md:h-7 flex items-center">
              Workplace Supplies
            </h3>
            <ul className="space-y-1 md:space-y-1.5 text-xs">
              <li>
                <Link href="/categories" className="hover:text-emerald-400 transition-colors">
                  All Categories
                </Link>
              </li>
              <li>
                <Link href="/products" className="hover:text-emerald-400 transition-colors">
                  All Products
                </Link>
              </li>
              <li>
                <Link href="/category/office-stationery" className="hover:text-emerald-400 transition-colors">
                  Office Stationery
                </Link>
              </li>
              <li>
                <Link href="/category/housekeeping-hygiene" className="hover:text-emerald-400 transition-colors">
                  Housekeeping &amp; Hygiene
                </Link>
              </li>
              <li>
                <Link href="/category/printers-technology" className="hover:text-emerald-400 transition-colors">
                  Printers &amp; Technology
                </Link>
              </li>
              <li>
                <Link href="/category/packaging-supplies" className="hover:text-emerald-400 transition-colors">
                  Packaging Supplies
                </Link>
              </li>
            </ul>
          </div>

          {/* Col 4: Direct Enquiries & Location Map (col-span-2 on mobile, lg: col-span-3) */}
          <div className="col-span-2 md:col-span-12 lg:col-span-3 space-y-2 md:space-y-2.5 min-w-0">
            <h3 className="text-xs font-semibold text-white h-6 md:h-7 flex items-center">
              Direct Enquiries
            </h3>

            <div className="md:grid md:grid-cols-2 md:gap-6 lg:block lg:space-y-2.5">
              {/* Contact numbers & Request Quote */}
              <div className="space-y-1.5 md:space-y-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 md:block md:space-y-2">
                  <div className="flex items-center gap-1.5 md:gap-2">
                    <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <a href="tel:+917200800040" className="hover:text-emerald-400 transition-colors whitespace-nowrap">
                      +91 72008 00040
                    </a>
                  </div>
                  <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <a href="mailto:marketing@officebazzar.com" className="hover:text-emerald-400 transition-colors truncate">
                      marketing@officebazzar.com
                    </a>
                  </div>
                  <div className="hidden md:flex items-center gap-2 min-w-0">
                    <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <a href="mailto:sales4@officebazzar.com" className="hover:text-emerald-400 transition-colors truncate">
                      sales4@officebazzar.com
                    </a>
                  </div>
                </div>
                <div className="pt-1 md:pt-0.5">
                  <Link
                    href="/request-quote"
                    className="inline-flex items-center justify-center gap-1.5 w-full py-2 px-3 bg-[#16a34a] hover:bg-[#15803d] active:scale-[0.98] text-white font-semibold rounded-lg text-xs transition-all shadow-xs"
                  >
                    <span>Request a Quote</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>

              {/* Visit Our Location Map Section (Collapsible on mobile, always open on md+) */}
              <div className="mt-2 md:mt-0 lg:mt-2.5 pt-2 md:pt-0 lg:pt-2.5 border-t md:border-t-0 lg:border-t border-slate-800 space-y-1.5">
                <button
                  type="button"
                  onClick={() => setShowMobileMap((prev) => !prev)}
                  aria-expanded={showMobileMap}
                  className="md:hidden w-full flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-slate-800/60 border border-slate-800 text-xs font-semibold text-white active:scale-[0.99] transition-transform"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#ea580c] shrink-0" />
                    <span>Visit Our Location (Map &amp; Directions)</span>
                  </span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-200 ${
                      showMobileMap ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                <h4 className="hidden md:flex text-xs font-semibold text-white items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-[#ea580c] shrink-0" />
                  <span>Visit Our Location</span>
                </h4>

                <div
                  className={`grid transition-all duration-200 md:grid-rows-[1fr] md:opacity-100 ${
                    showMobileMap ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                  }`}
                >
                  <div className="overflow-hidden space-y-1.5">
                    {/* Direct Google Map Card with Top-Left Maps Badge & Native Lazy Loading */}
                    <div className="relative w-full h-24 sm:h-28 rounded-lg overflow-hidden border border-slate-700/80 bg-slate-900 shadow-inner group">
                      <iframe
                        title="OfficeBazzar Central Logistics Hub Location Map"
                        src={GOOGLE_MAPS_EMBED_URL}
                        className="w-full h-full border-0 filter contrast-[1.05] opacity-95 group-hover:opacity-100 transition-opacity"
                        loading="lazy"
                        allowFullScreen
                        referrerPolicy="no-referrer-when-downgrade"
                        aria-label="Google Map showing OfficeBazzar Tower in Royapettah Chennai"
                      />
                      <a
                        href={GOOGLE_MAPS_VIEW_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label="Open OfficeBazzar Tower in Google Maps"
                        className="absolute top-2 left-2 z-10 inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/95 hover:bg-white text-slate-800 text-[10px] font-semibold shadow-sm border border-slate-200/80 transition-colors"
                      >
                        <span>Maps</span>
                        <ExternalLink className="w-2.5 h-2.5 text-slate-600" />
                      </a>
                    </div>

                    {/* Get Directions Button - Edge-to-Edge Matching with Map */}
                    <a
                      href={GOOGLE_MAPS_DIRECTIONS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 w-full py-1.5 px-3 bg-slate-800 hover:bg-[#ea580c] text-slate-200 hover:text-white border border-slate-700 hover:border-[#ea580c] rounded-lg text-xs font-semibold transition-all shadow-2xs group"
                    >
                      <Navigation className="w-3.5 h-3.5 text-[#ea580c] group-hover:text-white transition-colors" />
                      <span>Get Directions</span>
                      <ExternalLink className="w-3 h-3 opacity-70 group-hover:opacity-100 transition-opacity" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Featured Corporate Supplies Internal Discovery Links (Collapsible on mobile, always open on md+) */}
        <div className="py-2.5 md:py-3.5 border-b border-slate-800/80">
          <button
            type="button"
            onClick={() => setShowMobilePopular((prev) => !prev)}
            aria-expanded={showMobilePopular}
            className="md:hidden w-full flex items-center justify-between text-[11px] font-semibold text-slate-300"
          >
            <span>Popular Corporate Supplies</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-200 ${
                showMobilePopular ? 'rotate-180' : ''
              }`}
            />
          </button>

          <div
            className={`grid transition-all duration-200 md:grid-rows-[1fr] md:opacity-100 ${
              showMobilePopular ? 'grid-rows-[1fr] opacity-100 pt-2' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden">
              <div className="flex flex-wrap items-center gap-x-3 md:gap-x-4 gap-y-1.5 text-[11px] text-slate-400">
                <span className="hidden md:inline text-slate-300 font-semibold">Popular Supplies:</span>
                <Link href="/product/tripod-stand" className="hover:text-emerald-400 transition-colors">
                  Tripod Stand
                </Link>
                <span className="text-slate-700">•</span>
                <Link href="/product/name-plate-plain-innofitt" className="hover:text-emerald-400 transition-colors">
                  Name Plate Plain (Innofitt)
                </Link>
                <span className="text-slate-700">•</span>
                <Link href="/product/stainless-steel-dustbin" className="hover:text-emerald-400 transition-colors">
                  Stainless Steel Dustbin
                </Link>
                <span className="text-slate-700">•</span>
                <Link href="/product/epson-ecotank-l6160-ink-tank-printer" className="hover:text-emerald-400 transition-colors">
                  Epson EcoTank L6160 Printer
                </Link>
                <span className="text-slate-700">•</span>
                <Link href="/product/lazzo-sanitary-cubes-drain-cleaner-ob-hou-2127" className="hover:text-emerald-400 transition-colors">
                  Lazzo Sanitary Cubes &amp; Drain Cleaner
                </Link>
                <span className="text-slate-700">•</span>
                <Link href="/product/tissue-paper-napkin" className="hover:text-emerald-400 transition-colors">
                  Tissue Paper Napkin
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Legal / Copyright Bar */}
        <div className="pt-3.5 md:pt-5 flex flex-col sm:flex-row items-center justify-between gap-2 md:gap-3 text-[11px] sm:text-xs text-slate-500">
          <div className="text-center sm:text-left leading-snug">
            © 2026 OfficeBazzar E-Store Private Limited.{' '}
            <a
              href="https://www.officebazzar.com"
              className="hover:text-slate-300 transition-colors"
            >
              www.officebazzar.com
            </a>
          </div>
          <div className="flex flex-wrap items-center justify-center sm:justify-end gap-x-2.5 sm:gap-x-4 gap-y-1 text-[11px]">
            <Link href="/privacy-policy" className="hover:text-slate-300 transition-colors">
              Privacy Policy
            </Link>
            <span className="text-slate-700">•</span>
            <Link href="/terms" className="hover:text-slate-300 transition-colors">
              Terms &amp; Conditions
            </Link>
            <span className="text-slate-700">•</span>
            <Link href="/shipping-policy" className="hover:text-slate-300 transition-colors">
              Shipping &amp; Delivery
            </Link>
            <span className="text-slate-700">•</span>
            <Link href="/returns-refunds" className="hover:text-slate-300 transition-colors">
              Returns &amp; Refunds
            </Link>
            <span className="text-slate-700">•</span>
            <Link href="/cancellation-policy" className="hover:text-slate-300 transition-colors">
              Cancellation Policy
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
