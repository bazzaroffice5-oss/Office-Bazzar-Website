'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Package,
  CheckCircle2,
  Clock,
  Search,
  Plus,
  Edit3,
  Trash2,
  ExternalLink,
  LogOut,
  UploadCloud,
  X,
  AlertCircle,
  AlertTriangle,
  RefreshCw,
  Loader2,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  FolderTree,
  Eye,
  EyeOff,
  FileText,
  ArrowUp,
  ArrowDown,
  Lock,
  Unlock,
} from 'lucide-react';
import { Product } from '@/types';
import {
  resolveProductImageUrl,
  normalizeProductImageUrl,
  getProductImageFallbackChain,
  advanceImageFallbackOnElement,
  FALLBACK_PRODUCT_IMAGE,
  getAboutThisItemBullets,
  getStandardizedProductSpecs,
  generateUnifiedProductCopyAndSpecs,
  isGenericSpecPlaceholder,
  pickRepresentativeB2bSize,
  normalizePackSize,
  type AboutThisItemBullet,
} from '@/lib/utils/image';

export interface AdminProduct extends Product {
  isDeleted?: boolean;
  zohoProductId?: string;
}

interface ProductAdminDashboardClientProps {
  initialProducts: AdminProduct[];
  adminEmail: string;
}

const CATEGORIES = [
  { id: 'all', name: 'All Categories' },
  { id: 'office-stationery', name: 'Office Stationery' },
  { id: 'housekeeping-hygiene', name: 'Housekeeping & Hygiene' },
  { id: 'packaging-supplies', name: 'Packaging Supplies' },
  { id: 'printers-technology', name: 'Printers & Technology' },
];

const SUBCATEGORIES_BY_CATEGORY: Record<string, { id: string; name: string }[]> = {
  'office-stationery': [
    { id: 'writing-instruments', name: 'Writing Instruments' },
    { id: 'paper-notebooks', name: 'Paper & Notebooks' },
    { id: 'files-office-organization', name: 'Files & Office Organization' },
    { id: 'desk-accessories-tools', name: 'Desk Organization & Tools' },
    { id: 'boards-visual-display', name: 'Boards & Visual Display' },
    { id: 'office-pantry-essentials', name: 'Office Pantry Essentials' },
  ],
  'housekeeping-hygiene': [
    { id: 'cleaning-chemicals', name: 'Cleaning Chemicals & Detergents' },
    { id: 'washroom-dispensers', name: 'Washroom Hygiene & Dispensers' },
    { id: 'tissue-papers-rolls', name: 'Tissue Papers & Rolls' },
    { id: 'dustbins-waste-handling', name: 'Dustbins & Waste Handling' },
    { id: 'mops-floor-wipers', name: 'Mops & Floor Wipers' },
    { id: 'cloths-scrubbers-brushes', name: 'Cleaning Cloths, Scrubbers & Brushes' },
    { id: 'cleaning-equipment-trolleys', name: 'Cleaning Equipment & Trolleys' },
    { id: 'air-fresheners-care', name: 'Air Fresheners & Washroom Care' },
    { id: 'safety-maintenance', name: 'Safety & Facility Maintenance' },
  ],
  'printers-technology': [
    { id: 'laser-toner-cartridges', name: 'Laser Toner Cartridges' },
    { id: 'ink-cartridges-supplies', name: 'Ink Cartridges & Print Supplies' },
    { id: 'paper-shredders', name: 'Paper Shredding Machines' },
    { id: 'currency-counting-machines', name: 'Currency Counting Machines' },
    { id: 'it-peripherals-machines', name: 'IT Peripherals & Office Machines' },
  ],
  'packaging-supplies': [
    { id: 'bopp-packaging-tapes', name: 'BOPP Packaging Tapes' },
    { id: 'protective-packaging-cushioning', name: 'Protective Packaging & Cushioning' },
    { id: 'box-strapping-banding', name: 'Box Strapping & Banding Rolls' },
    { id: 'floor-marking-safety-tapes', name: 'Floor Marking & Safety Tapes' },
    { id: 'adhesives-packaging-tools', name: 'Adhesives & Packaging Tools' },
  ],
};

function resolveAdminCategory(slugOrId?: string): { id: string; name: string } {
  if (!slugOrId) return { id: 'office-stationery', name: 'Office Stationery' };
  const s = String(slugOrId ?? '').toLowerCase().trim();
  if (
    s.includes('housekeep') ||
    s.includes('hygiene') ||
    s.includes('clean') ||
    s.includes('taski') ||
    s.includes('bin') ||
    s.includes('tissue') ||
    s.includes('towel') ||
    s.includes('mop') ||
    s.includes('wiper') ||
    s.includes('cloth') ||
    s.includes('dispenser') ||
    s.includes('sanitizer') ||
    s.includes('handwash') ||
    s.includes('hand wash') ||
    s.includes('disinfect') ||
    s.includes('phenyl') ||
    s.includes('sponge') ||
    s.includes('freshener') ||
    s.includes('safety') ||
    s.includes('ppe') ||
    s.includes('mask') ||
    s.includes('glove')
  ) {
    return { id: 'housekeeping-hygiene', name: 'Housekeeping & Hygiene' };
  }
  if (
    s.includes('printer') ||
    s.includes('tech') ||
    s.includes('toner') ||
    s.includes('cartridge') ||
    s.includes('consumable') ||
    s.includes('shredder') ||
    s.includes('currency') ||
    s.includes('ink') ||
    s.includes('scanner') ||
    s.includes('calculator') ||
    s.includes('keyboard') ||
    s.includes('projector') ||
    s.includes('metal detector') ||
    s.includes('cable') ||
    s.includes('ups')
  ) {
    return { id: 'printers-technology', name: 'Printers & Technology' };
  }
  if (
    s.includes('packag') ||
    s.includes('dispatch') ||
    s.includes('tape') ||
    s.includes('bubble') ||
    s.includes('stretch film') ||
    s.includes('strapping') ||
    s.includes('corrugated') ||
    s.includes('carton') ||
    s.includes('courier bag') ||
    s.includes('mailer')
  ) {
    return { id: 'packaging-supplies', name: 'Packaging Supplies' };
  }
  return { id: 'office-stationery', name: 'Office Stationery' };
}

export default function ProductAdminDashboardClient({
  initialProducts,
  adminEmail,
}: ProductAdminDashboardClientProps) {
  const [products, setProducts] = useState<AdminProduct[]>(initialProducts);
  const deletedKeysRef = useRef<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [selectedStatus, setSelectedStatus] = useState<'all' | 'published' | 'draft' | 'unpublished'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageJumpInput, setPageJumpInput] = useState('');
  const [hasHydratedUrlState, setHasHydratedUrlState] = useState(false);
  const pageSize = 25;

  // Hydrate initial page & filter state cleanly from URL query params (?page=&category=&status=&search=)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('search') || '';
      const cat = params.get('category') || 'all';
      const st = params.get('status') || 'all';
      const pg = parseInt(params.get('page') || '1', 10);

      if (q) setSearchQuery(q);
      if (cat && cat !== 'all') setSelectedCategory(cat);
      if (st === 'published' || st === 'draft' || st === 'unpublished') {
        setSelectedStatus(st);
      }
      if (!isNaN(pg) && pg > 1) {
        setCurrentPage(pg);
      }
    } catch {}
    setHasHydratedUrlState(true);
  }, []);

  // Sync page & active filters cleanly to URL query params without triggering full reloads or server refetches
  useEffect(() => {
    if (!hasHydratedUrlState || typeof window === 'undefined') return;
    try {
      const params = new URLSearchParams();
      if (currentPage > 1) params.set('page', String(currentPage));
      if (selectedCategory && selectedCategory !== 'all') params.set('category', selectedCategory);
      if (selectedStatus && selectedStatus !== 'all') params.set('status', selectedStatus);
      if (searchQuery.trim()) params.set('search', searchQuery.trim());
      const qs = params.toString();
      const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
      const currentUrl = `${window.location.pathname}${window.location.search}`;
      if (nextUrl !== currentUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {}
  }, [hasHydratedUrlState, currentPage, selectedCategory, selectedStatus, searchQuery]);

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<AdminProduct | null>(null);
  const [viewingProduct, setViewingProduct] = useState<AdminProduct | null>(null);
  const [deletingProduct, setDeletingProduct] = useState<AdminProduct | null>(null);

  // Form states for Add / Edit
  const [formName, setFormName] = useState('');
  const [formSku, setFormSku] = useState('');
  const [formCategoryId, setFormCategoryId] = useState('office-stationery');
  const [formCategoryName, setFormCategoryName] = useState('Office Stationery');
  const [formSubcategoryName, setFormSubcategoryName] = useState('');
  const [formBrand, setFormBrand] = useState('OfficeBazzar');
  const [formPackSize, setFormPackSize] = useState('1 Pack');
  const [formAboutBullets, setFormAboutBullets] = useState<AboutThisItemBullet[]>([]);
  const [aboutAutoGenerated, setAboutAutoGenerated] = useState(false);
  const [aboutToneIndex, setAboutToneIndex] = useState(0);
  const [formPrice, setFormPrice] = useState<string>('');
  const [formPublishStatus, setFormPublishStatus] = useState<'published' | 'draft' | 'unpublished'>('published');
  const router = useRouter();
  const [formImageFile, setFormImageFile] = useState<File | null>(null);
  const [formImageUrl, setFormImageUrl] = useState('');
  const [formImagePreview, setFormImagePreview] = useState<string | null>(null);
  const [formBackImageFile, setFormBackImageFile] = useState<File | null>(null);
  const [formBackImageUrl, setFormBackImageUrl] = useState('');
  const [formBackImagePreview, setFormBackImagePreview] = useState<string | null>(null);
  const [formView3File, setFormView3File] = useState<File | null>(null);
  const [formView3Url, setFormView3Url] = useState('');
  const [formView3Preview, setFormView3Preview] = useState<string | null>(null);
  const [formView4File, setFormView4File] = useState<File | null>(null);
  const [formView4Url, setFormView4Url] = useState('');
  const [formView4Preview, setFormView4Preview] = useState<string | null>(null);
  const [formExtraImageUrls, setFormExtraImageUrls] = useState<string[]>([]);
  const [formExtraImageFiles, setFormExtraImageFiles] = useState<File[]>([]);
  const [formVideoUrl, setFormVideoUrl] = useState('');
  const [formSpecRows, setFormSpecRows] = useState<Array<{ key: string; value: string }>>([]);
  const [lockedSpecKeys, setLockedSpecKeys] = useState<Record<string, boolean>>({});
  const [autoRemoveBg, setAutoRemoveBg] = useState(true);
  const [imageBadge, setImageBadge] = useState<string | null>(null);

  const SPEC_PRESETS = [
    'Brand',
    'Model / Variant',
    'Material / Build',
    'Size / Capacity',
    'Pack Size / UOM',
  ];

  const getActiveImageHints = (): string[] => {
    const hints: string[] = [];
    if (formImageFile?.name) hints.push(formImageFile.name);
    if (formImageUrl.trim()) hints.push(formImageUrl.trim());
    if (formBackImageFile?.name) hints.push(formBackImageFile.name);
    if (formBackImageUrl.trim()) hints.push(formBackImageUrl.trim());
    if (formView3File?.name) hints.push(formView3File.name);
    if (formView3Url.trim()) hints.push(formView3Url.trim());
    if (formView4File?.name) hints.push(formView4File.name);
    if (formView4Url.trim()) hints.push(formView4Url.trim());
    for (const u of formExtraImageUrls) {
      if (u.trim()) hints.push(u.trim());
    }
    for (const f of formExtraImageFiles) {
      if (f?.name) hints.push(f.name);
    }
    return hints;
  };

  const buildSpecificationsObject = (): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const row of formSpecRows) {
      const k = row.key.trim();
      const v = row.value.trim();
      if (!k || !v) continue;
      if (isPlaceholderSpecValue(v)) continue;
      out[k] = v;
    }
    return out;
  };

  const serializeAboutBullets = (bullets: AboutThisItemBullet[]): string[] => {
    return bullets
      .map((b) => {
        const h = String(b?.highlight ?? '').trim().toUpperCase();
        const t = b.text.trim();
        if (!t) return '';
        return h ? `${h} :- ${t}` : t;
      })
      .filter(Boolean)
      .slice(0, 6);
  };

  const cleanSpecValue = (val: string): string =>
    val
      .replace(/\s+/g, ' ')
      .replace(/[,;:\-–—\u2026]+$/g, '')
      .replace(/\.{2,}$/g, '')
      .trim();

  const isForbiddenSpecLabel = (val: string): boolean => {
    const t = val.trim();
    return /^(?:verify on pack|check label|on request)/i.test(t);
  };

  const isPlaceholderSpecValue = (val: string): boolean => {
    const t = val.trim();
    if (!t || isForbiddenSpecLabel(t) || /\b(?:commercial|standard)\b/i.test(t) || isGenericSpecPlaceholder(t)) {
      return true;
    }
    const hasRealUnit =
      /\b(?:\d+(?:\.\d+)?[\s-]*(?:cm|mm|m|in|inch|inches|ft|l|ml|ltr|ltrs|litre|litres|liter|liters|g|gm|gms|kg|gsm|pcs|pieces|sheets?|pages?|ply|pulls?|rolls?|units?)|a[345]|f\/s|foolscap|legal)\b/i.test(
        t
      );
    if (!hasRealUnit && /\b(?:medium|small|large|compact|regular|assorted|universal)\b/i.test(t)) {
      return true;
    }
    return false;
  };

  const clampHighlightLabel = (raw: string, maxLen = 22): string => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    const cut = clean.slice(0, maxLen);
    const lastSpace = cut.lastIndexOf(' ');
    return (lastSpace >= 6 ? cut.slice(0, lastSpace) : cut).replace(/[&/,:;\-–—]+$/g, '').trim();
  };

  const extractSizeAndPackFromBulletsAndFacts = (
    bullets: AboutThisItemBullet[],
    facts?: { size?: string; packSize?: string } | null
  ): { size: string; packSize: string } => {
    const bulletText = bullets.map((b) => `${b.highlight} ${b.text}`).join(' ');
    let size = facts?.size && !isPlaceholderSpecValue(facts.size) ? cleanSpecValue(facts.size) : '';
    if (!size && bulletText) {
      const capMatch = bulletText.match(
        /\b(\d+(?:\.\d+)?[\s-]*(?:ml|l|ltrs?|litres?|liters?|g|gm|gms|kg|gsm|mm|cm|inch|inches|ft))\b/i
      );
      if (capMatch?.[1]) {
        const normalized = capMatch[1]
          .replace(/[\s-]+/g, ' ')
          .replace(/\bltrs?\b|\blitres?\b|\bliters?\b/i, 'L')
          .replace(/\bml\b/i, 'ml')
          .replace(/\bgms?\b/i, 'g')
          .replace(/\bgsm\b/i, 'GSM')
          .trim();
        if (normalized && !isPlaceholderSpecValue(normalized)) {
          size = normalized;
        }
      }
    }

    let packSize =
      facts?.packSize && !isPlaceholderSpecValue(facts.packSize) ? cleanSpecValue(facts.packSize) : '';
    if (!packSize && bulletText) {
      const packMatch =
        bulletText.match(/\b((?:pack|box|set|carton|case|bundle|roll|strip|pouch|jar|can|bottle|ream)\s+of\s+\d+(?:\s*(?:pcs|pieces|units|sheets|rolls|pens|pads|bags|bottles))?)\b/i) ||
        bulletText.match(/\b(\d+\s*[x×]\s*\d+(?:\.\d+)?\s*(?:ml|l|g|kg|pcs|sheets|rolls))\b/i) ||
        bulletText.match(/\b(\d+\s*(?:unit|units|pc|pcs|piece|pieces|roll|rolls|pack|packs|box|boxes|set|sets|ream|reams|bottle|bottles|can|cans))\b/i);
      if (packMatch?.[1]) {
        const rawPack = packMatch[1].replace(/\s+/g, ' ').trim();
        const formatted = rawPack.charAt(0).toUpperCase() + rawPack.slice(1);
        if (formatted && !isPlaceholderSpecValue(formatted)) {
          packSize = formatted;
        }
      }
    }
    return { size, packSize };
  };

  const sanitizeGeneratedBullets = (
    bullets: AboutThisItemBullet[]
  ): AboutThisItemBullet[] => {
    const placeholderRegex = /\b(?:verify on pack(?:\s*\/\s*on request)?|check label\s*\/\s*on request|standard commercial)\b/i;
    const rawPrefixRegex =
      /^(?:brand\s*(?:and|&)\s*category|material\s*(?:and|&)\s*build|pack\s*size(?:\s*\/\s*uom)?|size\s*(?:and|&)\s*pack\s*size|size\s*(?:and|&)\s*capacity|intended\s*use)\s*[:\-–—]+\s*/i;
    const highlightMap: Record<string, string> = {
      'BRAND AND CATEGORY': 'PRODUCT OVERVIEW',
      'BRAND & CATEGORY': 'PRODUCT OVERVIEW',
      'MATERIAL AND BUILD': 'BUILD & FINISH',
      'MATERIAL & BUILD': 'BUILD & FINISH',
      'PACK SIZE': 'PACKAGING',
      'PACK SIZE / UOM': 'PACKAGING',
      'SIZE AND PACK SIZE': 'SIZE & PACKAGING',
      'SIZE & PACK SIZE': 'SIZE & PACKAGING',
      'INTENDED USE': 'WORKPLACE USE',
    };
    return bullets
      .map((b) => {
        const rawHighlight = String(b?.highlight || '').replace(/[:-]+$/g, '').trim().toUpperCase();
        const highlight = clampHighlightLabel(highlightMap[rawHighlight] || rawHighlight, 22);
        let text = String(b?.text || '')
          .replace(rawPrefixRegex, '')
          .replace(/\s{2,}/g, ' ')
          .replace(/\.{2,}$|\u2026+$/g, '')
          .replace(/[,;:\-–—]+$/g, '')
          .trim();
        if (text && !/[.!?]$/.test(text)) {
          text = `${text}.`;
        }
        return { highlight, text };
      })
      .filter((b) => b.text.length >= 10 && !placeholderRegex.test(`${b.highlight} ${b.text}`));
  };

  const applyUnifiedSpecsToRows = (
    analyzed: ReturnType<typeof getStandardizedProductSpecs>,
    onlyEmptyOrGeneric = false
  ) => {
    const staleLockedKeys = formSpecRows
      .map((row) => ({ key: String(row?.key ?? '').trim().toLowerCase(), value: String(row?.value ?? '').trim() }))
      .filter((row) => row.key && Boolean(lockedSpecKeys[row.key]) && isPlaceholderSpecValue(row.value))
      .map((row) => row.key);

    if (staleLockedKeys.length > 0) {
      setLockedSpecKeys((prevLocks) => {
        const nextLocks = { ...prevLocks };
        for (const k of staleLockedKeys) delete nextLocks[k];
        return nextLocks;
      });
    }

    setFormSpecRows((prev) => {
      // 1. Deduplicate existing rows case-insensitively (e.g., "brand" vs "Brand"), keeping canonical preset key casing
      const presetCasingMap = new Map<string, string>(
        SPEC_PRESETS.map((k) => [k.toLowerCase(), k])
      );
      const deduped: Array<{ key: string; value: string }> = [];
      const seen = new Map<string, number>();

      for (const row of prev) {
        const rawKey = row.key.trim();
        if (!rawKey) continue;
        const lowerKey = String(rawKey ?? '').toLowerCase();
        const canonicalKey = presetCasingMap.get(lowerKey) || rawKey;
        const cleanedVal = cleanSpecValue(row.value || '');
        const existingPos = seen.get(lowerKey);
        if (existingPos === undefined) {
          seen.set(lowerKey, deduped.length);
          deduped.push({ key: canonicalKey, value: cleanedVal });
        } else {
          const prevVal = deduped[existingPos].value;
          if (isPlaceholderSpecValue(prevVal) && !isPlaceholderSpecValue(cleanedVal)) {
            deduped[existingPos] = { key: canonicalKey, value: cleanedVal };
          }
        }
      }

      // 2. Apply analyzed values while preserving genuine locked manual edits
      // (stale placeholder values are always cleared/replaced even if previously locked)
      for (const specKey of SPEC_PRESETS) {
        const lowerKey = String(specKey ?? '').toLowerCase();
        const isLocked = Boolean(lockedSpecKeys[lowerKey]);
        const existingIdx = seen.get(lowerKey);
        const rawDerived = analyzed[specKey as keyof typeof analyzed] || '';
        const cleanedDerived = cleanSpecValue(rawDerived);
        const isCleanPackFallback =
          lowerKey === 'pack size / uom' && /^1\s+(?:unit|pack|roll|bottle|box|carton|set|ream)/i.test(cleanedDerived);
        const derivedVal =
          cleanedDerived &&
          !isForbiddenSpecLabel(cleanedDerived) &&
          (!isPlaceholderSpecValue(cleanedDerived) || isCleanPackFallback)
            ? cleanedDerived
            : '';

        if (existingIdx !== undefined) {
          const currentVal = deduped[existingIdx].value.trim();
          const existingIsDefaultBrand =
            lowerKey === 'brand' &&
            /^office\s*bazzar$/i.test(currentVal) &&
            Boolean(derivedVal) &&
            !/^office\s*bazzar$/i.test(derivedVal);
          const existingIsPlaceholder = isPlaceholderSpecValue(currentVal) || existingIsDefaultBrand;
          if (isLocked && !existingIsPlaceholder) continue;
          if (!derivedVal) {
            if (isPlaceholderSpecValue(currentVal)) {
              deduped[existingIdx] = {
                key: specKey,
                value:
                  lowerKey === 'size / capacity'
                    ? pickRepresentativeB2bSize(
                        `${formName.trim()} ${formSku.trim()}`,
                        `${formName.trim()} ${formCategoryName} ${formSubcategoryName}`
                      )
                    : '',
              };
            }
            continue;
          }
          // Never downgrade an already-real non-placeholder value to a default pack fallback
          if (isCleanPackFallback && !existingIsPlaceholder) {
            continue;
          }
          if (onlyEmptyOrGeneric && !existingIsPlaceholder) {
            continue;
          }
          deduped[existingIdx] = { key: specKey, value: derivedVal };
        } else if (derivedVal) {
          seen.set(lowerKey, deduped.length);
          deduped.push({ key: specKey, value: derivedVal });
        }
      }

      return deduped;
    });
  };

  const [analyzingProduct, setAnalyzingProduct] = useState(false);
  const analyzingInFlightRef = useRef(false);
  const lastAnalyzeAtRef = useRef<number>(0);
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const lastAnalyzedImageRef = useRef<string>('');
  const [lastExtractedFacts, setLastExtractedFacts] = useState<{
    engine: string;
    toneName: string;
    imagesAnalyzed: number;
    brand: string;
    category: string;
    size: string;
    packSize: string;
    materialBuild: string;
    fallbackReason?: string;
  } | null>(null);

  const fileToDataUrl = (file: File): Promise<string> =>
    new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });

  const invokeProductAnalysisApi = async (opts: {
    nextTone: number;
    onlyEmptyOrGenericSpecs: boolean;
    forceUpdateBullets: boolean;
    overrideImageUrl?: string;
    overrideImageDataUrl?: string;
    silentToast?: boolean;
  }) => {
    const now = Date.now();
    if (analyzingInFlightRef.current || now - lastAnalyzeAtRef.current < 400) return;

    const trimmedName = formName.trim();
    const targetImgUrl = (opts.overrideImageUrl ?? formImageUrl).trim();
    if (!trimmedName && !targetImgUrl && !opts.overrideImageDataUrl && !formImageFile) {
      if (!opts.silentToast) {
        showToast('error', 'Enter a product name or select an image first.');
      }
      return;
    }

    analyzingInFlightRef.current = true;
    setAnalyzingProduct(true);
    let controller: AbortController | null = null;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      const rawDataUrl = opts.overrideImageDataUrl || (formImageFile ? await fileToDataUrl(formImageFile) : '');
      // Cap inline image payload to <= 2.5 MB before sending to /api/product-admin/analyze-product (2 GB server safety)
      const targetDataUrl = rawDataUrl.length <= 2_500_000 ? rawDataUrl : '';

      if (!trimmedName && !targetImgUrl && !targetDataUrl) {
        if (!opts.silentToast) {
          showToast('error', 'Enter a product name or select an image first.');
        }
        return;
      }

      controller = new AbortController();
      analyzeAbortRef.current = controller;
      timeoutId = setTimeout(() => controller?.abort(), 9000);
      const galleryUrls = [
        formBackImageUrl.trim(),
        formView3Url.trim(),
        formView4Url.trim(),
        ...formExtraImageUrls.map((u) => u.trim()),
      ].filter(Boolean);

      const res = await fetch('/api/product-admin/analyze-product', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          title: trimmedName,
          sku: formSku.trim().toUpperCase(),
          brand: formBrand.trim(),
          category: formCategoryName,
          subcategory: formSubcategoryName.trim(),
          packSize: formPackSize.trim(),
          imageUrl: targetImgUrl,
          imageDataUrl: targetDataUrl,
          galleryUrls,
          existingSpecs: buildSpecificationsObject(),
          lockedSpecKeys,
          toneIndex: opts.nextTone,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const apiFallbackReason =
          typeof data?.fallbackReason === 'string' && data.fallbackReason.trim()
            ? data.fallbackReason.trim()
            : typeof data?.visionError === 'string' && data.visionError.trim()
            ? data.visionError.trim()
            : typeof data?.fallbackNotice === 'string' && data.fallbackNotice.trim()
            ? data.fallbackNotice.trim()
            : undefined;
        if (data?.extractedFacts) {
          const ef = data.extractedFacts;
          setLastExtractedFacts({
            engine: data.visionUsed ? 'Gemini Vision' : 'Heuristic Fallback',
            toneName: String(data.toneName || 'Corporate'),
            imagesAnalyzed: Number(data.imagesAnalyzed || 0),
            brand: String(ef.brand || ''),
            category: String(ef.category || ''),
            size: String(ef.size || ''),
            packSize: String(ef.packSize || ''),
            materialBuild: String(ef.materialBuild || ''),
            fallbackReason: apiFallbackReason,
          });
          // Allow a real detected brand (e.g., "Gala") to replace default/generic "OfficeBazzar" unless locked to a real brand
          const currentBrandTrim = formBrand.trim();
          const isCurrentBrandDefaultOrGeneric =
            !currentBrandTrim ||
            /^office\s*bazzar$/i.test(currentBrandTrim) ||
            isGenericSpecPlaceholder(currentBrandTrim);
          const lockedBrandRow = formSpecRows.find((r) => String(r?.key ?? '').trim().toLowerCase() === 'brand');
          const brandLockedToReal =
            Boolean(lockedSpecKeys['brand']) &&
            Boolean(lockedBrandRow?.value.trim()) &&
            !/^office\s*bazzar$/i.test(lockedBrandRow!.value.trim()) &&
            !isPlaceholderSpecValue(lockedBrandRow!.value.trim());
          if (ef.brand && !/^office\s*bazzar$/i.test(String(ef.brand).trim()) && !brandLockedToReal && isCurrentBrandDefaultOrGeneric) {
            setFormBrand(String(ef.brand).trim());
          }
          if (ef.packSize && !lockedSpecKeys['pack size / uom'] && (!formPackSize.trim() || isGenericSpecPlaceholder(formPackSize))) {
            setFormPackSize(String(ef.packSize));
          }
        }
        const cleanBulletsFromApi = Array.isArray(data?.bullets)
          ? sanitizeGeneratedBullets(data.bullets)
          : [];
        const syncedFromBullets = extractSizeAndPackFromBulletsAndFacts(
          cleanBulletsFromApi,
          data?.extractedFacts
        );
        if (data?.specifications) {
          const representativeSize = pickRepresentativeB2bSize(
            `${trimmedName} ${formSku}`,
            `${trimmedName} ${formCategoryName} ${formSubcategoryName}`
          );
          const syncedSpecs = {
            ...data.specifications,
            'Size / Capacity':
              data.specifications['Size / Capacity'] &&
              !isPlaceholderSpecValue(String(data.specifications['Size / Capacity']))
                ? data.specifications['Size / Capacity']
                : syncedFromBullets.size || representativeSize,
            'Pack Size / UOM':
              data.specifications['Pack Size / UOM'] &&
              !isPlaceholderSpecValue(String(data.specifications['Pack Size / UOM']))
                ? normalizePackSize(String(data.specifications['Pack Size / UOM']))
                : normalizePackSize(syncedFromBullets.packSize),
          };
          applyUnifiedSpecsToRows(syncedSpecs, opts.onlyEmptyOrGenericSpecs);
          if (
            syncedSpecs['Pack Size / UOM'] &&
            !lockedSpecKeys['pack size / uom'] &&
            (!formPackSize.trim() || isPlaceholderSpecValue(formPackSize))
          ) {
            setFormPackSize(String(syncedSpecs['Pack Size / UOM']));
          }
        }
        if (
          cleanBulletsFromApi.length > 0 &&
          (opts.forceUpdateBullets || aboutAutoGenerated || formAboutBullets.length === 0)
        ) {
          setFormAboutBullets(cleanBulletsFromApi);
          setAboutAutoGenerated(true);
          setAboutToneIndex(opts.nextTone);
        }
        if (!opts.silentToast) {
          const missing: string[] = Array.isArray(data?.needsManualFields) ? data.needsManualFields : [];
          const engineLabel = data?.visionUsed
            ? `Analyzed ${data.imagesAnalyzed || 1} image(s) (${data.toneName || 'Concise B2B'} tone).`
            : `Generated grounded specs & bullets (${data.toneName || 'Concise B2B'} tone).`;
          const reasonNote = apiFallbackReason ? ` [${apiFallbackReason}]` : '';
          showToast(
            'success',
            missing.length > 0
              ? `${engineLabel}${reasonNote} Left unconfirmed fields blank: ${missing.join(', ')}.`
              : `${engineLabel}${reasonNote}`
          );
        }
        return;
      }
    } catch {
      // Fall through to local deterministic analyzer and surface concise warning
      setLastExtractedFacts((prev) => ({
        engine: 'Local Fallback',
        toneName: prev?.toneName || 'Concise B2B',
        imagesAnalyzed: 0,
        brand: prev?.brand || '',
        category: formCategoryName || prev?.category || '',
        size: prev?.size || '',
        packSize: prev?.packSize || '',
        materialBuild: prev?.materialBuild || '',
        fallbackReason: 'Vision API timed out or unreachable; used local title signals.',
      }));
      if (!opts.silentToast) {
        showToast('error', 'Vision API timed out or unreachable; used local title signals.');
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (controller && analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
      }
      lastAnalyzeAtRef.current = Date.now();
      analyzingInFlightRef.current = false;
      setAnalyzingProduct(false);
    }

    const { specifications, bullets } = generateUnifiedProductCopyAndSpecs({
      name: trimmedName,
      brandName: formBrand,
      categoryId: formCategoryId,
      categoryName: formCategoryName,
      subcategoryName: formSubcategoryName,
      packSize: formPackSize,
      imageHints: getActiveImageHints(),
      specifications: buildSpecificationsObject(),
      lockedSpecKeys,
      toneIndex: opts.nextTone,
      forceRegenerate: true,
    });
    const cleanFallbackBullets = sanitizeGeneratedBullets(bullets);
    const syncedLocal = extractSizeAndPackFromBulletsAndFacts(cleanFallbackBullets, {
      size: specifications['Size / Capacity'],
      packSize: specifications['Pack Size / UOM'],
    });
    const representativeLocalSize = pickRepresentativeB2bSize(
      `${trimmedName} ${formSku}`,
      `${trimmedName} ${formCategoryName} ${formSubcategoryName}`
    );
    const syncedLocalSpecs = {
      ...specifications,
      'Size / Capacity':
        specifications['Size / Capacity'] && !isPlaceholderSpecValue(specifications['Size / Capacity'])
          ? specifications['Size / Capacity']
          : syncedLocal.size || representativeLocalSize,
      'Pack Size / UOM':
        specifications['Pack Size / UOM'] && !isPlaceholderSpecValue(specifications['Pack Size / UOM'])
          ? normalizePackSize(String(specifications['Pack Size / UOM']))
          : normalizePackSize(syncedLocal.packSize),
    };
    applyUnifiedSpecsToRows(syncedLocalSpecs, opts.onlyEmptyOrGenericSpecs);
    if (
      syncedLocalSpecs['Pack Size / UOM'] &&
      !lockedSpecKeys['pack size / uom'] &&
      (!formPackSize.trim() || isPlaceholderSpecValue(formPackSize))
    ) {
      setFormPackSize(String(syncedLocalSpecs['Pack Size / UOM']));
    }
    if (opts.forceUpdateBullets || aboutAutoGenerated || formAboutBullets.length === 0) {
      if (cleanFallbackBullets.length > 0) {
        setFormAboutBullets(cleanFallbackBullets);
        setAboutAutoGenerated(true);
        setAboutToneIndex(opts.nextTone);
      }
    }
  };

  const handleGenerateAboutBullets = (nextTone: number, force = true) => {
    void invokeProductAnalysisApi({
      nextTone,
      onlyEmptyOrGenericSpecs: true,
      forceUpdateBullets: force,
    });
  };

  const handleAutoFillSpecsFromImageAndTitle = () => {
    void invokeProductAnalysisApi({
      nextTone: aboutToneIndex,
      onlyEmptyOrGenericSpecs: false,
      forceUpdateBullets: false,
    });
  };

  const runSmartImageReanalysis = (opts: { file?: File; imageUrl?: string }) => {
    if (analyzingInFlightRef.current) return;
    if (!formName.trim() && !opts.file && !opts.imageUrl) return;
    if (opts.file) {
      const fileSig = `file:${opts.file.name}:${opts.file.size}:${opts.file.lastModified}`;
      if (lastAnalyzedImageRef.current === fileSig) return;
      lastAnalyzedImageRef.current = fileSig;
      void fileToDataUrl(opts.file).then((dataUrl) => {
        if (!dataUrl) return;
        void invokeProductAnalysisApi({
          nextTone: aboutToneIndex,
          onlyEmptyOrGenericSpecs: true,
          forceUpdateBullets: false,
          overrideImageDataUrl: dataUrl,
          silentToast: true,
        });
      });
    } else if (opts.imageUrl?.trim()) {
      const cleanUrl = opts.imageUrl.trim();
      if (lastAnalyzedImageRef.current === `url:${cleanUrl}`) return;
      lastAnalyzedImageRef.current = `url:${cleanUrl}`;
      void invokeProductAnalysisApi({
        nextTone: aboutToneIndex,
        onlyEmptyOrGenericSpecs: true,
        forceUpdateBullets: false,
        overrideImageUrl: cleanUrl,
        silentToast: true,
      });
    }
  };

  // Auto-generate runs strictly once per explicit button click or image upload (no reactive useEffect overwrite loop).

  // Operational states
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [toastMessage, setToastMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [zohoApiError, setZohoApiError] = useState<string | null>(null);

  const showToast = (type: 'success' | 'error', text: string) => {
    setToastMessage({ type, text });
    setTimeout(() => setToastMessage(null), 5000);
  };

  const [currentTime] = useState(() => Date.now());

  // Real Dynamic Metrics (sourced directly from actual Zoho CRM catalog records & fields)
  const metrics = useMemo(() => {
    const total = products.length;
    const published = products.filter(
      (p) => p.isActive === true && p.publishStatus !== 'draft' && p.publishStatus !== 'unpublished'
    ).length;
    const draft = products.filter((p) => p.publishStatus === 'draft').length;
    const unpublished = products.filter(
      (p) => p.publishStatus === 'unpublished' || (p.isActive === false && p.publishStatus !== 'draft')
    ).length;

    const thirtyDaysAgo = currentTime - 30 * 24 * 60 * 60 * 1000;
    const recentlyAdded = products.filter((p) => {
      const t = p.createdAt || (p as any).createdTime;
      return t ? new Date(t).getTime() > thirtyDaysAgo : false;
    }).length;
    const recentlyUpdated = products.filter((p) => {
      const t = p.updatedAt || (p as any).modifiedTime;
      return t ? new Date(t).getTime() > thirtyDaysAgo : false;
    }).length;

    return {
      total,
      published,
      draft,
      unpublished,
      recentlyAdded,
      recentlyUpdated,
      // Alias for backwards compatibility
      active: published,
    };
  }, [products, currentTime]);

  // Derived subcategory selection for modal dropdown
  const selectedSubcategoryValue = useMemo(() => {
    if (!formSubcategoryName.trim()) return '';
    const available = SUBCATEGORIES_BY_CATEGORY[formCategoryId] || [];
    const query = String(formSubcategoryName ?? '').trim().toLowerCase();
    const matched = available.find(
      (sub) => String(sub?.name ?? '').toLowerCase() === query || String(sub?.id ?? '').toLowerCase() === query
    );
    if (matched) {
      return matched.name;
    }
    return '__custom__';
  }, [formCategoryId, formSubcategoryName]);

  // Filtered products list
  const filteredProducts = useMemo(() => {
    let result = products;

    if (String(searchQuery ?? '').trim()) {
      const q = String(searchQuery ?? '').toLowerCase().trim();
      result = result.filter(
        (p) =>
          String(p?.name ?? '').toLowerCase().includes(q) ||
          String(p?.sku ?? '').toLowerCase().includes(q) ||
          String(p?.brandName ?? '').toLowerCase().includes(q) ||
          String(p?.categoryName ?? '').toLowerCase().includes(q) ||
          String(p?.subcategoryName ?? '').toLowerCase().includes(q)
      );
    }

    if (selectedCategory !== 'all') {
      result = result.filter(
        (p) =>
          String(p.categoryId ?? '').toLowerCase() === selectedCategory ||
          String(p.categoryName ?? '').toLowerCase() === selectedCategory
      );
    }

    if (selectedStatus !== 'all') {
      if (selectedStatus === 'published') {
        result = result.filter((p) => p.isActive !== false);
      } else {
        result = result.filter((p) => p.isActive === false);
      }
    }

    return result;
  }, [products, searchQuery, selectedCategory, selectedStatus]);

  const totalPages = Math.ceil(filteredProducts.length / pageSize) || 1;

  // Clamp currentPage safely only if deletions/filters reduce totalPages below currentPage (never jump back to Page 1)
  useEffect(() => {
    if (hasHydratedUrlState && currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [hasHydratedUrlState, currentPage, totalPages]);

  const paginatedProducts = useMemo(() => {
    const safePage = Math.min(currentPage, totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredProducts.slice(start, start + pageSize);
  }, [filteredProducts, currentPage, totalPages]);

  const handleLogout = async () => {
    await fetch('/api/product-admin/logout', { method: 'POST' });
    router.refresh();
  };

  const refreshProducts = async () => {
    setRefreshing(true);
    setZohoApiError(null);
    try {
      const res = await fetch('/api/product-admin/products?limit=250&refresh=true');
      const data = await res.json();
      if (res.ok && data.products && Array.isArray(data.products)) {
        const filtered = (data.products as AdminProduct[]).filter((item) => {
          if (!item || typeof item !== 'object') return false;
          const idKey = String(item.id ?? '').toLowerCase();
          const skuKey = String(item.sku ?? '').toUpperCase();
          return !deletedKeysRef.current.has(idKey) && !deletedKeysRef.current.has(skuKey);
        });
        // Preserve valid existing client images if Zoho sync returns empty/placeholder media for a product
        setProducts((prev) => {
          const prevImagesByKey = new Map<string, string[]>();
          for (const existing of prev) {
            const validExisting = (Array.isArray(existing.images) ? existing.images : []).filter(
              (u) => typeof u === 'string' && u.trim() !== '' && !u.includes('placeholder-product.svg') && !u.startsWith('blob:')
            );
            if (validExisting.length > 0) {
              if (existing.id) prevImagesByKey.set(String(existing.id).toLowerCase(), validExisting);
              if (existing.sku) prevImagesByKey.set(String(existing.sku).toUpperCase(), validExisting);
            }
          }
          return filtered.map((item) => {
            const incomingValid = [
              ...(Array.isArray(item.images) ? item.images : []),
              (item as any).imageUrl,
              (item as any).image,
            ].filter(
              (u): u is string =>
                typeof u === 'string' && u.trim() !== '' && !u.includes('placeholder-product.svg') && !u.startsWith('blob:')
            );
            if (incomingValid.length > 0) {
              return { ...item, images: Array.from(new Set(incomingValid)) };
            }
            const preserved =
              prevImagesByKey.get(String(item.sku ?? '').toUpperCase()) ||
              prevImagesByKey.get(String(item.id ?? '').toLowerCase());
            return preserved ? { ...item, images: preserved } : item;
          });
        });
        showToast('success', `Product catalogue refreshed (${filtered.length} records).`);
      } else {
        const errMsg = data.error || data.details || 'Unable to refresh product records from Zoho CRM.';
        setZohoApiError(errMsg);
        showToast('error', errMsg);
      }
    } catch {
      const netErr = 'Network error connecting to Zoho CRM.';
      setZohoApiError(netErr);
      showToast('error', netErr);
    } finally {
      setRefreshing(false);
    }
  };

  const handleTogglePublish = async (p: AdminProduct, targetStatus: 'published' | 'unpublished') => {
    const prevIsActive = p.isActive;
    const prevPublishStatus = p.publishStatus;
    const nextIsActive = targetStatus === 'published';

    // Instant optimistic status update
    setProducts((prev) =>
      prev.map((item) =>
        item.id === p.id || item.sku === p.sku
          ? {
              ...item,
              isActive: nextIsActive,
              publishStatus: targetStatus,
            }
          : item
      )
    );

    try {
      const formData = new FormData();
      formData.append('name', p.name);
      formData.append('sku', p.sku);
      formData.append('publishStatus', targetStatus);
      formData.append('isActive', String(nextIsActive));

      const res = await fetch(`/api/product-admin/products/${p.id}`, {
        method: 'PUT',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        // Roll back only if server rejects
        setProducts((prev) =>
          prev.map((item) =>
            item.id === p.id || item.sku === p.sku
              ? { ...item, isActive: prevIsActive, publishStatus: prevPublishStatus }
              : item
          )
        );
        showToast('error', data.error || 'Failed to update product status.');
        return;
      }

      if (data.product) {
        setProducts((prev) =>
          prev.map((item) => (item.id === p.id || item.sku === p.sku ? data.product : item))
        );
      }

      showToast(
        'success',
        targetStatus === 'published'
          ? `Product "${p.name}" published live to storefront!`
          : `Product "${p.name}" unpublished and hidden from live storefront.`
      );
    } catch {
      setProducts((prev) =>
        prev.map((item) =>
          item.id === p.id || item.sku === p.sku
            ? { ...item, isActive: prevIsActive, publishStatus: prevPublishStatus }
            : item
        )
      );
      showToast('error', 'Network error updating product status.');
    }
  };

  const openAddModal = () => {
    setFormName('');
    setFormSku('');
    setFormCategoryId('office-stationery');
    setFormCategoryName('Office Stationery');
    setFormSubcategoryName('');
    setFormBrand('OfficeBazzar');
    setFormPackSize('1 Pack');
    setFormAboutBullets([]);
    setAboutAutoGenerated(true);
    setAboutToneIndex(0);
    setLockedSpecKeys({});
    setFormPrice('');
    setFormPublishStatus('published');
    setFormImageFile(null);
    setFormImageUrl('');
    setFormImagePreview(null);
    setFormBackImageFile(null);
    setFormBackImageUrl('');
    setFormBackImagePreview(null);
    setFormView3File(null);
    setFormView3Url('');
    setFormView3Preview(null);
    setFormView4File(null);
    setFormView4Url('');
    setFormView4Preview(null);
    setFormExtraImageUrls([]);
    setFormExtraImageFiles([]);
    setFormVideoUrl('');
    setFormSpecRows([]);
    setImageBadge(null);
    setIsAddModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditingProduct(p);
    setFormName(p.name || '');
    setFormSku(p.sku || '');
    const resolved = resolveAdminCategory(p.categoryId || p.categoryName);
    setFormCategoryId(resolved.id);
    setFormCategoryName(resolved.name);
    setFormSubcategoryName(p.subcategoryName || '');
    setFormBrand(p.brandName || 'OfficeBazzar');
    setFormPackSize(normalizePackSize(p.packSize));
    setAboutToneIndex(0);
    const initialAbout = getAboutThisItemBullets({
      name: p.name || '',
      brandName: p.brandName || 'OfficeBazzar',
      categoryId: resolved.id,
      categoryName: resolved.name,
      subcategoryName: p.subcategoryName || '',
      packSize: normalizePackSize(p.packSize),
      description: p.description || '',
      highlights: p.highlights,
      imageHints: Array.isArray(p.images) ? p.images : [],
      specifications: p.specifications,
    });
    setFormAboutBullets(initialAbout);
    setAboutAutoGenerated(!(Array.isArray(p.highlights) && p.highlights.length > 0));
    setFormPrice(p.price !== undefined && p.price !== null ? String(p.price) : '');
    setFormPublishStatus(p.isActive !== false ? 'published' : 'unpublished');
    setFormImageFile(null);
    const existingImg = p.images && p.images[0] ? p.images[0] : '';
    const existingBack = p.images && p.images[1] ? p.images[1] : '';
    const existingView3 = p.images && p.images[2] ? p.images[2] : '';
    const existingView4 = p.images && p.images[3] ? p.images[3] : '';
    const existingExtras = Array.isArray(p.images) && p.images.length > 4 ? p.images.slice(4) : [];
    setFormImageUrl(existingImg);
    setFormImagePreview(existingImg || null);
    setFormBackImageFile(null);
    setFormBackImageUrl(existingBack);
    setFormBackImagePreview(existingBack || null);
    setFormView3File(null);
    setFormView3Url(existingView3);
    setFormView3Preview(existingView3 || null);
    setFormView4File(null);
    setFormView4Url(existingView4);
    setFormView4Preview(existingView4 || null);
    setFormExtraImageUrls(existingExtras);
    setFormExtraImageFiles([]);
    setFormVideoUrl(p.videoUrl || '');
    const IGNORED_SPEC_KEYS = new Set([
      'source',
      'catalogueCode',
      'cataloguePage',
      'catalogueReferencePage',
      'inventoryStatus',
    ]);
    const initialSpecs = p.specifications
      ? Object.entries(p.specifications)
          .filter(([k, v]) => !IGNORED_SPEC_KEYS.has(k) && String(v ?? '').trim().length > 0 && isNaN(Number(k)))
          .map(([k, v]) => ({ key: k, value: String(v) }))
      : [];
    const standardizedInit = getStandardizedProductSpecs({
      name: p.name || '',
      brandName: p.brandName || 'OfficeBazzar',
      categoryId: resolved.id,
      categoryName: resolved.name,
      packSize: normalizePackSize(p.packSize),
      description: p.description || '',
      imageHints: Array.isArray(p.images) ? p.images : [],
      specifications: p.specifications,
    });
    const mergedInitSpecs = [...initialSpecs];
    const initialLocks: Record<string, boolean> = {};
    const fallbackPhysicalSize = pickRepresentativeB2bSize(
      `${p.name || ''} ${p.sku || ''} ${standardizedInit['Model / Variant'] || ''}`,
      `${p.name || ''} ${resolved.name} ${p.subcategoryName || ''}`
    );
    for (const preset of SPEC_PRESETS) {
      const lower = String(preset ?? '').toLowerCase();
      const idx = mergedInitSpecs.findIndex((r) => String(r?.key ?? '').trim().toLowerCase() === lower);
      if (idx !== -1) {
        const existingVal = mergedInitSpecs[idx].value;
        if (!isPlaceholderSpecValue(existingVal)) {
          initialLocks[lower] = true;
        } else {
          const cleanInitVal = standardizedInit[preset as keyof typeof standardizedInit] || '';
          const resolvedReplacement =
            cleanInitVal && !isPlaceholderSpecValue(cleanInitVal)
              ? cleanInitVal
              : lower === 'size / capacity'
              ? fallbackPhysicalSize
              : '';
          mergedInitSpecs[idx] = {
            key: preset,
            value: resolvedReplacement,
          };
          // Do not lock scrubbed stale placeholder rows so Auto-Fill / Auto-Generate can refine them
          delete initialLocks[lower];
        }
      } else {
        const val = standardizedInit[preset as keyof typeof standardizedInit];
        const cleanVal =
          val && !isPlaceholderSpecValue(val)
            ? val
            : lower === 'size / capacity'
            ? fallbackPhysicalSize
            : '';
        if (cleanVal) mergedInitSpecs.push({ key: preset, value: cleanVal });
      }
    }
    setFormSpecRows(mergedInitSpecs);
    setLockedSpecKeys(initialLocks);
    setLastExtractedFacts(null);
    if (existingImg && existingImg.includes('cloudinary.com')) {
      setImageBadge('Crisp WebP • Live on Cloudinary');
    } else if (existingImg) {
      setImageBadge('Verified Product Image');
    } else {
      setImageBadge(null);
    }
  };

  const handleImageFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setFormImageFile(file);
      setFormImageUrl(''); // Clear old URL state so newly selected file is authoritative
      const previewUrl = URL.createObjectURL(file);
      setFormImagePreview(previewUrl);
      setImageBadge(
        autoRemoveBg
          ? 'Auto-Removing Background • Fitting 1000×1000 Square • <400KB WebP'
          : 'Smart Framing 1000×1000 Square • <400KB WebP'
      );
      runSmartImageReanalysis({ file });
    }
  };

  const formatSafeToastError = (rawErr: unknown, fallback: string): string => {
    const msg =
      typeof rawErr === 'string'
        ? rawErr.trim()
        : rawErr instanceof Error
          ? rawErr.message.trim()
          : '';
    if (!msg || /cannot read properties of (?:undefined|null)|is not a function|typeerror/i.test(msg)) {
      return fallback;
    }
    return msg;
  };

  const handleSaveNewProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = formName.trim();
    const cleanSku = formSku.trim().toUpperCase();
    if (!trimmedName || !cleanSku) {
      showToast('error', 'Product Name and Product Code (SKU) are mandatory.');
      return;
    }

    const cleanSlug = trimmedName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-|-$)+/g, '');
    const tempId = `optimistic-${cleanSku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`;
    const serializedHighlights = serializeAboutBullets(
      formAboutBullets.length > 0
        ? formAboutBullets
        : getAboutThisItemBullets({
            name: trimmedName,
            brandName: formBrand.trim() || 'OfficeBazzar',
            categoryId: formCategoryId,
            categoryName: formCategoryName,
            subcategoryName: formSubcategoryName.trim(),
            packSize: normalizePackSize(formPackSize),
            imageHints: getActiveImageHints(),
            specifications: buildSpecificationsObject(),
            toneIndex: aboutToneIndex,
            forceRegenerate: true,
          })
    );
    const resolvedDesc = serializedHighlights.join('\n');

    const optimisticImages = formImagePreview
      ? [formImagePreview]
      : formImageUrl.trim()
        ? [formImageUrl.trim()]
        : [];
    const parsedPrice = formPrice.trim() ? parseFloat(formPrice.trim()) : 0;

    const optimisticProduct: AdminProduct = {
      id: tempId,
      name: trimmedName,
      slug: cleanSlug || tempId,
      sku: cleanSku,
      categoryId: formCategoryId,
      categoryName: formCategoryName,
      subcategoryId: String(formSubcategoryName ?? '').trim()
        ? String(formSubcategoryName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-')
        : undefined,
      subcategoryName: formSubcategoryName.trim() || undefined,
      brandId: '',
      brandName: formBrand.trim() || 'OfficeBazzar',
      description: resolvedDesc,
      highlights: serializedHighlights,
      specifications: buildSpecificationsObject(),
      price: !isNaN(parsedPrice) ? parsedPrice : 0,
      mrp: null,
      gstPercent: 18,
      stockQuantity: 0,
      minOrderQuantity: 1,
      packSize: normalizePackSize(formPackSize),
      images: [
        ...optimisticImages,
        ...(formBackImagePreview ? [formBackImagePreview] : formBackImageUrl.trim() ? [formBackImageUrl.trim()] : []),
        ...(formView3Preview ? [formView3Preview] : formView3Url.trim() ? [formView3Url.trim()] : []),
        ...(formView4Preview ? [formView4Preview] : formView4Url.trim() ? [formView4Url.trim()] : []),
        ...formExtraImageUrls.map((u) => u.trim()).filter(Boolean),
      ],
      videoUrl: formVideoUrl.trim() || undefined,
      featured: false,
      bestseller: false,
      rating: null,
      reviewCount: 0,
      isActive: formPublishStatus === 'published',
      publishStatus: formPublishStatus,
      status: formPublishStatus === 'published' ? 'active' : 'draft',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as AdminProduct;

    // Build payload before closing modal
    const formData = new FormData();
    formData.append('name', trimmedName);
    formData.append('sku', cleanSku);
    formData.append('categoryId', formCategoryId);
    formData.append('categoryName', formCategoryName);
    if (formSubcategoryName.trim()) {
      formData.append('subcategoryId', String(formSubcategoryName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-'));
      formData.append('subcategoryName', formSubcategoryName.trim());
    }
    formData.append('brandName', formBrand.trim());
    formData.append('packSize', formPackSize.trim());
    formData.append('description', resolvedDesc);
    formData.append('highlights', JSON.stringify(serializedHighlights));
    formData.append('publishStatus', formPublishStatus);
    formData.append('videoUrl', formVideoUrl.trim());
    formData.append('specifications', JSON.stringify(buildSpecificationsObject()));
    if (formPrice.trim()) formData.append('price', formPrice.trim());
    if (formImageFile) {
      formData.append('imageFile', formImageFile);
      formData.append('autoRemoveBackground', String(autoRemoveBg));
    } else if (formImageUrl.trim()) {
      formData.append('imageUrl', formImageUrl.trim());
    }
    if (formBackImageFile) {
      formData.append('backImageFile', formBackImageFile);
    } else if (formBackImageUrl.trim()) {
      formData.append('backImageUrl', formBackImageUrl.trim());
    }
    if (formView3File) {
      formData.append('view3ImageFile', formView3File);
    } else if (formView3Url.trim()) {
      formData.append('view3ImageUrl', formView3Url.trim());
    }
    if (formView4File) {
      formData.append('view4ImageFile', formView4File);
    } else if (formView4Url.trim()) {
      formData.append('view4ImageUrl', formView4Url.trim());
    }
    const cleanExtras = formExtraImageUrls.map((u) => u.trim()).filter(Boolean);
    if (cleanExtras.length > 0) {
      formData.append('extraImageUrls', JSON.stringify(cleanExtras));
    }
    for (const ef of formExtraImageFiles) {
      formData.append('extraImageFiles', ef);
    }

    // 1. Instant optimistic insert & immediate modal close (zero UI lag)
    deletedKeysRef.current.delete(cleanSku);
    deletedKeysRef.current.delete(tempId.toLowerCase());
    setProducts((prev) => [optimisticProduct, ...prev.filter((p) => String(p?.sku ?? '').toUpperCase() !== cleanSku)]);
    setCurrentPage(1);
    setIsAddModalOpen(false);
    showToast('success', `Added "${trimmedName}" (${cleanSku}) — saving to live catalog...`);

    // 2. Reconcile with backend in the background; roll back only if server rejects
    setSaving(true);
    try {
      const res = await fetch('/api/product-admin/products', {
        method: 'POST',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.success || !data.product) {
        setProducts((prev) => prev.filter((p) => p.id !== tempId));
        showToast('error', formatSafeToastError(data?.error, `Failed to save "${trimmedName}". Entry reverted.`));
        return;
      }

      setProducts((prev) =>
        prev.map((p) => (p.id === tempId || String(p?.sku ?? '').toUpperCase() === cleanSku ? data.product : p))
      );
      const imgNote = data.imageProcessing?.badgeText ? ` (${data.imageProcessing.badgeText})` : '';
      showToast('success', `Product "${trimmedName}" published live${imgNote}!`);
    } catch (err) {
      setProducts((prev) => prev.filter((p) => p.id !== tempId));
      showToast('error', formatSafeToastError(err, `Unable to publish "${trimmedName}". Please retry.`));
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;

    const target = editingProduct;
    const trimmedName = formName.trim();
    const cleanSku = formSku.trim().toUpperCase();
    const nextSpecs = buildSpecificationsObject();
    const cleanExtras = formExtraImageUrls.map((u) => u.trim()).filter(Boolean);
    const serializedHighlights = serializeAboutBullets(formAboutBullets);
    const syncedDescription = serializedHighlights.length > 0 ? serializedHighlights.join('\n') : target.description || '';

    const formData = new FormData();
    formData.append('name', trimmedName);
    formData.append('sku', cleanSku);
    formData.append('categoryId', formCategoryId);
    formData.append('categoryName', formCategoryName);
    if (formSubcategoryName.trim()) {
      formData.append('subcategoryId', String(formSubcategoryName ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-'));
      formData.append('subcategoryName', formSubcategoryName.trim());
    }
    formData.append('brandName', formBrand.trim());
    formData.append('packSize', formPackSize.trim());
    formData.append('description', syncedDescription);
    formData.append('highlights', JSON.stringify(serializedHighlights));
    formData.append('publishStatus', formPublishStatus);
    formData.append('videoUrl', formVideoUrl.trim());
    formData.append('specifications', JSON.stringify(nextSpecs));
    if (formPrice.trim()) formData.append('price', formPrice.trim());
    if (formImageFile) {
      formData.append('imageFile', formImageFile);
      formData.append('autoRemoveBackground', String(autoRemoveBg));
    } else if (formImageUrl.trim()) {
      formData.append('imageUrl', formImageUrl.trim());
    }
    if (formBackImageFile) {
      formData.append('backImageFile', formBackImageFile);
    } else {
      formData.append('backImageUrl', formBackImageUrl.trim());
    }
    if (formView3File) {
      formData.append('view3ImageFile', formView3File);
    } else {
      formData.append('view3ImageUrl', formView3Url.trim());
    }
    if (formView4File) {
      formData.append('view4ImageFile', formView4File);
    } else {
      formData.append('view4ImageUrl', formView4Url.trim());
    }
    formData.append('extraImageUrls', JSON.stringify(cleanExtras));
    for (const ef of formExtraImageFiles) {
      formData.append('extraImageFiles', ef);
    }

    // Optimistic instant update in Admin list & immediate modal close (reconciles cleanly with PUT response)
    const normalizedFront = normalizeProductImageUrl(formImageUrl);
    const normalizedBack = normalizeProductImageUrl(formBackImageUrl);
    const normalizedView3 = normalizeProductImageUrl(formView3Url);
    const normalizedView4 = normalizeProductImageUrl(formView4Url);
    const safeFrontPreview =
      formImagePreview && !formImagePreview.includes('placeholder-product.svg') ? formImagePreview : '';
    const optimisticGallery = [
      normalizedFront || safeFrontPreview || target.images?.[0] || '',
      normalizedBack || (formBackImagePreview && !formBackImagePreview.includes('placeholder-product.svg') ? formBackImagePreview : ''),
      normalizedView3 || (formView3Preview && !formView3Preview.includes('placeholder-product.svg') ? formView3Preview : ''),
      normalizedView4 || (formView4Preview && !formView4Preview.includes('placeholder-product.svg') ? formView4Preview : ''),
      ...cleanExtras.map((u) => normalizeProductImageUrl(u)),
    ].filter(Boolean);

    const optimisticUpdated: AdminProduct = {
      ...target,
      name: trimmedName || target.name,
      sku: cleanSku || target.sku,
      categoryId: formCategoryId,
      categoryName: formCategoryName,
      subcategoryName: formSubcategoryName.trim() || undefined,
      brandName: formBrand.trim() || target.brandName,
      packSize: formPackSize.trim() || target.packSize,
      description: syncedDescription,
      highlights: serializedHighlights.length > 0 ? serializedHighlights : target.highlights,
      isActive: formPublishStatus === 'published',
      publishStatus: formPublishStatus,
      images: optimisticGallery.length > 0 ? optimisticGallery : target.images,
      videoUrl: formVideoUrl.trim() || undefined,
      specifications: nextSpecs,
      updatedAt: new Date().toISOString(),
    };

    setProducts((prev) =>
      prev.map((p) => (p.id === target.id || p.sku === target.sku ? optimisticUpdated : p))
    );
    setEditingProduct(null);
    showToast('success', `Publishing "${trimmedName}" — syncing live...`);

    setSaving(true);
    try {
      const res = await fetch(`/api/product-admin/products/${target.id}`, {
        method: 'PUT',
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        // Roll back only if server rejects
        setProducts((prev) =>
          prev.map((p) => (p.id === target.id || p.sku === target.sku ? target : p))
        );
        showToast('error', formatSafeToastError(data?.error, `Failed to update "${trimmedName}". Reverted.`));
        return;
      }

      setProducts((prev) =>
        prev.map((p) => (p.id === target.id || p.sku === target.sku ? data.product : p))
      );
      const imgNote = data.imageProcessing?.badgeText ? ` (${data.imageProcessing.badgeText})` : '';
      showToast('success', `Product "${trimmedName}" saved & published live${imgNote}!`);
    } catch (err) {
      setProducts((prev) =>
        prev.map((p) => (p.id === target.id || p.sku === target.sku ? target : p))
      );
      showToast('error', formatSafeToastError(err, `Unable to update "${trimmedName}". Please retry.`));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async () => {
    if (!deletingProduct) return;

    const target = deletingProduct;
    const targetIdLower = String(target?.id ?? '').toLowerCase();
    const targetSkuUpper = String(target?.sku ?? '').toUpperCase();

    // Capture original position for clean rollback only if server rejects
    let originalIndex = -1;
    setProducts((prev) => {
      originalIndex = prev.findIndex((p) => p.id === target.id || p.sku === target.sku);
      return prev.filter((p) => p.id !== target.id && p.sku !== target.sku);
    });

    if (targetIdLower) deletedKeysRef.current.add(targetIdLower);
    if (targetSkuUpper) deletedKeysRef.current.add(targetSkuUpper);

    // Immediately close delete confirmation modal & show instant feedback
    setDeletingProduct(null);
    showToast('success', `Deleted "${target.name}" (${target.sku}) from catalog.`);

    setDeleting(true);
    try {
      const res = await fetch(`/api/product-admin/products/${encodeURIComponent(target.id)}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
        },
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        // Roll back only on server rejection
        if (targetIdLower) deletedKeysRef.current.delete(targetIdLower);
        if (targetSkuUpper) deletedKeysRef.current.delete(targetSkuUpper);
        setProducts((prev) => {
          if (prev.some((p) => p.id === target.id || p.sku === target.sku)) return prev;
          const next = [...prev];
          const insertAt = originalIndex >= 0 && originalIndex <= next.length ? originalIndex : 0;
          next.splice(insertAt, 0, target);
          return next;
        });
        showToast('error', data.error || data.zohoError || `Failed to delete "${target.name}". Restored in list.`);
        return;
      }
    } catch (err) {
      if (targetIdLower) deletedKeysRef.current.delete(targetIdLower);
      if (targetSkuUpper) deletedKeysRef.current.delete(targetSkuUpper);
      setProducts((prev) => {
        if (prev.some((p) => p.id === target.id || p.sku === target.sku)) return prev;
        const next = [...prev];
        const insertAt = originalIndex >= 0 && originalIndex <= next.length ? originalIndex : 0;
        next.splice(insertAt, 0, target);
        return next;
      });
      showToast('error', err instanceof Error ? err.message : `Network error deleting "${target.name}". Restored in list.`);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col font-sans selection:bg-[#ea580c] selection:text-white">
      {/* 1. Official OfficeBazzar Top Navigation Bar */}
      <header className="h-[72px] border-b border-slate-200 bg-white sticky top-0 z-40 px-4 sm:px-6 lg:px-8 flex items-center justify-between shadow-xs">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('all');
              setSelectedStatus('all');
              setCurrentPage(1);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            className="flex items-center shrink-0 cursor-pointer focus:outline-none"
            title="Product Admin Dashboard Home"
            aria-label="Product Admin Dashboard Home"
          >
            <Image
              src="/images/officebazzar-logo-transparent.webp"
              alt="OfficeBazzar Logo"
              width={160}
              height={45}
              className="w-[120px] sm:w-[136px] h-auto object-contain"
              priority
            />
          </button>

          <div className="h-6 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-center gap-2">
            <span className="text-xs sm:text-sm font-bold text-slate-900 tracking-tight">
              Product Admin Dashboard
            </span>
            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-[#057a3b] border border-emerald-200">
              Zoho CRM Live Sync
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <button
            onClick={refreshProducts}
            disabled={refreshing}
            className="p-2 sm:px-3 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer border border-slate-200"
            title="Force refresh products from Zoho CRM"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#ea580c]' : 'text-slate-600'}`} />
            <span className="hidden md:inline">Sync Zoho CRM</span>
          </button>

          <a
            href="/products"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-[#ea580c] bg-white px-3 py-2 rounded-xl border border-slate-200 hover:border-[#ea580c]/40 transition-colors shadow-2xs"
          >
            <span>Live Storefront</span>
            <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
          </a>

          <div className="h-5 w-px bg-slate-200 hidden sm:block" />

          <div className="flex items-center gap-2 sm:gap-3">
            <span className="text-xs text-slate-600 hidden lg:inline max-w-[200px] truncate font-medium">
              {adminEmail}
            </span>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-xs font-semibold bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200 px-3 py-2 rounded-xl transition-colors cursor-pointer"
              title="Sign Out of Admin"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Admin Dashboard Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 space-y-6">
        {/* Toast Notification (Top Right - clean & visible) */}
        {toastMessage && (
          <div
            className={`fixed top-5 right-5 z-50 p-4 rounded-xl shadow-xl flex items-center gap-3 border backdrop-blur-md animate-in fade-in slide-in-from-top-4 duration-200 max-w-md ${toastMessage.type === 'success'
              ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
              : 'bg-rose-50 text-rose-900 border-rose-300'
              }`}
          >
            {toastMessage.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-[#057a3b] shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-medium">{toastMessage.text}</span>
            <button
              onClick={() => setToastMessage(null)}
              className="ml-auto text-slate-400 hover:text-slate-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Zoho CRM API Error Banner */}
        {zohoApiError && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-rose-900 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-rose-100 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-rose-600" />
              </div>
              <div>
                <p className="text-xs font-bold text-rose-950 uppercase tracking-wider">Zoho CRM Real-Time API Notice</p>
                <p className="text-xs text-rose-800 mt-0.5">{zohoApiError}</p>
              </div>
            </div>
            <button
              onClick={refreshProducts}
              disabled={refreshing}
              className="px-3 py-1.5 rounded-xl bg-white border border-rose-300 hover:bg-rose-100/50 text-rose-800 text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* 1. Dynamic Overview Section Metrics - 6 Real Zoho CRM Metric Cards */}
        <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
          {/* Total Products */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Total Products</span>
              <div className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                <Package className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {metrics.total.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Zoho CRM Catalog</p>
          </div>

          {/* Published Products */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Published</span>
              <div className="w-7 h-7 rounded-lg bg-emerald-50 text-[#057a3b] flex items-center justify-center">
                <CheckCircle2 className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-[#057a3b] tracking-tight">
              {metrics.published.toLocaleString()}
            </div>
            <p className="text-[11px] text-emerald-700/80 mt-1 font-medium">Live on Storefront</p>
          </div>

          {/* Draft Products */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Drafts</span>
              <div className="w-7 h-7 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                <FileText className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-amber-700 tracking-tight">
              {metrics.draft.toLocaleString()}
            </div>
            <p className="text-[11px] text-amber-700/80 mt-1 font-medium">In Review / Unlisted</p>
          </div>

          {/* Unpublished Products */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Unpublished</span>
              <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                <EyeOff className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-rose-700 tracking-tight">
              {metrics.unpublished.toLocaleString()}
            </div>
            <p className="text-[11px] text-rose-700/80 mt-1 font-medium">Hidden from Public</p>
          </div>

          {/* Recently Added */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Recently Added</span>
              <div className="w-7 h-7 rounded-lg bg-orange-50 text-[#ea580c] flex items-center justify-center">
                <Plus className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {metrics.recentlyAdded.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Last 30 days</p>
          </div>

          {/* Recently Updated */}
          <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-2xs hover:shadow-xs transition-shadow">
            <div className="flex items-center justify-between text-slate-500 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Recently Updated</span>
              <div className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Clock className="w-3.5 h-3.5" />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
              {metrics.recentlyUpdated.toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-500 mt-1 font-medium">Last 30 days</p>
          </div>
        </section>

        {/* 2. Product Management Action Bar */}
        <section className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4 shadow-2xs">
          <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
            {/* Search Box */}
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search by Product Name or Code (SKU)..."
                className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15 transition-all"
              />
            </div>

            {/* Category Filter */}
            <div className="relative min-w-[180px]">
              <select
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value);
                  setCurrentPage(1);
                }}
                className="w-full py-2.5 pl-3.5 pr-8 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 font-medium focus:outline-none focus:border-[#ea580c] focus:bg-white cursor-pointer transition-colors"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Status Filter */}
            <div className="relative min-w-[150px]">
              <select
                value={selectedStatus}
                onChange={(e) => {
                  setSelectedStatus(e.target.value as 'all' | 'published' | 'draft' | 'unpublished');
                  setCurrentPage(1);
                }}
                className="w-full py-2.5 pl-3.5 pr-8 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-800 font-medium focus:outline-none focus:border-[#ea580c] focus:bg-white cursor-pointer transition-colors"
              >
                <option value="all">All Status</option>
                <option value="published">Published</option>
                <option value="unpublished">Unpublished</option>
              </select>
            </div>
          </div>

          {/* Add Product Button (Brand Orange) */}
          <button
            onClick={openAddModal}
            className="flex items-center justify-center gap-2 bg-[#ea580c] hover:bg-[#c2410c] active:bg-[#9a3412] text-white font-semibold px-5 py-2.5 rounded-xl text-sm shadow-sm transition-all cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add New Product</span>
          </button>
        </section>

        {/* 3. Product Catalog Table */}
        <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden shadow-2xs">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/50">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-semibold text-slate-700">
              <SlidersHorizontal className="w-4 h-4 text-[#ea580c]" />
              <span>Showing {filteredProducts.length} matching products</span>
            </div>
            <span className="text-xs text-slate-500 font-medium">
              Page {currentPage} of {totalPages}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 text-xs font-bold uppercase tracking-wider">
                  <th className="py-3 px-4 w-16">Preview</th>
                  <th className="py-3 px-4">Product Name &amp; Code</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4">Brand</th>
                  <th className="py-3 px-4">Pack Size</th>
                  <th className="py-3 px-4 text-center">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedProducts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-16 text-center text-slate-500">
                      <FolderTree className="w-10 h-10 text-slate-300 mx-auto mb-3" />
                      <p className="font-semibold text-slate-700">No products match your search or filter.</p>
                      <p className="text-xs text-slate-400 mt-1">Try adjusting the search query or category filter above.</p>
                    </td>
                  </tr>
                ) : (
                  paginatedProducts.map((p) => {
                    const fallbackChain = getProductImageFallbackChain(p);
                    const imgUrl = fallbackChain[0];
                    const isPublished = p.isActive !== false;
                    return (
                      <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3 px-4">
                          <div className="w-12 h-12 rounded-xl bg-white border border-slate-200 overflow-hidden relative flex items-center justify-center p-1">
                            <Image
                              key={imgUrl}
                              ref={(el) => {
                                if (el && el.complete && el.naturalWidth === 0) {
                                  advanceImageFallbackOnElement(el, fallbackChain);
                                }
                              }}
                              src={imgUrl}
                              alt={p.name}
                              width={48}
                              height={48}
                              className="object-contain w-full h-full"
                              onLoad={(e) => {
                                if (e.currentTarget.naturalWidth === 0) {
                                  advanceImageFallbackOnElement(e.currentTarget, fallbackChain);
                                }
                              }}
                              onError={(e) => {
                                advanceImageFallbackOnElement(e.currentTarget, fallbackChain);
                              }}
                            />
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 line-clamp-1">{p.name}</div>
                          <div className="text-xs font-mono text-[#ea580c] mt-0.5 font-bold">{p.sku}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          <div className="font-medium">{p.categoryName || 'Office Supplies'}</div>
                          {p.subcategoryName && (
                            <div className="text-xs text-slate-500">{p.subcategoryName}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-700 font-medium">{p.brandName || 'OfficeBazzar'}</td>
                        <td className="py-3 px-4 text-slate-500 text-xs font-medium">{normalizePackSize(p.packSize)}</td>
                        <td className="py-3 px-4 text-center">
                          {isPublished ? (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-[#057a3b] border border-emerald-200">
                              Published
                            </span>
                          ) : (
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                              Unpublished
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <a
                              href={`/product/${p.slug || (p.sku || '').toLowerCase()}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#057a3b] border border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
                              title="View on live website"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                              <span>Live</span>
                            </a>

                            <button
                              onClick={() => setViewingProduct(p)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#004b87] border border-blue-200 text-xs font-semibold transition-colors cursor-pointer"
                              title="View complete product details"
                            >
                              <Eye className="w-3.5 h-3.5 text-[#004b87]" />
                              <span>View</span>
                            </button>

                            <button
                              onClick={() => openEditModal(p)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                              title="Edit product details"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-slate-600" />
                              <span>Edit</span>
                            </button>

                            {/* Live Publish / Unpublish Toggle */}
                            {isPublished ? (
                              <button
                                onClick={() => handleTogglePublish(p, 'unpublished')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-semibold transition-colors cursor-pointer"
                                title="Unpublish from live website"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Unpublish</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => handleTogglePublish(p, 'published')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-[#057a3b] border border-emerald-200 text-xs font-semibold transition-colors cursor-pointer"
                                title="Publish live to website"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span className="hidden sm:inline">Publish</span>
                              </button>
                            )}

                            <button
                              onClick={() => setDeletingProduct(p)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold transition-colors cursor-pointer"
                              title="Delete product"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span className="hidden sm:inline">Delete</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          {totalPages > 1 && (
            <div className="p-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50">
              <span className="text-xs text-slate-600 font-medium">
                Showing {((currentPage - 1) * pageSize) + 1} to {Math.min(currentPage * pageSize, filteredProducts.length)} of {filteredProducts.length} products
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {totalPages >= 8 && currentPage < 8 && (
                  <button
                    type="button"
                    onClick={() => setCurrentPage(8)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#004b87]/10 border border-[#004b87]/20 text-[11px] font-bold text-[#004b87] hover:bg-[#004b87]/15 cursor-pointer transition-colors"
                  >
                    Jump to Page 8 →
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-2xs"
                  aria-label="Previous Page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="px-3 py-1 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 shadow-2xs">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="p-2 rounded-lg bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer shadow-2xs"
                  aria-label="Next Page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsed = parseInt(pageJumpInput, 10);
                    if (!isNaN(parsed)) {
                      setCurrentPage(Math.min(totalPages, Math.max(1, parsed)));
                      setPageJumpInput('');
                    }
                  }}
                  className="flex items-center gap-1 ml-1"
                >
                  <input
                    type="number"
                    min={1}
                    max={totalPages}
                    value={pageJumpInput}
                    onChange={(e) => setPageJumpInput(e.target.value)}
                    placeholder="Page #"
                    aria-label="Jump to page number"
                    className="w-16 px-2 py-1 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#004b87]"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                  >
                    Go
                  </button>
                </form>
              </div>
            </div>
          )}
        </section>
      </main>

      {/* 4. Delete Confirmation Modal */}
      {deletingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-3xl p-6 shadow-2xl relative">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 border border-rose-200 flex items-center justify-center mb-4">
              <AlertTriangle className="w-6 h-6" />
            </div>

            <h3 className="text-lg font-bold text-slate-900">Delete Product Confirmation</h3>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Are you sure? This will permanently delete the product from Zoho CRM and the website.
            </p>

            <div className="my-4 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-1">
              <div className="font-semibold text-slate-900">{deletingProduct.name}</div>
              <div className="font-mono text-[#ea580c] font-bold">SKU: {deletingProduct.sku}</div>
              <div className="text-slate-500">Category: {deletingProduct.categoryName || 'Office Supplies'}</div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeletingProduct(null)}
                disabled={deleting}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteProduct}
                disabled={deleting}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 active:bg-rose-800 text-white text-xs font-semibold shadow-sm transition-all cursor-pointer flex items-center gap-2 disabled:opacity-50"
              >
                {deleting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Deleting...</span>
                  </>
                ) : (
                  <span>Confirm Delete</span>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5. Add / Edit Product Modal */}
      {(isAddModalOpen || editingProduct) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-150">
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-2xl relative my-8 max-h-[90vh] overflow-y-auto">
            <button
              onClick={() => {
                setIsAddModalOpen(false);
                setEditingProduct(null);
              }}
              className="absolute top-6 right-6 p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-[#ea580c]">
                  {editingProduct ? <Edit3 className="w-5 h-5" /> : <Plus className="w-5 h-5" />}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900">
                    {editingProduct ? 'Edit Existing Product' : 'Add New Product to Zoho CRM'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {editingProduct
                      ? `Updating SKU: ${editingProduct.sku}`
                      : 'Direct synchronization with live catalogue and Zoho CRM Products module'}
                  </p>
                </div>
              </div>

              {editingProduct && (
                <a
                  href={`/product/${editingProduct.slug || (editingProduct.sku || '').toLowerCase()}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-[#057a3b] border border-emerald-200 text-xs font-bold transition-all mr-8"
                  title="View this product live on OfficeBazzar storefront"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>View on Website</span>
                </a>
              )}
            </div>

            <form
              onSubmit={editingProduct ? handleUpdateProduct : handleSaveNewProduct}
              className="space-y-4 text-sm"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. Kangaro Heavy Duty Punch DP-800"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Product Code / SKU *
                  </label>
                  <input
                    type="text"
                    required
                    value={formSku}
                    onChange={(e) => setFormSku(e.target.value.toUpperCase())}
                    placeholder="e.g. OB-STA-1050"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 font-mono font-bold placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Category *
                  </label>
                  <select
                    value={formCategoryId}
                    onChange={(e) => {
                      const newCatId = e.target.value;
                      setFormCategoryId(newCatId);
                      const match = CATEGORIES.find((c) => c.id === newCatId);
                      setFormCategoryName(match ? match.name : 'Office Supplies');
                    }}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-medium focus:outline-none focus:border-[#ea580c] focus:bg-white cursor-pointer"
                  >
                    <option value="office-stationery">Office Stationery</option>
                    <option value="housekeeping-hygiene">Housekeeping & Hygiene</option>
                    <option value="packaging-supplies">Packaging Supplies</option>
                    <option value="printers-technology">Printers & Technology</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Subcategory
                  </label>
                  <div className="space-y-1.5">
                    <select
                      value={selectedSubcategoryValue}
                      onChange={(e) => {
                        if (e.target.value === '__custom__') {
                          // Keep existing custom string
                        } else {
                          setFormSubcategoryName(e.target.value);
                        }
                      }}
                      className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-medium focus:outline-none focus:border-[#ea580c] focus:bg-white cursor-pointer"
                    >
                      <option value="">-- Select Standard Subcategory --</option>
                      {SUBCATEGORIES_BY_CATEGORY[formCategoryId]?.map((sub) => (
                        <option key={sub.id} value={sub.name}>
                          {sub.name}
                        </option>
                      ))}
                      <option value="__custom__">Custom / Enter Manually Below...</option>
                    </select>
                    <input
                      type="text"
                      value={formSubcategoryName}
                      onChange={(e) => setFormSubcategoryName(e.target.value)}
                      placeholder="e.g. Files & Folders, Writing Instruments..."
                      className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Brand</label>
                  <input
                    type="text"
                    value={formBrand}
                    onChange={(e) => setFormBrand(e.target.value)}
                    placeholder="e.g. Kangaro, JK, Diversey"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Unit in Business (Pack Size)
                  </label>
                  <input
                    type="text"
                    value={formPackSize}
                    onChange={(e) => setFormPackSize(e.target.value)}
                    placeholder="e.g. 1 Unit, Box of 10, Ream of 500"
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                  />
                </div>
              </div>

              {/* Status Selector */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Publishing Status *
                </label>
                <select
                  value={formPublishStatus}
                  onChange={(e) => setFormPublishStatus(e.target.value as 'published' | 'draft' | 'unpublished')}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-800 font-medium focus:outline-none focus:border-[#ea580c] focus:bg-white cursor-pointer"
                >
                  <option value="published">Published (Visible in Storefront &amp; Zoho)</option>
                  <option value="draft">Draft (Saved in Admin only)</option>
                  <option value="unpublished">Unpublished (Hidden from Storefront)</option>
                </select>
              </div>

              {/* About this item — Sole Product Copy Editor (Image & Topic Aware + Vary Tone + Manual Edit) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-bold text-slate-700">
                    About this item (Amazon-Style Bullet Points)
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={analyzingProduct}
                      onClick={() => handleGenerateAboutBullets(aboutToneIndex + 1, true)}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#004b87] hover:text-[#ea580c] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {analyzingProduct ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileText className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                      <span>{analyzingProduct ? 'Analyzing Image & Title...' : 'Auto-Generate / Vary Tone'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFormAboutBullets((prev) => [...prev, { highlight: '', text: '' }].slice(0, 6));
                        setAboutAutoGenerated(false);
                      }}
                      className="text-[11px] font-semibold text-[#ea580c] hover:underline cursor-pointer"
                    >
                      + Add Bullet
                    </button>
                  </div>
                </div>

                {/* Compact Read-Only Extracted Facts Debug Strip (Last Auto-Fill / Tone Run) */}
                {lastExtractedFacts && (
                  <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200/90 text-[11px] text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-bold text-[#004b87]">
                      Extracted Facts ({lastExtractedFacts.engine} • {lastExtractedFacts.toneName}
                      {lastExtractedFacts.imagesAnalyzed > 0 ? ` • ${lastExtractedFacts.imagesAnalyzed} img` : ''}):
                    </span>
                    <span>
                      <strong>Brand:</strong> {lastExtractedFacts.brand || '—'}
                    </span>
                    <span>
                      <strong>Category:</strong> {lastExtractedFacts.category || '—'}
                    </span>
                    <span>
                      <strong>Size:</strong> {lastExtractedFacts.size || '— (manual)'}
                    </span>
                    <span>
                      <strong>Pack:</strong> {lastExtractedFacts.packSize || '— (manual)'}
                    </span>
                    {lastExtractedFacts.materialBuild && (
                      <span>
                        <strong>Material:</strong> {lastExtractedFacts.materialBuild}
                      </span>
                    )}
                    {lastExtractedFacts.fallbackReason && (
                      <span className="w-full text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200/80 rounded-lg px-2 py-1 mt-0.5">
                        Vision Notice: {lastExtractedFacts.fallbackReason}
                      </span>
                    )}
                  </div>
                )}

                <div className="border border-slate-200 rounded-2xl p-3 bg-slate-50 space-y-2">
                  {formAboutBullets.length === 0 ? (
                    <div className="text-xs text-slate-500 py-2 text-center">
                      Click <span className="font-semibold text-[#004b87]">Auto-Generate / Vary Tone</span> or{' '}
                      <span className="font-semibold text-[#ea580c]">+ Add Bullet</span> to build scannable product highlights.
                    </div>
                  ) : (
                    formAboutBullets.map((bullet, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-1.5 items-start bg-white p-2 rounded-xl border border-slate-200/80">
                        <input
                          type="text"
                          value={bullet.highlight}
                          title={bullet.highlight}
                          onChange={(e) => {
                            const next = [...formAboutBullets];
                            next[idx] = { ...next[idx], highlight: e.target.value };
                            setFormAboutBullets(next);
                            setAboutAutoGenerated(false);
                          }}
                          placeholder="HIGHLIGHT (e.g. BUILD & FINISH)"
                          className="col-span-12 sm:col-span-4 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] font-bold uppercase tracking-wide text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white"
                        />
                        <input
                          type="text"
                          value={bullet.text}
                          title={bullet.text}
                          onChange={(e) => {
                            const next = [...formAboutBullets];
                            next[idx] = { ...next[idx], text: e.target.value };
                            setFormAboutBullets(next);
                            setAboutAutoGenerated(false);
                          }}
                          placeholder="Concise workplace explanation..."
                          className="col-span-9 sm:col-span-6 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white"
                        />
                        <div className="col-span-3 sm:col-span-2 flex items-center justify-end gap-0.5 pt-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => {
                              if (idx === 0) return;
                              const next = [...formAboutBullets];
                              [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                              setFormAboutBullets(next);
                              setAboutAutoGenerated(false);
                            }}
                            className="p-1 text-slate-400 hover:text-[#004b87] disabled:opacity-30 cursor-pointer"
                            aria-label="Move bullet up"
                            title="Move up"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === formAboutBullets.length - 1}
                            onClick={() => {
                              if (idx === formAboutBullets.length - 1) return;
                              const next = [...formAboutBullets];
                              [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                              setFormAboutBullets(next);
                              setAboutAutoGenerated(false);
                            }}
                            className="p-1 text-slate-400 hover:text-[#004b87] disabled:opacity-30 cursor-pointer"
                            aria-label="Move bullet down"
                            title="Move down"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setFormAboutBullets((prev) => prev.filter((_, i) => i !== idx));
                              setAboutAutoGenerated(false);
                            }}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                            aria-label="Remove bullet"
                            title="Remove"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    {formAboutBullets.filter((b) => b.text.trim()).length} / 6 bullets • Formats as HIGHLIGHT :- concise explanation
                  </span>
                  {aboutAutoGenerated && (
                    <span className="font-semibold text-[#004b87]">
                      Auto-varied tone #{(aboutToneIndex % 4) + 1}
                    </span>
                  )}
                </div>
              </div>

              {/* Multi-Image Gallery Input Area (Front View, Back View & Additional Angles) */}
              <div className="space-y-3">
                <label className="block text-xs font-bold text-slate-700">
                  Product Media Gallery — Front View (Primary)
                </label>
                <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50 space-y-3">
                  <div className="flex flex-col sm:flex-row items-center gap-4">
                    {formImagePreview ? (
                      <div className="product-stage-mint w-24 h-24 rounded-xl border border-[#E2EBE3] overflow-hidden relative shrink-0 p-1 flex items-center justify-center shadow-2xs">
                        <Image
                          src={formImagePreview}
                          alt="Front View Preview"
                          width={96}
                          height={96}
                          className="object-contain w-full h-full"
                          onLoad={(e) => {
                            if (e.currentTarget.naturalWidth === 0) {
                              setFormImagePreview(FALLBACK_PRODUCT_IMAGE);
                            }
                          }}
                          onError={() => setFormImagePreview(FALLBACK_PRODUCT_IMAGE)}
                        />
                      </div>
                    ) : (
                      <div className="w-24 h-24 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-slate-400 shrink-0">
                        <UploadCloud className="w-8 h-8" />
                      </div>
                    )}

                    <div className="flex-1 text-center sm:text-left space-y-2">
                      <div>
                        <input
                          type="file"
                          id="productImageInput"
                          accept="image/*"
                          onChange={handleImageFileChange}
                          className="hidden"
                        />
                        <label
                          htmlFor="productImageInput"
                          className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-slate-100 text-slate-800 rounded-xl text-xs font-semibold border border-slate-200 cursor-pointer transition-colors shadow-2xs"
                        >
                          <UploadCloud className="w-4 h-4 text-[#ea580c]" />
                          <span>{formImagePreview ? 'Upload Front Image' : 'Select Front Image'}</span>
                        </label>
                      </div>

                      {imageBadge && (
                        <div>
                          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-[#004b87]/10 text-[#004b87] border border-[#004b87]/20 shadow-xs">
                            <span className="w-2 h-2 rounded-full bg-[#F97316] animate-pulse" />
                            <span>{imageBadge}</span>
                          </div>
                        </div>
                      )}

                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 font-medium cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={autoRemoveBg}
                          onChange={(e) => {
                            const next = e.target.checked;
                            setAutoRemoveBg(next);
                            if (formImageFile) {
                              setImageBadge(
                                next
                                  ? 'Auto-Removing Background • Fitting 1000×1000 Square • <400KB WebP'
                                  : 'Smart Framing 1000×1000 Square • <400KB WebP'
                              );
                            }
                          }}
                          className="w-3.5 h-3.5 rounded border-slate-300 text-[#004b87] focus:ring-[#004b87]"
                        />
                        <span>Auto-remove background &amp; fit size (1000×1000 WebP)</span>
                      </label>

                      <div className="text-xs text-slate-500 font-medium">
                        Or enter the Front View Image URL directly below:
                      </div>
                    </div>
                  </div>

                  {/* Direct Front Image URL input */}
                  <div>
                    <input
                      type="text"
                      value={formImageUrl}
                      onChange={(e) => {
                        const nextUrl = e.target.value;
                        setFormImageFile(null);
                        setFormImageUrl(nextUrl);
                        const normalized = normalizeProductImageUrl(nextUrl);
                        if (normalized) {
                          setFormImagePreview(normalized);
                        }
                      }}
                      onBlur={(e) => {
                        const normalized = normalizeProductImageUrl(e.target.value);
                        if (normalized) {
                          setFormImageUrl(normalized);
                          setFormImagePreview(normalized);
                          if (!normalized.includes('placeholder-product.svg')) {
                            runSmartImageReanalysis({ imageUrl: normalized });
                          }
                        }
                      }}
                      placeholder="Front View URL: e.g. /assets/products/catalog_2026/OB-PROD.webp or https://..."
                      className="w-full px-3.5 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:ring-1 focus:ring-[#ea580c]"
                    />
                  </div>

                  {/* Back View Slot (images[1]) */}
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        Back View Image (Optional)
                      </span>
                      {(formBackImagePreview || formBackImageUrl) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormBackImageFile(null);
                            setFormBackImageUrl('');
                            setFormBackImagePreview(null);
                          }}
                          className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove Back View
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row items-center gap-3">
                      {formBackImagePreview && (
                        <div className="product-stage-mint w-14 h-14 rounded-lg border border-[#E2EBE3] overflow-hidden shrink-0 p-1 flex items-center justify-center">
                          <Image
                            ref={(el) => {
                              if (el && el.complete && el.naturalWidth === 0) {
                                advanceImageFallbackOnElement(el, [formBackImagePreview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            src={formBackImagePreview}
                            alt="Back View Preview"
                            width={56}
                            height={56}
                            className="object-contain w-full h-full"
                            onLoad={(e) => {
                              if (e.currentTarget.naturalWidth === 0) {
                                advanceImageFallbackOnElement(e.currentTarget, [formBackImagePreview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            onError={(e) => {
                              advanceImageFallbackOnElement(e.currentTarget, [formBackImagePreview, FALLBACK_PRODUCT_IMAGE]);
                            }}
                          />
                        </div>
                      )}
                      <div className="flex-1 w-full flex flex-col sm:flex-row gap-2">
                        <input
                          type="file"
                          id="productBackImageInput"
                          accept="image/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setFormBackImageFile(f);
                              setFormBackImageUrl('');
                              setFormBackImagePreview(URL.createObjectURL(f));
                            }
                          }}
                          className="hidden"
                        />
                        <label
                          htmlFor="productBackImageInput"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 cursor-pointer shrink-0"
                        >
                          <UploadCloud className="w-3.5 h-3.5 text-[#004b87]" />
                          <span>Upload Back</span>
                        </label>
                        <input
                          type="text"
                          value={formBackImageUrl}
                          onChange={(e) => {
                            const v = e.target.value;
                            setFormBackImageFile(null);
                            setFormBackImageUrl(v);
                            setFormBackImagePreview(v.trim() || null);
                          }}
                          placeholder="Or paste Back View image URL (https://...)"
                          className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* View 3 Slot (images[2]) */}
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        View 3 — Side / Detail Image (Optional)
                      </span>
                      {(formView3Preview || formView3Url) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormView3File(null);
                            setFormView3Url('');
                            setFormView3Preview(null);
                          }}
                          className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove View 3
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row items-center gap-3">
                      {formView3Preview && (
                        <div className="product-stage-mint w-14 h-14 rounded-lg border border-[#E2EBE3] overflow-hidden shrink-0 p-1 flex items-center justify-center">
                          <Image
                            ref={(el) => {
                              if (el && el.complete && el.naturalWidth === 0) {
                                advanceImageFallbackOnElement(el, [formView3Preview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            src={formView3Preview}
                            alt="View 3 Preview"
                            width={56}
                            height={56}
                            className="object-contain w-full h-full"
                            onLoad={(e) => {
                              if (e.currentTarget.naturalWidth === 0) {
                                advanceImageFallbackOnElement(e.currentTarget, [formView3Preview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            onError={(e) => {
                              advanceImageFallbackOnElement(e.currentTarget, [formView3Preview, FALLBACK_PRODUCT_IMAGE]);
                            }}
                          />
                        </div>
                      )}
                      <div className="flex-1 w-full flex flex-col sm:flex-row gap-2">
                        <input
                          type="file"
                          id="productView3ImageInput"
                          accept="image/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setFormView3File(f);
                              setFormView3Url('');
                              setFormView3Preview(URL.createObjectURL(f));
                            }
                          }}
                          className="hidden"
                        />
                        <label
                          htmlFor="productView3ImageInput"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 cursor-pointer shrink-0"
                        >
                          <UploadCloud className="w-3.5 h-3.5 text-[#004b87]" />
                          <span>Upload View 3</span>
                        </label>
                        <input
                          type="text"
                          value={formView3Url}
                          onChange={(e) => {
                            const v = e.target.value;
                            setFormView3File(null);
                            setFormView3Url(v);
                            setFormView3Preview(v.trim() || null);
                          }}
                          placeholder="Or paste View 3 image URL (https://...)"
                          className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* View 4 Slot (images[3]) */}
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        View 4 — Pack / Angle Image (Optional)
                      </span>
                      {(formView4Preview || formView4Url) && (
                        <button
                          type="button"
                          onClick={() => {
                            setFormView4File(null);
                            setFormView4Url('');
                            setFormView4Preview(null);
                          }}
                          className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove View 4
                        </button>
                      )}
                    </div>
                    <div className="flex flex-col sm:flex-row items-center gap-3">
                      {formView4Preview && (
                        <div className="product-stage-mint w-14 h-14 rounded-lg border border-[#E2EBE3] overflow-hidden shrink-0 p-1 flex items-center justify-center">
                          <Image
                            ref={(el) => {
                              if (el && el.complete && el.naturalWidth === 0) {
                                advanceImageFallbackOnElement(el, [formView4Preview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            src={formView4Preview}
                            alt="View 4 Preview"
                            width={56}
                            height={56}
                            className="object-contain w-full h-full"
                            onLoad={(e) => {
                              if (e.currentTarget.naturalWidth === 0) {
                                advanceImageFallbackOnElement(e.currentTarget, [formView4Preview, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            onError={(e) => {
                              advanceImageFallbackOnElement(e.currentTarget, [formView4Preview, FALLBACK_PRODUCT_IMAGE]);
                            }}
                          />
                        </div>
                      )}
                      <div className="flex-1 w-full flex flex-col sm:flex-row gap-2">
                        <input
                          type="file"
                          id="productView4ImageInput"
                          accept="image/*"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f) {
                              setFormView4File(f);
                              setFormView4Url('');
                              setFormView4Preview(URL.createObjectURL(f));
                            }
                          }}
                          className="hidden"
                        />
                        <label
                          htmlFor="productView4ImageInput"
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-white hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-semibold border border-slate-200 cursor-pointer shrink-0"
                        >
                          <UploadCloud className="w-3.5 h-3.5 text-[#004b87]" />
                          <span>Upload View 4</span>
                        </label>
                        <input
                          type="text"
                          value={formView4Url}
                          onChange={(e) => {
                            const v = e.target.value;
                            setFormView4File(null);
                            setFormView4Url(v);
                            setFormView4Preview(v.trim() || null);
                          }}
                          placeholder="Or paste View 4 image URL (https://...)"
                          className="flex-1 px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Additional Angles (images[4+]) */}
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700">
                        Additional Gallery Views (Optional)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="file"
                          id="productExtraImagesInput"
                          accept="image/*"
                          multiple
                          onChange={(e) => {
                            const files = Array.from(e.target.files || []);
                            if (files.length > 0) {
                              setFormExtraImageFiles((prev) => [...prev, ...files].slice(0, 6));
                            }
                          }}
                          className="hidden"
                        />
                        <label
                          htmlFor="productExtraImagesInput"
                          className="text-[11px] font-semibold text-[#004b87] hover:text-[#ea580c] cursor-pointer"
                        >
                          + Upload More Files
                        </label>
                        <button
                          type="button"
                          onClick={() => setFormExtraImageUrls((prev) => [...prev, ''])}
                          className="text-[11px] font-semibold text-[#ea580c] hover:underline cursor-pointer"
                        >
                          + Add Image URL
                        </button>
                      </div>
                    </div>
                    {formExtraImageUrls.map((urlVal, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <span className="text-[10px] font-bold text-slate-500 w-12 shrink-0">
                          View {idx + 3}
                        </span>
                        <input
                          type="text"
                          value={urlVal}
                          onChange={(e) => {
                            const next = [...formExtraImageUrls];
                            next[idx] = e.target.value;
                            setFormExtraImageUrls(next);
                          }}
                          placeholder="https://... (side, detail, or packaging view)"
                          className="flex-1 px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                        />
                        <button
                          type="button"
                          onClick={() => setFormExtraImageUrls((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                          aria-label="Remove view"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    {formExtraImageFiles.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {formExtraImageFiles.map((f, idx) => (
                          <span
                            key={`${f.name}-${idx}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-slate-200 text-[11px] text-slate-700"
                          >
                            <span className="truncate max-w-[140px]">{f.name}</span>
                            <button
                              type="button"
                              onClick={() => setFormExtraImageFiles((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Product Video URL */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Product Video URL (Optional — YouTube, Vimeo, or MP4/Cloudinary)
                </label>
                <input
                  type="url"
                  value={formVideoUrl}
                  onChange={(e) => setFormVideoUrl(e.target.value)}
                  placeholder="e.g. https://www.youtube.com/watch?v=... or https://res.cloudinary.com/.../demo.mp4"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c] focus:bg-white focus:ring-2 focus:ring-[#ea580c]/15"
                />
              </div>

              {/* Standardized 5 Product Specifications with Image & Title Auto-Fill + Manual Override Lock */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-xs font-bold text-slate-700">
                    Product Specifications (5 Standardized Rows)
                  </label>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={analyzingProduct}
                      onClick={handleAutoFillSpecsFromImageAndTitle}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#004b87] hover:text-[#ea580c] disabled:opacity-50 cursor-pointer"
                    >
                      {analyzingProduct ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <SlidersHorizontal className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                      <span>{analyzingProduct ? 'Analyzing Image & Title...' : 'Auto-Fill Specs From Image & Title'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormSpecRows((prev) => [...prev, { key: '', value: '' }])}
                      className="text-[11px] font-semibold text-[#ea580c] hover:underline cursor-pointer"
                    >
                      + Add Custom Spec Row
                    </button>
                  </div>
                </div>

                {/* Quick-add spec presets */}
                <div className="flex flex-wrap gap-1.5">
                  {SPEC_PRESETS.map((preset) => {
                    const exists = formSpecRows.some(
                      (r) => String(r?.key ?? '').trim().toLowerCase() === String(preset ?? '').toLowerCase()
                    );
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={exists}
                        onClick={() => setFormSpecRows((prev) => [...prev, { key: preset, value: '' }])}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${
                          exists
                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-[#004b87] hover:text-[#004b87] cursor-pointer'
                        }`}
                      >
                        + {preset}
                      </button>
                    );
                  })}
                </div>

                {formSpecRows.length > 0 && (
                  <div className="border border-slate-200 rounded-2xl p-3 bg-slate-50 space-y-2">
                    {formSpecRows.map((row, idx) => {
                      const lowerKey = String(row?.key ?? '').trim().toLowerCase();
                      const isLocked = Boolean(lowerKey && lockedSpecKeys[lowerKey]);
                      return (
                        <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={row.key}
                            title={row.key}
                            onChange={(e) => {
                              const next = [...formSpecRows];
                              next[idx] = { ...next[idx], key: e.target.value };
                              setFormSpecRows(next);
                            }}
                            placeholder="Spec Name (e.g. Material / Build)"
                            className="col-span-4 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                          />
                          <input
                            type="text"
                            value={row.value}
                            title={row.value}
                            onChange={(e) => {
                              const next = [...formSpecRows];
                              next[idx] = { ...next[idx], value: e.target.value };
                              setFormSpecRows(next);
                              if (lowerKey) {
                                setLockedSpecKeys((prev) => ({ ...prev, [lowerKey]: true }));
                              }
                            }}
                            placeholder="Value (e.g. 80 GSM Paper, Wire-O Binding)"
                            className="col-span-6 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#ea580c]"
                          />
                          <div className="col-span-2 flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                if (!lowerKey) return;
                                setLockedSpecKeys((prev) => ({ ...prev, [lowerKey]: !prev[lowerKey] }));
                              }}
                              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                isLocked
                                  ? 'text-amber-600 bg-amber-50 hover:bg-amber-100'
                                  : 'text-slate-400 hover:text-[#004b87]'
                              }`}
                              title={isLocked ? 'Manual override locked (click to allow auto-fill)' : 'Unlocked (auto-fill can update)'}
                              aria-label={isLocked ? 'Unlock specification row' : 'Lock specification row'}
                            >
                              {isLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (lowerKey) {
                                  setLockedSpecKeys((prev) => {
                                    const copy = { ...prev };
                                    delete copy[lowerKey];
                                    return copy;
                                  });
                                }
                                setFormSpecRows((prev) => prev.filter((_, i) => i !== idx));
                              }}
                              className="p-1.5 text-slate-400 hover:text-rose-600 cursor-pointer"
                              aria-label="Remove specification row"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setIsAddModalOpen(false);
                    setEditingProduct(null);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] active:bg-[#9a3412] text-white text-xs font-semibold shadow-sm flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{editingProduct ? 'Publishing Changes...' : 'Publishing Product...'}</span>
                    </>
                  ) : (
                    <span>{editingProduct ? 'Publish Changes' : 'Publish Product'}</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 6. Product View Modal (Separate View Mode) */}
      {viewingProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm overflow-y-auto animate-in fade-in duration-150">
          <div className="w-full max-w-3xl bg-white border border-slate-200 rounded-3xl p-6 sm:p-8 shadow-2xl relative my-8 max-h-[90vh] overflow-y-auto">
            <button
              onClick={() => setViewingProduct(null)}
              className="absolute top-6 right-6 p-2 rounded-xl text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              title="Close View Modal"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-6 pb-4 border-b border-slate-200">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center text-[#004b87]">
                <Eye className="w-5 h-5" />
              </div>
              <div className="flex-1 min-w-0 pr-8">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold text-slate-900">Product Specifications &amp; Overview</h2>
                  <span className="font-mono text-xs font-bold text-[#ea580c] bg-orange-50 px-2.5 py-0.5 rounded-lg border border-orange-200">
                    {viewingProduct.sku}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Detailed institutional catalogue specifications &amp; live synchronization status
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              {/* Left Column: Large Image & Quick Actions */}
              <div className="md:col-span-5 flex flex-col items-center">
                <div className="product-stage-mint w-full aspect-square max-w-[280px] rounded-2xl border border-[#E2EBE3] p-4 flex items-center justify-center relative shadow-inner overflow-hidden">
                  {(() => {
                    const viewChain = getProductImageFallbackChain(viewingProduct);
                    return (
                      <Image
                        key={viewChain[0]}
                        ref={(el) => {
                          if (el && el.complete && el.naturalWidth === 0) {
                            advanceImageFallbackOnElement(el, viewChain);
                          }
                        }}
                        src={viewChain[0]}
                        alt={viewingProduct.name}
                        width={260}
                        height={260}
                        className="object-contain max-h-[240px] w-auto"
                        onLoad={(e) => {
                          if (e.currentTarget.naturalWidth === 0) {
                            advanceImageFallbackOnElement(e.currentTarget, viewChain);
                          }
                        }}
                        onError={(e) => {
                          advanceImageFallbackOnElement(e.currentTarget, viewChain);
                        }}
                      />
                    );
                  })()}
                </div>

                <div className="w-full mt-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                    <span className="text-slate-500 font-medium">Publishing Status:</span>
                    {viewingProduct.isActive !== false ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-[#057a3b] border border-emerald-200">
                        Published (Active)
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-600 border border-slate-200">
                        Unpublished / Draft
                      </span>
                    )}
                  </div>

                  {viewingProduct.isActive !== false && (
                    <Link
                      href={`/product/${viewingProduct.slug}`}
                      target="_blank"
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold transition-colors border border-slate-200 shadow-2xs"
                    >
                      <span>View on Live Storefront</span>
                      <ExternalLink className="w-3.5 h-3.5 text-[#ea580c]" />
                    </Link>
                  )}
                </div>
              </div>

              {/* Right Column: Key Details & Specifications */}
              <div className="md:col-span-7 space-y-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900 leading-snug">
                    {viewingProduct.name}
                  </h3>
                  <div className="text-xs font-mono text-[#ea580c] font-bold mt-1">
                    SKU: {viewingProduct.sku}
                  </div>
                </div>

                {/* 10-Field Specification Grid */}
                <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-2xl p-4">
                  <div>
                    <span className="text-slate-500 font-medium block">Category</span>
                    <span className="font-semibold text-slate-800">
                      {viewingProduct.categoryName || 'Office Stationery'}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Subcategory</span>
                    <span className="font-semibold text-slate-800">
                      {viewingProduct.subcategoryName || '—'}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Brand</span>
                    <span className="font-semibold text-slate-800">
                      {viewingProduct.brandName || 'OfficeBazzar'}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Pack Size / Unit</span>
                    <span className="font-semibold text-slate-800">
                      {normalizePackSize(viewingProduct.packSize)}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-500 font-medium block">Commercial Terms</span>
                    <span className="font-semibold text-slate-800">
                      {viewingProduct.price ? `₹${viewingProduct.price}` : 'Quote on Request (RFQ)'}
                    </span>
                  </div>

                  <div className="col-span-2 pt-2 border-t border-slate-200/80">
                    <span className="text-slate-500 font-medium block">Zoho CRM Record ID</span>
                    <span className="font-mono text-xs font-bold text-slate-700 break-all">
                      {viewingProduct.zohoProductId || `Zoho Synced (${viewingProduct.sku})`}
                    </span>
                  </div>
                </div>

                {/* Description Box */}
                <div>
                  <span className="text-xs font-bold text-slate-700 block mb-1.5">
                    Product Description
                  </span>
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-700 leading-relaxed max-h-36 overflow-y-auto whitespace-pre-wrap">
                    {viewingProduct.description || 'No description provided for this catalogue item.'}
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-between">
              <span className="text-xs text-slate-400 font-medium">
                Record ID: {viewingProduct.id}
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setViewingProduct(null)}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const prodToEdit = viewingProduct;
                    setViewingProduct(null);
                    openEditModal(prodToEdit);
                  }}
                  className="px-5 py-2 rounded-xl bg-[#ea580c] hover:bg-[#c2410c] text-white text-xs font-semibold shadow-sm transition-all cursor-pointer flex items-center gap-1.5"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Edit this Product</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
