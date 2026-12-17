'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ShoppingCart, Check, Heart, ShieldCheck, Play } from 'lucide-react';
import { Brand, Product } from '@/types';
import { useCart } from '@/context/CartContext';
import { useWishlist } from '@/context/WishlistContext';
import { getBrandLogoUrl } from '@/lib/utils/brandLogos';
import { getVersionedImageUrl, getCanonicalProductImages, FALLBACK_PRODUCT_IMAGE, isBoilerplateProductDescription, buildSimpleProductDescription } from '@/lib/utils/image';
import ProductCard from './ProductCard';

interface ProductDetailClientProps {
  product: Product;
  relatedProducts: Product[];
  brand?: Brand | null;
}

const FALLBACK_IMAGE = FALLBACK_PRODUCT_IMAGE;

function getGalleryViewLabel(index: number): string {
  if (index === 0) return 'Front View';
  if (index === 1) return 'Back View';
  return `View ${index + 1}`;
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
  const [isShowingVideo, setIsShowingVideo] = useState<boolean>(false);

  // Synchronize when product or images prop updates dynamically
  React.useEffect(() => {
    const nextImages = getCanonicalProductImages(product);
    setActiveImage(nextImages[0]);
    setActiveMediaIndex(0);
    setIsShowingVideo(false);
  }, [product]);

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
          {product.name}
        </span>
      </nav>

      {/* 2. Main Product Section (Two-Column Layout) */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-8 lg:gap-12 items-start">
        {/* Left Column — Amazon/Flipkart-Style Multi-Image & Video Gallery */}
        <div className="md:col-span-5 lg:col-span-5 flex flex-col space-y-4">
          <div className="w-full aspect-square rounded-2xl border border-[#E2EBE3] bg-white p-6 flex items-center justify-center relative overflow-hidden shadow-xs">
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
              <>
                <Image
                  src={activeImage}
                  alt={`${product.name} — ${getGalleryViewLabel(activeMediaIndex)}`}
                  fill
                  priority
                  fetchPriority="high"
                  sizes="(max-width: 768px) 100vw, 480px"
                  className="object-contain p-4 transition-transform duration-300 hover:scale-105"
                  onError={() => setActiveImage(getVersionedImageUrl(FALLBACK_IMAGE))}
                />
                {(productImages.length > 1 || Boolean(videoSource)) && (
                  <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-slate-900/75 text-white text-[10px] font-semibold tracking-wide backdrop-blur-xs">
                    {getGalleryViewLabel(activeMediaIndex)}
                  </span>
                )}
              </>
            )}
          </div>

          {/* Thumbnail Strip (Front, Back, Additional Views + Product Video) */}
          {(productImages.length > 1 || Boolean(videoSource)) && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1 scrollbar-thin">
              {productImages.map((img, idx) => {
                const isSelected = !isShowingVideo && activeMediaIndex === idx;
                return (
                  <button
                    key={`${img}-${idx}`}
                    type="button"
                    onClick={() => {
                      setIsShowingVideo(false);
                      setActiveMediaIndex(idx);
                      setActiveImage(img);
                    }}
                    className={`group flex flex-col items-center gap-1 shrink-0 cursor-pointer focus:outline-none`}
                  >
                    <div
                      className={`relative w-16 h-16 rounded-xl border p-1 bg-white overflow-hidden transition-all ${
                        isSelected
                          ? 'border-[#F97316] ring-2 ring-[#F97316]/30 shadow-xs'
                          : 'border-[#E2EBE3] hover:border-[#163A5F]/40'
                      }`}
                    >
                      <Image
                        src={img}
                        alt={`${product.name} ${getGalleryViewLabel(idx)}`}
                        fill
                        loading="lazy"
                        sizes="64px"
                        className="object-contain p-0.5"
                      />
                    </div>
                    <span
                      className={`text-[10px] font-semibold ${
                        isSelected ? 'text-[#F97316]' : 'text-[#526174]'
                      }`}
                    >
                      {idx === 0 ? 'Front' : idx === 1 ? 'Back' : `View ${idx + 1}`}
                    </span>
                  </button>
                );
              })}

              {videoSource && (
                <button
                  type="button"
                  onClick={() => setIsShowingVideo(true)}
                  className="flex flex-col items-center gap-1 shrink-0 cursor-pointer focus:outline-none"
                >
                  <div
                    className={`relative w-16 h-16 rounded-xl border bg-slate-900 flex items-center justify-center overflow-hidden transition-all ${
                      isShowingVideo
                        ? 'border-[#F97316] ring-2 ring-[#F97316]/30 shadow-xs'
                        : 'border-[#E2EBE3] hover:border-[#163A5F]/60'
                    }`}
                  >
                    <div className="w-8 h-8 rounded-full bg-[#F97316] text-white flex items-center justify-center shadow-sm">
                      <Play className="w-4 h-4 fill-white ml-0.5" />
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-semibold ${
                      isShowingVideo ? 'text-[#F97316]' : 'text-[#526174]'
                    }`}
                  >
                    Video
                  </span>
                </button>
              )}
            </div>
          )}

          {/* OfficeBazzar Authenticity Badge */}
          <div className="p-3.5 rounded-xl bg-[#EFF6F0] border border-[#E2EBE3] flex items-center justify-center gap-2 text-xs text-[#163A5F] font-medium text-center">
            <ShieldCheck className="w-4 h-4 text-[#F97316] shrink-0" />
            <span>OfficeBazzar Certified Procurement • Royapettah Fulfillment Hub</span>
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

          {/* Unique Concise Product Heading (keeps H1 <= 65 chars while full title appears in specs & metadata) */}
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#111827] leading-snug tracking-tight">
            {(() => {
              const rawName = (product.name || '').trim();
              const maxBaseLen = 54;
              const conciseName =
                rawName.length > maxBaseLen
                  ? rawName.slice(0, maxBaseLen).replace(/\s+\S*$/, '').replace(/[-,|/&\s]+$/, '')
                  : rawName;
              const showSku =
                product.sku &&
                !conciseName.toLowerCase().includes(product.sku.toLowerCase()) &&
                conciseName.length + product.sku.length + 3 <= 68;
              return (
                <>
                  {conciseName}
                  {showSku ? (
                    <span className="text-base sm:text-lg font-semibold text-[#526174] ml-2">
                      ({product.sku})
                    </span>
                  ) : null}
                </>
              );
            })()}
          </h1>

          {/* Key Specifications & Metadata Table */}
          <div className="bg-[#EFF6F0] border border-[#E2EBE3] rounded-2xl p-4 sm:p-5 space-y-3">
            {/* Product Name */}
            <div className="flex items-baseline text-xs sm:text-sm">
              <span className="w-36 font-semibold text-[#111827] shrink-0">Product Name:</span>
              <span className="font-normal text-[#526174] break-words">{product.name}</span>
            </div>

            {/* Product Code / SKU */}
            <div className="flex items-baseline text-xs sm:text-sm">
              <span className="w-36 font-semibold text-[#111827] shrink-0">Product Code:</span>
              <span className="font-mono font-medium text-[#111827] px-2 py-0.5 rounded bg-white border border-[#E2EBE3] text-xs">
                {product.sku || product.id}
              </span>
            </div>

            {/* Unit in Business */}
            <div className="flex items-baseline text-xs sm:text-sm">
              <span className="w-36 font-semibold text-[#111827] shrink-0">Unit in Business:</span>
              <span className="font-semibold text-[#111827]">{product.packSize || 'Standard Pack'}</span>
            </div>

            {/* Category */}
            <div className="flex items-baseline text-xs sm:text-sm">
              <span className="w-36 font-semibold text-[#111827] shrink-0">Category:</span>
              <Link
                href={categoryHref}
                className="font-medium text-[#163A5F] hover:underline"
              >
                {product.categoryName}
              </Link>
            </div>

            {/* Brand */}
            <div className="flex items-baseline text-xs sm:text-sm">
              <span className="w-36 font-semibold text-[#111827] shrink-0">Brand:</span>
              <Link
                href={brandHref}
                className="font-medium text-[#163A5F] hover:underline"
              >
                {product.brandName}
              </Link>
            </div>
          </div>

          {/* Product Overview — Clean 2-Line Product-Specific Description */}
          {(() => {
            const descContext = {
              name: product.name,
              brandName: product.brandName,
              categoryName: product.categoryName,
              subcategoryName: product.subcategoryName,
              packSize: product.packSize,
            };
            const overviewText = !isBoilerplateProductDescription(product.description, descContext)
              ? (product.description || '').trim()
              : buildSimpleProductDescription(descContext);

            if (!overviewText) return null;

            return (
              <div className="pt-2 text-sm text-[#526174] leading-relaxed space-y-1.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827]">
                  Product Overview
                </h2>
                <p className="whitespace-pre-line">{overviewText}</p>
              </div>
            );
          })()}

          {/* Amazon / Flipkart Style Structured Product Specifications */}
          {(() => {
            const IGNORED_KEYS = new Set([
              'source',
              'catalogueCode',
              'cataloguePage',
              'catalogueReferencePage',
              'brand',
              'category',
              'subcategory',
              'inventoryStatus',
              '0', '1', '2', '3', '4', '5',
            ]);
            const formatKey = (k: string) => {
              if (k === 'specs') return 'Technical Specifications';
              if (k === 'stockVerification') return 'Verification Status';
              return k
                .replace(/[_-]+/g, ' ')
                .replace(/([a-z])([A-Z])/g, '$1 $2')
                .replace(/\b\w/g, (c) => c.toUpperCase());
            };

            const customSpecRows: Array<[string, string]> = product.specifications
              ? Object.entries(product.specifications)
                  .filter(
                    ([k, v]) =>
                      !IGNORED_KEYS.has(k) &&
                      (typeof v === 'string' || typeof v === 'number') &&
                      String(v).trim().length > 0 &&
                      isNaN(Number(k))
                  )
                  .map(([k, v]) => [formatKey(k), String(v).trim()])
              : [];

            const seenLabels = new Set(customSpecRows.map(([label]) => label.toLowerCase()));
            const coreSpecRows: Array<[string, string]> = [];
            const pushCore = (label: string, val?: string | number | null) => {
              const s = val !== undefined && val !== null ? String(val).trim() : '';
              if (s && !seenLabels.has(label.toLowerCase())) {
                seenLabels.add(label.toLowerCase());
                coreSpecRows.push([label, s]);
              }
            };
            pushCore('Brand', product.brandName);
            pushCore('SKU / Product Code', product.sku || product.id);
            pushCore('Category', product.categoryName);
            if (product.subcategoryName) pushCore('Subcategory', product.subcategoryName);
            pushCore('Pack Size / Unit', product.packSize || 'Standard Pack');
            if (product.hsnCode) pushCore('HSN Code', product.hsnCode);

            const allSpecRows = [...customSpecRows, ...coreSpecRows];
            if (allSpecRows.length === 0) return null;

            return (
              <section className="pt-2 space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[#111827]">
                  Product Specifications
                </h2>
                <div className="border border-[#E2EBE3] rounded-2xl overflow-hidden bg-white text-xs sm:text-sm shadow-2xs">
                  <dl className="divide-y divide-[#E2EBE3]">
                    {allSpecRows.map(([label, value], rowIdx) => (
                      <div
                        key={`${label}-${rowIdx}`}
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
                  <ProductCard product={rel} />
                </div>
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
