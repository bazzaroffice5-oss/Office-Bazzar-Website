'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import {
  ShoppingCart,
  Check,
  Heart,
  Play,
  ClipboardCheck,
  Shield,
  Ruler,
  Package,
  Building2,
  Droplets,
  Gauge,
  BadgeCheck,
} from 'lucide-react';
import { Brand, Product } from '@/types';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { getBrandLogoUrl } from '@/lib/utils/brandLogos';
import { getCanonicalProductImages, getProductImageFallbackChain, advanceImageFallbackOnElement, cleanProductName, getStandardizedProductSpecs, getAboutThisItemBullets } from '@/lib/utils/image';
import ProductCard from './ProductCard';

interface ProductDetailClientProps {
  product: Product;
  relatedProducts: Product[];
  brand?: Brand | null;
}

function resolveProductVideoSource(rawUrl?: string | null): { type: 'iframe' | 'video'; src: string } | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  let trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^(?:www\.|youtube\.com|youtu\.be|vimeo\.com|player\.vimeo\.com|res\.cloudinary\.com)/i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return null;
    }
  }

  // YouTube (watch, youtu.be, shorts, live, embed)
  const ytMatch = trimmed.match(
    /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  if (ytMatch && ytMatch[1]) {
    return {
      type: 'iframe',
      src: `https://www.youtube-nocookie.com/embed/${ytMatch[1]}?rel=0`,
    };
  }

  // Vimeo
  const vimeoMatch = trimmed.match(/vimeo\.com\/(?:video\/)?(\d+)/i);
  if (vimeoMatch && vimeoMatch[1]) {
    return {
      type: 'iframe',
      src: `https://player.vimeo.com/video/${vimeoMatch[1]}`,
    };
  }

  // Direct MP4 / WebM / Cloudinary video stream
  return {
    type: 'video',
    src: trimmed,
  };
}

type AboutIconKey =
  | 'workflow'
  | 'material'
  | 'size'
  | 'pack'
  | 'workplace'
  | 'hygiene'
  | 'performance'
  | 'verified';

const ABOUT_ICON_ORDER: AboutIconKey[] = [
  'workflow',
  'material',
  'size',
  'pack',
  'workplace',
  'performance',
  'hygiene',
  'verified',
];

function pickAboutBulletIconKey(
  highlight: string,
  text: string,
  usedKeys: Set<AboutIconKey>
): AboutIconKey {
  const h = String(highlight ?? '').trim().toLowerCase();
  const combined = `${h} ${String(text ?? '').toLowerCase()}`;

  const matchSemantic = (source: string): AboutIconKey | null => {
    if (/\b(workflow|utility|essential|stationery|application)\b/.test(source)) return 'workflow';
    if (/\b(material|build|construction|durab|steel|plastic|aluminum|aluminium|cotton|fabric|wire-o|binding)\b/.test(source)) return 'material';
    if (/\b(size|capacity|dimension|fit|gsm|litre|liter|ml|a4|foolscap|volume|weight|tier)\b/.test(source)) return 'size';
    if (/\b(pack|supply|uom|bulk|replenish|box|carton|dispatch|packaging|transit|sealing|refill|stock)\b/.test(source)) return 'pack';
    if (/\b(workplace|facilit|office|compatibility|desk|commercial|pantry|washroom|department)\b/.test(source)) return 'workplace';
    if (/\b(hygiene|clean|sanitiz|fresh|wash|disinfect|surface)\b/.test(source)) return 'hygiene';
    if (/\b(output|speed|performance|precision|print|toner|ink|tech)\b/.test(source)) return 'performance';
    return null;
  };

  // 1. Match strictly on HIGHLIGHT first so body keywords (e.g. "durable" in workflow copy) never cause duplicate icons
  const fromHighlight = matchSemantic(h);
  if (fromHighlight && !usedKeys.has(fromHighlight)) {
    usedKeys.add(fromHighlight);
    return fromHighlight;
  }

  // 2. Fallback to combined text if highlight is custom/blank
  const fromCombined = matchSemantic(combined);
  if (fromCombined && !usedKeys.has(fromCombined)) {
    usedKeys.add(fromCombined);
    return fromCombined;
  }

  // 3. Guaranteed non-repeating fallback across all bullets in the list
  const nextUnused = ABOUT_ICON_ORDER.find((k) => !usedKeys.has(k)) || 'verified';
  usedKeys.add(nextUnused);
  return nextUnused;
}

function renderAboutBulletIcon(iconKey: AboutIconKey) {
  const baseClass = 'w-4 h-4 mt-[3px] shrink-0';
  switch (iconKey) {
    case 'workflow':
      return <ClipboardCheck className={`${baseClass} text-[#2563EB]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'material':
      return <Shield className={`${baseClass} text-[#0F766E]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'size':
      return <Ruler className={`${baseClass} text-[#B45309]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'pack':
      return <Package className={`${baseClass} text-[#0369A1]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'workplace':
      return <Building2 className={`${baseClass} text-[#4F46E5]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'hygiene':
      return <Droplets className={`${baseClass} text-[#0E7490]`} strokeWidth={1.85} aria-hidden="true" />;
    case 'performance':
      return <Gauge className={`${baseClass} text-[#15803D]`} strokeWidth={1.85} aria-hidden="true" />;
    default:
      return <BadgeCheck className={`${baseClass} text-[#475569]`} strokeWidth={1.85} aria-hidden="true" />;
  }
}

export default function ProductDetailClient({
  product,
  relatedProducts,
  brand,
}: ProductDetailClientProps) {
  const { addToCart, items } = useCart();
  const { isInWishlist, toggleWishlist } = useWishlist();
  const [addedFeedback, setAddedFeedback] = useState(false);

  // Active media selector: strictly reads this product's canonical image(s) (matches OG & JSON-LD) + optional video
  const productImages = getCanonicalProductImages(product);
  const videoSource = resolveProductVideoSource(product.videoUrl);
  const [activeImage, setActiveImage] = useState<string>(productImages[0]);
  const [activeMediaIndex, setActiveMediaIndex] = useState<number>(0);
  const [heroFallbackIdx, setHeroFallbackIdx] = useState<number>(0);
  const heroImgRef = React.useRef<HTMLImageElement | null>(null);
  const heroFallbackChain = React.useMemo(
    () => getProductImageFallbackChain(product, activeImage),
    [product, activeImage]
  );
  const resolvedHeroSrc =
    heroFallbackChain[Math.min(heroFallbackIdx, heroFallbackChain.length - 1)];
  const [isShowingVideo, setIsShowingVideo] = useState<boolean>(false);

  const advanceHeroFallback = React.useCallback(() => {
    setHeroFallbackIdx((prev) =>
      prev + 1 < heroFallbackChain.length ? prev + 1 : prev
    );
  }, [heroFallbackChain.length]);

  // Synchronize when product or images prop updates dynamically
  React.useEffect(() => {
    const nextImages = getCanonicalProductImages(product);
    setActiveImage(nextImages[0]);
    setActiveMediaIndex(0);
    setHeroFallbackIdx(0);
    setIsShowingVideo(false);
  }, [product]);

  // Hydration safety: if the SSR hero image already errored or decoded at 0px before hydration, advance immediately
  React.useEffect(() => {
    if (isShowingVideo) return;
    const img = heroImgRef.current;
    if (img && img.complete && img.naturalWidth === 0) {
      advanceHeroFallback();
    }
  }, [resolvedHeroSrc, isShowingVideo, advanceHeroFallback]);

  const inWishlist = isInWishlist(product.id);
  const cartItem = items.find((i) => i.product.id === product.id);

  // Resolve brand logo
  const brandLogo = getBrandLogoUrl(product.brandName, brand?.logoUrl);

  // Navigation Links
  const categoryHref = `/category/${product.categoryId}`;
  const subcategoryHref = product.subcategoryId
    ? `/category/${product.categoryId}?sub=${product.subcategoryId}`
    : null;
  const brandHref = brand?.slug
    ? `/products?brand=${brand.slug}`
    : `/products?brand=${encodeURIComponent(product.brandName || '')}`;

  const handleAddToCart = () => {
    addToCart(product, product.minOrderQuantity || 1);
    setAddedFeedback(true);
    setTimeout(() => setAddedFeedback(false), 2000);
  };

  const handleToggleWishlist = () => {
    toggleWishlist(product);
  };

  return (
    <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10 py-6 md:py-8 text-[#111827]">
      {/* 1. Breadcrumbs */}
      <nav
        aria-label="Breadcrumb"
        className="flex items-center space-x-1.5 text-xs text-[#526174] mb-6 flex-wrap gap-y-1 font-normal"
      >
        <Link href="/categories" className="text-[#526174] hover:text-[#163A5F] transition-colors">
          Categories
        </Link>
        <span className="text-[#526174]/40">/</span>

        {product.categoryName && (
          <>
            <Link href={categoryHref} className="text-[#526174] hover:text-[#163A5F] transition-colors">
              {product.categoryName}
            </Link>
            <span className="text-[#526174]/40">/</span>
          </>
        )}

        {product.subcategoryName && subcategoryHref && (
          <>
            <Link href={subcategoryHref} className="text-[#526174] hover:text-[#163A5F] transition-colors">
              {product.subcategoryName}
            </Link>
            <span className="text-[#526174]/40">/</span>
          </>
        )}

        <span className="font-semibold text-[#111827] truncate max-w-xs sm:max-w-md">
          {cleanProductName(product.name) || product.name}
        </span>
      </nav>

      {/* 2. Main Product Section (Two-Column Layout) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left Column — Amazon-Style Left Vertical Thumbnail Rail + Balanced Main Viewer */}
        <div className="md:col-span-5 lg:col-span-5 flex flex-col">
          <div className="flex flex-col-reverse sm:flex-row items-start gap-3">
            {/* Vertical Left Thumbnail Strip (up to 4 images + optional Video tile) */}
            {(productImages.length > 1 || Boolean(videoSource)) && (
              <div className="flex sm:flex-col items-center gap-2 overflow-x-auto sm:overflow-x-visible w-full sm:w-[68px] shrink-0 pb-1 sm:pb-0 scrollbar-thin">
                {productImages.slice(0, 4).map((img, idx) => {
                  const isSelected = !isShowingVideo && activeMediaIndex === idx;
                  return (
                    <button
                      key={`${img}-${idx}`}
                      type="button"
                      onClick={() => {
                        setIsShowingVideo(false);
                        setActiveMediaIndex(idx);
                        setActiveImage(img);
                        setHeroFallbackIdx(0);
                      }}
                      aria-label={`View image ${idx + 1} of ${cleanProductName(product.name) || product.name}`}
                      className="group flex flex-col items-center shrink-0 cursor-pointer focus:outline-none"
                    >
                      <div
                        className={`relative w-14 h-14 rounded-xl border p-1 bg-white overflow-hidden transition-all ${
                          isSelected
                            ? 'border-[#F97316] ring-2 ring-[#F97316]/30 shadow-xs'
                            : 'border-[#E2EBE3] hover:border-[#163A5F]/40'
                        }`}
                      >
                        <Image
                          ref={(el) => {
                            if (el && el.complete && el.naturalWidth === 0) {
                              advanceImageFallbackOnElement(el, getProductImageFallbackChain(product, img));
                            }
                          }}
                          src={img}
                          alt={`${cleanProductName(product.name) || product.name} image ${idx + 1}`}
                          fill
                          loading="eager"
                          decoding="sync"
                          sizes="56px"
                          className="object-contain p-0.5"
                          onLoad={(e) => {
                            if (e.currentTarget.naturalWidth === 0) {
                              advanceImageFallbackOnElement(e.currentTarget, getProductImageFallbackChain(product, img));
                            }
                          }}
                          onError={(e) => {
                            advanceImageFallbackOnElement(e.currentTarget, getProductImageFallbackChain(product, img));
                          }}
                        />
                      </div>
                    </button>
                  );
                })}

                {videoSource && (
                  <button
                    type="button"
                    onClick={() => setIsShowingVideo(true)}
                    className="flex flex-col items-center gap-0.5 shrink-0 cursor-pointer focus:outline-none"
                  >
                    <div
                      className={`relative w-14 h-14 rounded-xl border bg-slate-900 flex items-center justify-center overflow-hidden transition-all ${
                        isShowingVideo
                          ? 'border-[#F97316] ring-2 ring-[#F97316]/30 shadow-xs'
                          : 'border-[#E2EBE3] hover:border-[#163A5F]/60'
                      }`}
                    >
                      <div className="w-7 h-7 rounded-full bg-[#F97316] text-white flex items-center justify-center shadow-sm">
                        <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-semibold leading-tight ${
                        isShowingVideo ? 'text-[#F97316]' : 'text-[#526174]'
                      }`}
                    >
                      Video
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Main Preview Frame — Balanced, Compact Product Sizing */}
            <div className="flex-1 w-full max-w-[360px] sm:max-w-[390px] mx-auto aspect-square min-h-[260px] rounded-2xl border border-[#E2EBE3] bg-white p-5 sm:p-7 flex items-center justify-center relative overflow-hidden shadow-xs">
              {isShowingVideo && videoSource ? (
                videoSource.type === 'iframe' ? (
                  <iframe
                    src={videoSource.src}
                    title={`${product.name} Product Video`}
                    className="w-full h-full rounded-xl border-0"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <video
                    src={videoSource.src}
                    controls
                    playsInline
                    poster={productImages[0]}
                    className="w-full h-full object-contain rounded-xl bg-black"
                  />
                )
              ) : (
                <Image
                  ref={heroImgRef}
                  src={resolvedHeroSrc}
                  alt={cleanProductName(product.name) || product.name}
                  fill
                  priority
                  loading="eager"
                  decoding="sync"
                  fetchPriority="high"
                  sizes="(max-width: 768px) 85vw, 380px"
                  className="object-contain p-5 sm:p-7 transition-transform duration-300 hover:scale-[1.03]"
                  onLoad={(e) => {
                    if (e.currentTarget.naturalWidth === 0) {
                      advanceHeroFallback();
                    }
                  }}
                  onError={advanceHeroFallback}
                />
              )}
            </div>
          </div>
        </div>

        {/* Right Column — Product Details */}
        <div className="md:col-span-7 lg:col-span-7 flex flex-col space-y-5">
          {/* Brand Header & Logo */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <Link
              href={brandHref}
              className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-[#F97316] hover:text-[#F97316]/80 transition-colors"
            >
              {brandLogo && (
                <div className="relative h-7 w-12 shrink-0 bg-white border border-[#E2EBE3] rounded-md p-0.5 flex items-center justify-center shadow-2xs">
                  <Image
                    src={brandLogo}
                    alt={product.brandName}
                    fill
                    className="object-contain p-0.5"
                  />
                </div>
              )}
              <span>{product.brandName}</span>
            </Link>

            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#526174] bg-white px-2.5 py-0.5 rounded-md border border-[#E2EBE3]">
              Corporate Catalogue
            </span>
          </div>

          {/* Clean Concise Product Heading (no leading "Online", no parenthesized SKU/code suffixes) */}
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111827] leading-snug tracking-tight">
            {(() => {
              const rawName = cleanProductName(product.name) || (product.name || '').trim();
              const maxBaseLen = 64;
              return rawName.length > maxBaseLen
                ? rawName.slice(0, maxBaseLen).replace(/\s+\S*$/, '').replace(/[-,|/&\s]+$/, '')
                : rawName;
            })()}
          </h1>

          {/* About this item — Amazon-Style Scannable Bullet List */}
          {(() => {
            const aboutBullets = getAboutThisItemBullets({
              name: cleanProductName(product.name) || product.name,
              brandName: product.brandName,
              categoryId: product.categoryId,
              categoryName: product.categoryName,
              subcategoryName: product.subcategoryName,
              packSize: product.packSize,
              description: product.description,
              highlights: product.highlights,
              specifications: product.specifications,
            });

            if (aboutBullets.length === 0) return null;

            const usedIconKeys = new Set<AboutIconKey>();

            return (
              <section className="pt-1 space-y-2.5">
                <h2 className="text-sm font-bold text-[#111827] tracking-tight">
                  About this item
                </h2>
                <ul className="space-y-2 text-sm text-[#374151] leading-relaxed">
                  {aboutBullets.map((bullet, idx) => {
                    const iconKey = pickAboutBulletIconKey(
                      bullet.highlight,
                      bullet.text,
                      usedIconKeys
                    );
                    return (
                      <li
                        key={`${bullet.highlight || 'item'}-${idx}`}
                        className="flex items-start gap-2.5"
                      >
                        {renderAboutBulletIcon(iconKey)}
                        <span className="min-w-0">
                          {bullet.highlight ? (
                            <>
                              <span className="font-semibold text-[#111827]">
                                {bullet.highlight} :-{' '}
                              </span>
                              <span>{bullet.text}</span>
                            </>
                          ) : (
                            <span>{bullet.text}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })()}

          {/* Standardized 5 Product Specifications (always renders all 5 clean rows; hides internal OB-... / GST / HSN / Unit in Business codes) */}
          {(() => {
            const specs = getStandardizedProductSpecs(product);
            const standardizedRows: Array<[string, string]> = [
              ['Brand', specs.Brand],
              ['Model / Variant', specs['Model / Variant']],
              ['Material / Build', specs['Material / Build']],
              ['Size / Capacity', specs['Size / Capacity']],
              ['Pack Size / UOM', specs['Pack Size / UOM']],
            ].filter(([, val]) => Boolean(val && val.trim().length > 0)) as Array<[string, string]>;

            if (standardizedRows.length === 0) return null;

            return (
              <section className="pt-1 space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827]">
                  Product Specifications
                </h2>
                <div className="border border-[#E2EBE3] rounded-2xl overflow-hidden bg-white text-xs sm:text-sm shadow-2xs">
                  <dl className="divide-y divide-[#E2EBE3]">
                    {standardizedRows.map(([label, value], rowIdx) => (
                      <div
                        key={label}
                        className={`grid grid-cols-1 sm:grid-cols-12 px-4 py-2.5 gap-1 sm:gap-4 ${
                          rowIdx % 2 === 0 ? 'bg-[#F8FBF9]' : 'bg-white'
                        }`}
                      >
                        <dt className="sm:col-span-5 font-semibold text-[#111827]">{label}</dt>
                        <dd className="sm:col-span-7 text-[#526174] break-words">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </section>
            );
          })()}

          {/* Action Buttons: Wishlist & Add Cart (Quote Cart) */}
          <div className="pt-4 flex flex-wrap items-center gap-3">
            {/* Wishlist Button */}
            <button
              type="button"
              onClick={handleToggleWishlist}
              aria-label={inWishlist ? 'Remove from wishlist' : 'Add to wishlist'}
              className={`flex h-11 items-center justify-center space-x-2 px-5 rounded-xl border text-sm font-semibold transition-all duration-200 cursor-pointer ${
                inWishlist
                  ? 'border-rose-500 bg-rose-50 text-rose-600 hover:bg-rose-100'
                  : 'border-[#163A5F] text-[#163A5F] hover:border-[#163A5F] hover:bg-[#163A5F] hover:text-white'
              }`}
            >
              <Heart className={`w-4 h-4 ${inWishlist ? 'fill-rose-500 text-rose-500' : ''}`} />
              <span>{inWishlist ? 'In Wishlist' : 'Wishlist'}</span>
            </button>

            {/* Add Cart Button */}
            <button
              type="button"
              onClick={handleAddToCart}
              aria-label="Add Cart"
              className={`flex h-11 items-center justify-center space-x-2 px-6 rounded-xl text-sm font-bold text-white shadow-md transition-all duration-200 cursor-pointer ${
                addedFeedback
                  ? 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-600/20'
                  : 'bg-[#F97316] hover:bg-[#F97316]/90 shadow-[#F97316]/25'
              }`}
            >
              {addedFeedback ? (
                <>
                  <Check className="w-4 h-4 stroke-[3]" />
                  <span>Added to Quote Cart</span>
                </>
              ) : (
                <>
                  <ShoppingCart className="w-4 h-4 stroke-[2.5]" />
                  <span>Add Cart</span>
                </>
              )}
            </button>

            {cartItem && !addedFeedback && (
              <Link
                href="/cart"
                className="text-xs font-semibold text-[#526174] hover:text-[#F97316] underline ml-2 cursor-pointer transition-colors"
                title="View Dedicated Quote Cart"
              >
                In quote cart: {cartItem.quantity} (View Cart)
              </Link>
            )}
          </div>
        </div>
      </div>

      {/* 3. Similar Products Section */}
      {relatedProducts.length > 0 && (
        <section
          className="mt-10 sm:mt-12 pt-8 border-t border-[#E2EBE3]"
          aria-labelledby="similar-products-heading"
        >
          <div className="flex items-center justify-between mb-4">
            <h2
              id="similar-products-heading"
              className="text-lg sm:text-xl font-bold text-[#111827]"
            >
              Similar Procurement Products
            </h2>
            <Link
              href={categoryHref}
              className="text-xs font-semibold text-[#F97316] hover:underline"
            >
              View More in {product.categoryName} →
            </Link>
          </div>

          <div className="relative w-full">
            <div className="flex space-x-4 overflow-x-auto pb-4 scrollbar-thin scrollbar-thumb-gray-200 -mx-4 px-4 sm:mx-0 sm:px-0">
              {relatedProducts.map((rel) => (
                <div key={rel.id} className="w-48 sm:w-52 shrink-0">
                  <ProductCard product={rel} eager />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
