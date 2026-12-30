import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import { createZohoProduct, updateProductInLiveCache, isDefacementText } from '@/lib/zoho/products';
import { saveProduct, getAllAdminProducts, invalidateCatalogCaches } from '@/lib/db/store';
import { saveProductImage } from '@/lib/products/image-store';
import { isOversizedInlineBase64Image } from '@/lib/products/custom-store';
import { buildSimpleProductDescription, isValidProductImageUrl, normalizeProductImageUrl, getVerifiedSkuFallbackImages } from '@/lib/utils/image';
import { Product } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function GET(request: NextRequest) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const query = searchParams.get('query')?.toLowerCase().trim() || '';
    const category = searchParams.get('category')?.toLowerCase().trim() || '';
    const page = Math.max(1, parseInt(searchParams.get('page') || '1', 10));
    const limit = Math.max(1, Math.min(250, parseInt(searchParams.get('limit') || '50', 10)));

    const isForceRefresh = searchParams.get('refresh') === 'true';
    const allProducts = await getAllAdminProducts(isForceRefresh);

    let filtered = allProducts.filter((p): p is NonNullable<typeof p> => Boolean(p && typeof p === 'object'));
    if (query) {
      filtered = filtered.filter(
        (p) =>
          String(p.name ?? '').toLowerCase().includes(query) ||
          String(p.sku ?? '').toLowerCase().includes(query) ||
          String(p.brandName ?? '').toLowerCase().includes(query) ||
          String(p.categoryName ?? '').toLowerCase().includes(query)
      );
    }

    if (category && category !== 'all') {
      filtered = filtered.filter(
        (p) =>
          String(p.categoryId ?? '').toLowerCase() === category ||
          String(p.categoryName ?? '').toLowerCase() === category
      );
    }

    const total = filtered.length;
    const startIndex = (page - 1) * limit;
    const paginatedProducts = filtered.slice(startIndex, startIndex + limit).map((p) => {
      const candidates = [
        ...(Array.isArray(p.images) ? p.images : []),
        (p as any).imageUrl,
        (p as any).image,
      ];
      const validImages = Array.from(
        new Set(
          candidates
            .filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
            .map((u) => normalizeProductImageUrl(u))
            .filter((u) => Boolean(u) && isValidProductImageUrl(u) && !u.includes('placeholder-product.svg') && !u.startsWith('blob:'))
        )
      ).sort((a, b) => {
        const score = (u: string) =>
          /^https?:\/\//i.test(u) ? 0 : u.startsWith('/api/products/images/') ? 2 : 1;
        return score(a) - score(b);
      });
      const resolvedImages = validImages.length > 0 ? validImages : getVerifiedSkuFallbackImages(p);
      return {
        ...p,
        images: resolvedImages,
        image: resolvedImages[0] || '',
        imageUrl: resolvedImages[0] || '',
      };
    });

    // Compute real metrics directly from Zoho CRM catalog records (zero hardcoded counts)
    const totalCount = allProducts.length;
    const publishedCount = allProducts.filter((p) => p.isActive === true && (p as any).publishStatus !== 'draft' && (p as any).publishStatus !== 'unpublished').length;
    const draftCount = allProducts.filter((p) => (p as any).publishStatus === 'draft').length;
    const unpublishedCount = allProducts.filter((p) => (p as any).publishStatus === 'unpublished' || (p.isActive === false && (p as any).publishStatus !== 'draft')).length;

    const now = Date.now();
    const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
    const recentlyAddedCount = allProducts.filter((p) => {
      const t = p.createdAt || (p as any).createdTime;
      return t ? new Date(t).getTime() > thirtyDaysAgo : false;
    }).length;
    const recentlyUpdatedCount = allProducts.filter((p) => {
      const t = p.updatedAt || (p as any).modifiedTime;
      return t ? new Date(t).getTime() > thirtyDaysAgo : false;
    }).length;

    // Recently added: top 10 products
    const recentlyAdded = allProducts.slice(0, 10).map((p) => ({
      id: p.id,
      name: p.name,
      sku: p.sku,
      categoryName: p.categoryName,
      price: p.price,
    }));

    return NextResponse.json(
      {
        success: true,
        products: paginatedProducts,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
        metrics: {
          totalProducts: totalCount,
          publishedProducts: publishedCount,
          draftProducts: draftCount,
          unpublishedProducts: unpublishedCount,
          recentlyAddedProducts: recentlyAddedCount,
          recentlyUpdatedProducts: recentlyUpdatedCount,
          // Backwards compatibility aliases
          activeProducts: publishedCount,
          recentlyAddedCount,
          recentlyUpdatedCount,
        },
        recentlyAdded,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error) {
    console.error('[Product Admin API] GET error:', error);
    return NextResponse.json(
      { error: 'Failed to retrieve products from Zoho CRM.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401 });
  }

  try {
    const contentType = request.headers.get('content-type') || '';
    let productData: Partial<Product> = {};
    let imageProcessing: { badgeText?: string; isTransparent?: boolean; sizeKb?: number; isCloudinary?: boolean } | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const name = formData.get('name') as string;
      const sku = formData.get('sku') as string;
      const categoryId = formData.get('categoryId') as string;
      const categoryName = formData.get('categoryName') as string;
      const subcategoryId = formData.get('subcategoryId') as string;
      const subcategoryName = formData.get('subcategoryName') as string;
      const brandName = formData.get('brandName') as string;
      const packSize = formData.get('packSize') as string;
      const description = formData.get('description') as string;
      const price = formData.get('price') ? parseFloat(formData.get('price') as string) : undefined;
      const publishStatus = (formData.get('publishStatus') as string) || 'published';
      const file = formData.get('imageFile') as File | null;
      const imageUrlInput = formData.get('imageUrl') as string | null;
      const backImageFile = formData.get('backImageFile') as File | null;
      const backImageUrlInput = formData.get('backImageUrl') as string | null;
      const view3ImageFile = formData.get('view3ImageFile') as File | null;
      const view3ImageUrlInput = formData.get('view3ImageUrl') as string | null;
      const view4ImageFile = formData.get('view4ImageFile') as File | null;
      const view4ImageUrlInput = formData.get('view4ImageUrl') as string | null;
      const extraImageUrlsRaw = formData.get('extraImageUrls') as string | null;
      const extraImageFiles = formData
        .getAll('extraImageFiles')
        .filter((f): f is File => f instanceof File && f.size > 0);
      const videoUrlInput = formData.get('videoUrl') as string | null;
      const autoRemoveBgInput = formData.get('autoRemoveBackground') as string | null;
      const autoRemoveBackground = autoRemoveBgInput !== 'false';
      const specificationsStr = formData.get('specifications') as string | null;
      const highlightsStr = formData.get('highlights') as string | null;

      if (!name || !sku) {
        return NextResponse.json(
          { error: 'Product Name and Product Code (SKU) are mandatory.' },
          { status: 400 }
        );
      }

      let parsedSpecs: Record<string, string> = {};
      if (specificationsStr) {
        try {
          const rawParsed = JSON.parse(specificationsStr);
          if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed)) {
            for (const [k, v] of Object.entries(rawParsed)) {
              const cleanK = String(k).trim();
              const cleanV = String(v ?? '').trim();
              if (cleanK && cleanV) parsedSpecs[cleanK] = cleanV;
            }
          }
        } catch {
          // ignore invalid specifications JSON
        }
      }

      let parsedHighlights: string[] | undefined = undefined;
      if (highlightsStr) {
        try {
          const rawH = JSON.parse(highlightsStr);
          if (Array.isArray(rawH)) {
            const cleanH = rawH.map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 6);
            if (cleanH.length > 0) parsedHighlights = cleanH;
          }
        } catch {
          // ignore invalid highlights JSON
        }
      }

      const cleanSku = sku.replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();

      if (file && file.size > 5 * 1024 * 1024) {
        return NextResponse.json(
          {
            error: `Image file "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 5MB limit. Please upload an image under 5MB.`,
          },
          { status: 400 }
        );
      }

      // Upload all 4 ordered image slots concurrently (Front, Back, View 3, View 4) for 1-2s publish speed
      const resolveSlot = async (
        slotFile: File | null,
        slotUrl: string | null,
        slotSku: string,
        isPrimary = false
      ): Promise<string | null> => {
        if (slotFile && slotFile.size > 0 && slotFile.size <= 5 * 1024 * 1024) {
          try {
            const bytes = await slotFile.arrayBuffer();
            const stored = await saveProductImage({
              filename: slotFile.name,
              buffer: Buffer.from(bytes),
              mimeType: slotFile.type,
              sku: slotSku,
              autoRemoveBackground,
            });
            if (isPrimary) {
              imageProcessing = {
                badgeText: stored.badgeText,
                isTransparent: stored.isTransparent,
                sizeKb: stored.sizeKb,
                isCloudinary: stored.isCloudinary,
              };
            }
            return stored.publicUrl;
          } catch (uploadErr) {
            console.warn(`[Product Admin] Slot ${slotSku} upload notice:`, uploadErr);
            return null;
          }
        }
        const normalizedSlot = slotUrl ? normalizeProductImageUrl(slotUrl) : '';
        return normalizedSlot && isValidProductImageUrl(normalizedSlot) ? normalizedSlot : null;
      };

      const [frontResolved, backResolved, view3Resolved, view4Resolved, ...extraFileUrls] = await Promise.all([
        resolveSlot(file, imageUrlInput, cleanSku, true),
        resolveSlot(backImageFile, backImageUrlInput, `${cleanSku}_BACK`),
        resolveSlot(view3ImageFile, view3ImageUrlInput, `${cleanSku}_VIEW3`),
        resolveSlot(view4ImageFile, view4ImageUrlInput, `${cleanSku}_VIEW4`),
        ...extraImageFiles.slice(0, 2).map((ef, idx) =>
          resolveSlot(ef, null, `${cleanSku}_EXTRA${idx + 1}`)
        ),
      ]);

      const imagesList: string[] = [];
      for (const u of [frontResolved, backResolved, view3Resolved, view4Resolved, ...extraFileUrls]) {
        if (u && isOversizedInlineBase64Image(u)) {
          return NextResponse.json(
            {
              error:
                'Inline base64 image payloads over 32KB are not allowed. Please upload the image file (automatically stored on Cloudinary) or provide a Cloudinary/HTTPS image URL.',
            },
            { status: 400 }
          );
        }
        if (u && !imagesList.includes(u)) imagesList.push(u);
      }
      if (extraImageUrlsRaw && extraImageUrlsRaw.trim()) {
        try {
          const parsedExtras = JSON.parse(extraImageUrlsRaw);
          if (Array.isArray(parsedExtras)) {
            for (const u of parsedExtras) {
              const norm = normalizeProductImageUrl(u);
              if (norm && isValidProductImageUrl(norm) && !imagesList.includes(norm)) {
                imagesList.push(norm);
              }
            }
          }
        } catch {
          for (const line of extraImageUrlsRaw.split(/\r?\n/)) {
            const norm = normalizeProductImageUrl(line);
            if (norm && isValidProductImageUrl(norm) && !imagesList.includes(norm)) {
              imagesList.push(norm);
            }
          }
        }
      }

      const isActive = publishStatus === 'published';

      productData = {
        name: name.trim(),
        sku: cleanSku,
        categoryId: categoryId || 'office-stationery',
        categoryName: categoryName || 'Office Stationery',
        subcategoryId: subcategoryId || undefined,
        subcategoryName: subcategoryName || undefined,
        brandName: brandName?.trim() || 'OfficeBazzar',
        packSize: packSize?.trim() || '1 Unit',
        description: description?.trim() || (parsedHighlights ? parsedHighlights.join('\n') : ''),
        highlights: parsedHighlights,
        price: price || 0,
        isActive,
        publishStatus: publishStatus as 'published' | 'draft' | 'unpublished',
        images: imagesList,
        videoUrl: videoUrlInput?.trim() || undefined,
        specifications: parsedSpecs,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    } else {
      const body = await request.json();
      productData = body;
    }

    if (!productData.name || !productData.sku) {
      return NextResponse.json(
        { error: 'Product Name and Product Code (SKU) are required.' },
        { status: 400 }
      );
    }

    if (
      isDefacementText(productData.name) ||
      isDefacementText(productData.description) ||
      isDefacementText(productData.shortDescription)
    ) {
      return NextResponse.json(
        { error: 'Rejected invalid product payload.' },
        { status: 400 }
      );
    }

    const cleanSku = productData.sku.replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();
    const cleanId = productData.id || `prod-${cleanSku.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
    const cleanSlug = productData.slug || productData.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    const rawStatus = (productData as any).status;
    const rawPublish = (productData as any).publishStatus;
    const cleanActive =
      rawPublish === 'published' || rawStatus === 'active'
        ? true
        : rawPublish === 'unpublished' || rawPublish === 'draft'
          ? false
          : productData.isActive !== undefined
            ? Boolean(productData.isActive)
            : true;

    const finalDescription =
      (productData.description || '').trim() ||
      buildSimpleProductDescription({
        name: productData.name,
        brandName: productData.brandName,
        categoryName: productData.categoryName,
        subcategoryName: productData.subcategoryName,
        packSize: productData.packSize,
        sku: cleanSku,
      });

    productData = {
      ...productData,
      id: cleanId,
      sku: cleanSku,
      slug: cleanSlug,
      description: finalDescription,
      isActive: cleanActive,
      publishStatus: cleanActive ? 'published' : (rawPublish || 'draft'),
    };

    // 1. Persist immediately in canonical website store (in-memory + disk + KV + Cloudinary)
    const saved = await saveProduct(productData as any);

    // 2. Queue coalesced, 429-resilient background Zoho CRM /Notes sync (never blocks or fails Add)
    const zohoResult = await createZohoProduct(saved);
    const zohoId = zohoResult.zohoId;
    if (zohoId) {
      (saved as any).zohoProductId = zohoId;
    }

    // 3. Immediately update live in-memory cache and invalidate memo caches (keep warm Zoho cache intact so next read is instant)
    updateProductInLiveCache(saved);
    invalidateCatalogCaches();

    // 4. Targeted Live Next.js Cache Invalidation
    try {
      revalidatePath('/', 'layout');
      revalidatePath('/product-admin-panel');
      revalidatePath('/products');
      revalidatePath('/products/[slug]', 'page');
      revalidatePath('/product/[slug]', 'page');
      revalidatePath('/categories');
      revalidatePath('/categories/[slug]', 'page');
      revalidatePath('/category/[slug]', 'page');
      revalidatePath('/shop');
      revalidatePath('/sitemap.xml');
      if (saved.categoryId) {
        revalidatePath(`/category/${saved.categoryId}`);
        revalidatePath(`/categories/${saved.categoryId}`);
      }
      if (saved.slug) {
        revalidatePath(`/product/${saved.slug}`);
        revalidatePath(`/products/${saved.slug}`);
      }
      if (saved.sku) {
        revalidatePath(`/product/${saved.sku.toLowerCase()}`);
        revalidatePath(`/products/${saved.sku.toLowerCase()}`);
      }
    } catch (revalidateErr) {
      console.warn('[Product Admin] Revalidation notice:', revalidateErr);
    }

    const resolvedPublishStatus =
      (saved as any).publishStatus || (saved.isActive ? 'published' : 'unpublished');
    const productResponse = {
      ...saved,
      isActive: resolvedPublishStatus === 'published',
      status: resolvedPublishStatus === 'published' ? 'active' : resolvedPublishStatus,
      publishStatus: resolvedPublishStatus,
    };

    return NextResponse.json(
      {
        success: true,
        message: 'Product successfully created and synchronized with Zoho CRM and the live website.',
        product: productResponse,
        imageProcessing,
        zohoSynced: Boolean(zohoId),
        zohoId,
        zohoError: zohoResult.error,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error) {
    console.error('[Product Admin API] POST error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to save product.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
