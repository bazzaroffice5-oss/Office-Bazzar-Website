'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useSearchParams, usePathname, useRouter } from 'next/navigation';
import {
  ChevronRight,
  ArrowLeft,
  ArrowRight,
  Package,
} from 'lucide-react';
import ProductCard from '@/components/product/ProductCard';
import WindowPagination from '@/components/ui/WindowPagination';
import { Product, Category, Subcategory } from '@/types';

interface CategoryLandingClientProps {
  category: Category;
  initialProducts?: Product[];
  totalProducts?: number;
  currentPage?: number;
  totalPages?: number;
  subcategoryCounts?: Record<string, number>;
  categoryProductCount?: number;
  initialView?: string;
  initialSub?: string;
  baseRoute?: string;
}

const getCategoryAllProductsDescription = (cat: Category) => {
  const count = cat.subcategories?.length || 8;
  switch (cat.slug) {
    case 'housekeeping-hygiene':
      return `Browse our complete Housekeeping & Hygiene catalogue across all ${count} specialized washroom, cleaning chemical, and facility hygiene sub-categories.`;
    case 'office-stationery':
      return `Browse our complete Office Stationery catalogue across all ${count} desk organization, paper, and workplace writing supply sub-categories.`;
    case 'printers-technology':
      return `Browse our complete Printers & Technology catalogue across all ${count} laser toners, machine peripherals, and computer consumable sub-categories.`;
    case 'packaging-supplies':
      return `Browse our complete Packaging Supplies catalogue across all ${count} protective cushioning, strapping, and heavy-duty carton tape sub-categories.`;
    default:
      return `Browse all ${cat.name} products across all ${count} sub-categories with direct wholesale pricing and GST input credit.`;
  }
};

export default function CategoryLandingClient({
  category,
  initialProducts = [],
  totalProducts = 0,
  currentPage = 1,
  totalPages = 1,
  subcategoryCounts = {},
  categoryProductCount = 0,
  initialView,
  initialSub,
  baseRoute = '/category',
}: CategoryLandingClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const pathname = usePathname();

  // Read current view & sub from URL search params with fallback to initial props
  const viewParam = searchParams.get('view') || initialView || '';
  const subParam = searchParams.get('sub') || initialSub || '';

  // Determine if product listing mode is active
  const isViewingAll = viewParam === 'all' || viewParam === 'products';
  const activeSubcategory: Subcategory | undefined = useMemo(() => {
    if (!subParam) return undefined;
    return category.subcategories?.find(
      (s) => s.slug === subParam || s.id === subParam
    );
  }, [category, subParam]);

  const isProductListingOpen = Boolean(isViewingAll || activeSubcategory);

  // Navigation helpers
  const resolvedBaseRoute =
    pathname?.startsWith('/shop/categories')
      ? '/shop/categories'
      : pathname?.startsWith('/category')
      ? '/category'
      : baseRoute;

  const categoryBaseUrl = `${resolvedBaseRoute}/${category.slug}`;

  // Track scroll position continuously for this category route (debounced)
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
  }, [currentPage, subParam, viewParam]);

  // Restore scroll position when returning to this category route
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
          const t2 = setTimeout(() => {
            window.scrollTo({ top: y, behavior: 'instant' });
          }, 220);
          return () => {
            clearTimeout(t1);
            clearTimeout(t2);
          };
        }
      }
    } catch {}
  }, [currentPage, subParam, viewParam]);

  // ==========================================
  // VIEW 1: CATEGORY-SPECIFIC LANDING PAGE
  // Subcategory Grid matching reference design
  // ==========================================
  if (!isProductListingOpen) {
    const cards = [
      {
        id: 'all-products',
        name: 'All Products',
        href: `${categoryBaseUrl}?view=all`,
        imageUrl: category.imageUrl || '/images/categories/office-supplies-stationery.jpg',
        description: getCategoryAllProductsDescription(category),
      },
      ...(category.subcategories || []).map((sub) => ({
        id: sub.id,
        name: sub.name,
        href: `${categoryBaseUrl}?sub=${sub.slug}`,
        imageUrl: sub.imageUrl || category.imageUrl || '/images/categories/office-supplies-stationery.jpg',
        description: sub.description,
      })),
    ];

    return (
      <div className="w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-10">
        {/* Breadcrumb Navigation: Home → Main Category */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center flex-wrap gap-1.5 text-xs sm:text-sm text-[#526174] mb-6"
        >
          <Link href="/" className="hover:text-[#163A5F] transition-colors font-medium">
            Home
          </Link>
          <ChevronRight className="w-3.5 h-3.5 text-[#526174]/50 shrink-0" />
          <span className="font-semibold text-[#111827] truncate">
            {category.name}
          </span>
        </nav>

        {/* Centered Category Heading with orange underline */}
        <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-12 px-2">
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold text-[#111827] tracking-tight">
            {category.name}
          </h1>
          <div className="w-16 h-[3px] bg-[#F97316] mx-auto mt-3 rounded-full" />
          {category.description && (
            <p className="text-xs sm:text-sm text-[#526174] mt-3 font-normal max-w-xl mx-auto leading-relaxed">
              {category.description}
            </p>
          )}
        </div>

        {/* Category Cards in Responsive Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-6">
          {cards.map((card, index) => (
            <Link
              key={card.id}
              href={card.href}
              className="group relative flex flex-col w-full aspect-[4/3] rounded-2xl overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 hover:-translate-y-1.5 bg-slate-100 border border-[#E2EBE3] hover:border-[#163A5F]/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#163A5F] focus-visible:ring-offset-2"
            >
              {/* Category Image with Smooth Hover Zoom */}
              <Image
                src={card.imageUrl}
                alt={`${card.name} Category`}
                fill
                priority={index < 2}
                loading={index < 2 ? undefined : 'lazy'}
                className="object-cover object-center transition-transform duration-700 ease-out group-hover:scale-105"
                sizes="(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw"
              />

              {/* Subtle Overall Gradient/Tint on Hover */}
              <div className="absolute inset-0 bg-slate-900/15 group-hover:bg-slate-900/25 transition-colors duration-300" />

              {/* Bottom Gradient Overlay with Category Name & Description */}
              <div className="absolute inset-x-0 bottom-0 z-10 pt-16 pb-4 sm:pb-5 px-4 sm:px-5 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-white tracking-tight drop-shadow-sm group-hover:text-blue-100 transition-colors leading-snug">
                    {card.name}
                  </h2>
                  <ArrowRight className="w-4 h-4 text-white/80 group-hover:text-white group-hover:translate-x-1 transition-all shrink-0" />
                </div>
                {card.description && (
                  <p className="text-xs text-slate-200/90 line-clamp-2 mt-1 font-normal drop-shadow-sm leading-relaxed">
                    {card.description}
                  </p>
                )}
              </div>
            </Link>
          ))}
        </div>

        {/* Concise Category Procurement Overview & Featured Corporate Supplies */}
        <section className="mt-12 bg-white rounded-2xl border border-[#E2EBE3] p-6 sm:p-8 text-xs sm:text-sm text-[#526174] leading-relaxed space-y-4">
          <h2 className="text-base sm:text-lg font-bold text-[#111827]">
            Bulk B2B Procurement for {category.name}
          </h2>
          <p>
            Office Bazzar delivers institutional-grade {category.name.toLowerCase()} for corporate offices, facilities management teams, and multi-location enterprises across India. Select any specialized subcategory above or open the complete catalogue to add items directly to your quotation cart.
          </p>
          {category.slug === 'printers-technology' && (
            <p>
              Our Printers &amp; Technology division covers genuine and compatible laser toner cartridges, ink bottles, currency counting machines, heavy-duty paper shredders, laminators, thermal billing rolls, and desk IT peripherals tested for high-volume corporate duty cycles.
            </p>
          )}
          {category.slug === 'packaging-supplies' && (
            <p>
              Our Packaging Supplies division supports warehouses, e-commerce dispatch centers, and industrial logistics with high-tack BOPP self-adhesive carton tapes, stretch film rolls, bubble wrap cushioning, corrugated boxes, and strapping supplies in bulk master cartons.
            </p>
          )}
          {category.slug === 'housekeeping-hygiene' && (
            <p>
              Our Housekeeping &amp; Hygiene division supplies commercial washroom dispensers, Diversey Taski and Hi-Clean cleaning chemicals, air freshener dispensers, industrial dustbins, microfiber cloths, scrubbers, and mopping equipment built for commercial facilities and hospitals.
            </p>
          )}
          {category.slug === 'office-stationery' && (
            <p>
              Our Office Stationery division covers daily workplace replenishment including A4 copier paper, cardboard tag files, lever arch box files, writing instruments, desk organizers, staplers, and pantry disposables for streamlined monthly corporate supply.
            </p>
          )}
          <p>
            All corporate orders include GST-compliant B2B tax invoices with full Input Tax Credit (ITC) documentation, dedicated account coordination, and reliable dispatch from our fulfillment warehouses in Chennai, Bengaluru, Hyderabad, and Mumbai.
          </p>

          {/* Direct Links to Popular & Specialized Institutional Products */}
          <div className="pt-3 border-t border-[#E2EBE3]">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#111827] mb-2.5">
              Popular {category.name} Products
            </h3>
            <div className="flex flex-wrap gap-2">
              {category.slug === 'housekeeping-hygiene' && (
                <>
                  <Link href="/product/air-freshener-dispenser-led" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Air Freshener Dispenser LED
                  </Link>
                  <Link href="/product/ob-023-ss-toilet-roll-dispenser" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    SS Toilet Roll Dispenser
                  </Link>
                  <Link href="/product/ob-003-shoe-cover-dispenser" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Shoe Cover Dispenser
                  </Link>
                  <Link href="/product/ob-060-cloth-washing-brush" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Cloth Washing Brush
                  </Link>
                </>
              )}
              {category.slug === 'printers-technology' && (
                <>
                  <Link href="/product/gobbler-px9900-currency-counting-machine" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Gobbler PX9900 Currency Counting Machine
                  </Link>
                  <Link href="/category/printers-technology?view=all" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    All Printers &amp; Technology Supplies
                  </Link>
                </>
              )}
              {category.slug === 'office-stationery' && (
                <>
                  <Link href="/product/cardboard-tag-file" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Cardboard Tag File
                  </Link>
                  <Link href="/product/ob-004-paper-cup-dispenser" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                    Paper Cup Dispenser
                  </Link>
                </>
              )}
              {category.slug === 'packaging-supplies' && (
                <Link href="/category/packaging-supplies?view=all" className="px-3 py-1.5 rounded-lg bg-[#EFF6F0] text-[#163A5F] hover:bg-[#163A5F] hover:text-white text-xs font-medium transition-colors">
                  Browse All Packaging Supplies
                </Link>
              )}
              <Link href="/request-quote" className="px-3 py-1.5 rounded-lg bg-orange-50 text-[#ea580c] hover:bg-[#ea580c] hover:text-white text-xs font-semibold transition-colors">
                Request Bulk Quotation →
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  // ==========================================
  // VIEW 2: PRODUCT LISTING PAGE
  // Opens ONLY after user selects "All Products" or a Subcategory
  // ==========================================
  const baseActiveTitle = isViewingAll
    ? `All ${category.name} Products`
    : activeSubcategory
    ? `${activeSubcategory.name} — ${category.name}`
    : category.name;
  const activeTitle = currentPage > 1 ? `${baseActiveTitle} - Page ${currentPage}` : baseActiveTitle;
  const activeSubtitle = isViewingAll
    ? `Displaying all ${totalProducts} products across ${category.subcategories?.length || 0} subcategories in ${category.name}`
    : `Displaying all ${totalProducts} products in ${activeSubcategory?.name}`;

  const SUBCATEGORY_BUYING_GUIDES: Record<string, { heading: string; summary: string; bullets: string[] }> = {
    'office-pantry-essentials': {
      heading: 'Corporate Pantry & Breakroom Procurement Guide',
      summary:
        'Office Bazzar supplies institutional office pantry essentials—including hot/cold beverage consumables, paper cups, stirrers, tissue dispensers, and food-grade serving supplies—for corporate offices, IT parks, and hospitality lounges across India.',
      bullets: [
        'Consolidated monthly replenishment with 100% GST input tax credit invoicing.',
        'Hygienically packed bulk cartons engineered for high-footfall corporate cafeterias.',
        'Consistent multi-branch pricing across Chennai, Bengaluru, Mumbai, and Hyderabad.',
      ],
    },
    'floor-marking-safety-tapes': {
      heading: 'Industrial Floor Marking & Safety Tape Specifications',
      summary:
        'Source high-visibility PVC floor marking tapes, hazard warning rolls, and anti-skid lane delimiters built for warehouses, manufacturing bays, and logistics hubs that require durable 5S workplace safety compliance.',
      bullets: [
        'High-tack rubber/acrylic adhesives resist forklift traffic, moisture, and routine floor scrubbing.',
        'Available in standard yellow-black hazard, solid safety colors, and custom width rolls.',
        'Volume carton discounts and fast pan-India dispatch from our Royapettah fulfillment center.',
      ],
    },
    'adhesives-packaging-tools': {
      heading: 'B2B Adhesives, Tape Dispensers & Dispatch Tools',
      summary:
        'Equip your dispatch desk and packaging floor with heavy-duty BOPP tape dispensers, industrial adhesives, carton cutters, and strapping tools designed for fast, repeatable e-commerce and warehouse fulfillment.',
      bullets: [
        'Ergonomic steel-frame dispensers and heavy-duty blades minimize operator fatigue during peak dispatch.',
        'Compatible with standard 2-inch and 3-inch BOPP, masking, and reinforced gummed tapes.',
        'Bulk procurement support with verified GST billing and dedicated corporate account managers.',
      ],
    },
  };
  const activeSubGuide = activeSubcategory
    ? SUBCATEGORY_BUYING_GUIDES[activeSubcategory.slug] || {
        heading: `${activeSubcategory.name} — Corporate Buying Overview`,
        summary: `Office Bazzar provides genuine ${activeSubcategory.name.toLowerCase()} under ${category.name} for corporate offices, hospitals, educational institutions, and industrial facilities across India with verified GST tax invoicing.`,
        bullets: [
          'Direct institutional pricing and bulk rate contracts for recurring monthly consumption.',
          'Quality-checked stock with dependable pan-India logistics and dedicated fleet delivery in Chennai.',
          'Add multiple SKUs to your quotation cart to receive an itemized B2B proforma invoice.',
        ],
      }
    : null;

  const getPageUrl = (p: number) => {
    const params = new URLSearchParams();
    if (viewParam) params.set('view', viewParam);
    if (subParam) params.set('sub', subParam);
    if (p > 1) params.set('page', p.toString());
    const q = params.toString();
    return `${categoryBaseUrl}${q ? `?${q}` : ''}`;
  };

  const handlePageChange = (p: number) => {
    const targetUrl = getPageUrl(p);
    router.push(targetUrl);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 100, behavior: 'instant' });
    }
  };

  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 md:py-10">
      {/* Breadcrumb Navigation: Home → Main Category → All Products / Subcategory */}
      <nav
        aria-label="Breadcrumb"
        className="flex items-center flex-wrap gap-1.5 text-xs sm:text-sm text-[#526174] mb-6"
      >
        <Link href="/" className="hover:text-[#163A5F] transition-colors font-medium">
          Home
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-[#526174]/50 shrink-0" />
        <Link
          href={categoryBaseUrl} prefetch={true}
          className="hover:text-[#163A5F] transition-colors font-medium"
        >
          {category.name}
        </Link>
        <ChevronRight className="w-3.5 h-3.5 text-[#526174]/50 shrink-0" />
        <span className="font-semibold text-[#163A5F] truncate">
          {isViewingAll ? 'All Products' : (activeSubcategory?.name || 'Products')}
        </span>
      </nav>

      {/* Listing Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-6 mb-6 border-b border-[#E2EBE3] gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#111827] tracking-tight">
            {activeTitle}
          </h1>
          <p className="text-sm text-[#526174] mt-1 font-normal">
            {activeSubtitle}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Back to Category Landing Page */}
          <Link
            href={categoryBaseUrl}
            className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold text-[#163A5F] hover:text-[#163A5F]/90 bg-[#EFF6F0] hover:bg-[#EDF5EF] px-3.5 py-1.5 rounded-full transition-colors border border-[#E2EBE3]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to {category.name}</span>
          </Link>

          {/* Product count badge */}
          <span className="text-xs sm:text-sm font-medium text-[#526174] bg-white px-3 py-1 rounded-full border border-[#E2EBE3]">
            <strong className="text-[#163A5F] font-semibold">{totalProducts}</strong> products
          </span>
        </div>
      </div>

      {/* Subcategory Filter Switcher Tabs / Pills */}
      <div className="flex flex-wrap items-center gap-2 mb-8 pb-2 border-b border-[#E2EBE3]">
        <Link
          href={`${categoryBaseUrl}?view=all`}
          className={`px-4 py-2 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 ${
            isViewingAll
              ? 'bg-[#163A5F] text-white shadow-xs'
              : 'bg-white border border-[#E2EBE3] text-[#526174] hover:border-[#163A5F] hover:text-[#163A5F] hover:bg-[#EDF5EF]'
          }`}
        >
          <span>All {category.name}</span>
          <span
            className={`text-[11px] px-1.5 py-0.5 rounded-full font-semibold ${
              isViewingAll ? 'bg-white/20 text-white' : 'bg-[#EFF6F0] text-[#526174]'
            }`}
          >
            {categoryProductCount}
          </span>
        </Link>

        {category.subcategories?.map((sub) => {
          const isSelected = subParam === sub.slug || subParam === sub.id;
          const count = subcategoryCounts[sub.slug] || sub.itemCount || 0;

          return (
            <Link
              key={sub.id}
              href={`${categoryBaseUrl}?sub=${sub.slug}`}
              className={`px-4 py-2 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 ${
                isSelected
                  ? 'bg-[#163A5F] text-white shadow-xs'
                  : 'bg-white border border-[#E2EBE3] text-[#526174] hover:border-[#163A5F] hover:text-[#163A5F] hover:bg-[#EDF5EF]'
              }`}
            >
              <span>{sub.name}</span>
              <span
                className={`text-[11px] px-1.5 py-0.5 rounded-full font-semibold ${
                  isSelected ? 'bg-white/20 text-white' : 'bg-[#EFF6F0] text-[#526174]'
                }`}
              >
                {count}
              </span>
            </Link>
          );
        })}
      </div>

      {/* Responsive Product Cards Grid */}
      <h2 className="sr-only">{activeTitle} Catalogue</h2>
      {initialProducts.length === 0 ? (
        <div className="w-full bg-white rounded-2xl border border-[#E2EBE3] p-8 sm:p-12 text-center space-y-4 my-8">
          <div className="w-14 h-14 rounded-full bg-[#EFF6F0] text-[#163A5F] mx-auto flex items-center justify-center">
            <Package className="w-7 h-7 text-[#526174]" />
          </div>
          <h2 className="text-xl font-bold text-[#111827]">
            {totalProducts === 0 ? 'Corporate Catalogue Available on RFQ' : 'No products found on this page'}
          </h2>
          <p className="text-sm text-[#526174] max-w-lg mx-auto">
            {totalProducts === 0
              ? `${category.name} supplies are available under our Annual Rate Contract (ARC) and bulk B2B procurement agreements. Submit an RFQ with your requirement specs.`
              : `There are currently no catalog items matching this filter page. You can request custom quotes or view all items in ${category.name}.`}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Link
              href="/request-quote"
              className="inline-flex items-center gap-2 bg-[#163A5F] hover:bg-[#163A5F]/90 text-white text-xs sm:text-sm font-semibold px-5 py-2.5 rounded-xl shadow-xs transition-colors cursor-pointer"
            >
              <span>Request Corporate Quote</span>
            </Link>
            <Link
              href={categoryBaseUrl}
              className="inline-flex items-center gap-2 bg-[#EFF6F0] hover:bg-[#EDF5EF] text-[#163A5F] text-xs sm:text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors cursor-pointer border border-[#E2EBE3]"
            >
              <span>Back to {category.name}</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-6 w-full">
          {initialProducts.map((product, index) => (
            <ProductCard key={product.id} product={product} priority={index < 2} />
          ))}
        </div>
      )}

      {/* Window-Based Pagination Controls (Max 6 pages at a time) */}
      <WindowPagination
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={handlePageChange}
        getPageUrl={getPageUrl}
        className="mt-12 pb-8"
      />

      {/* Original B2B Subcategory Buying Guide & Procurement Context */}
      {activeSubGuide && (
        <section className="mt-6 mb-4 p-6 sm:p-7 rounded-2xl bg-white border border-[#E2EBE3] shadow-2xs space-y-3">
          <h2 className="text-lg sm:text-xl font-bold text-[#111827] tracking-tight">
            {activeSubGuide.heading}
          </h2>
          <p className="text-xs sm:text-sm text-[#526174] leading-relaxed max-w-4xl">
            {activeSubGuide.summary}
          </p>
          <ul className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1 text-xs text-[#334155]">
            {activeSubGuide.bullets.map((bullet, i) => (
              <li key={i} className="p-3 rounded-xl bg-[#F5FAF6] border border-[#E2EBE3] leading-relaxed">
                {bullet}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
