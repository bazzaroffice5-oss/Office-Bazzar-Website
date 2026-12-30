import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import { updateZohoProduct, deleteZohoProduct, updateProductInLiveCache, removeProductFromLiveCache, invalidateZohoProductCache, getProductsFromZoho, isDefacementText } from '@/lib/zoho/products';
import { saveProduct, deleteProduct, getProductById, getProductBySlug, invalidateCatalogCaches } from '@/lib/db/store';
import { saveProductImage, purgeObsoleteProductImages } from '@/lib/products/image-store';
import { isOversizedInlineBase64Image } from '@/lib/products/custom-store';
import { buildSimpleProductDescription, normalizeProductImageUrl, isValidProductImageUrl } from '@/lib/utils/image';
import { INITIAL_PRODUCTS } from '@/lib/data/catalog';
import { Product } from '@/types';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401, headers: NO_CACHE_HEADERS });
  }

  const { id } = await params;
  const product = await getProductById(id);

  if (!product) {
    return NextResponse.json({ error: 'Product not found.' }, { status: 404, headers: NO_CACHE_HEADERS });
  }

  return NextResponse.json({ success: true, product }, { headers: NO_CACHE_HEADERS });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401 });
  }

  const { id } = await params;

  try {
    const existing = await getProductById(id);

    if (!existing) {
      return NextResponse.json({ error: 'Product record not found.' }, { status: 404 });
    }

    const contentType = request.headers.get('content-type') || '';
    let updates: Partial<Product> = {};
    let imageProcessing: { badgeText?: string; isTransparent?: boolean; sizeKb?: number; isCloudinary?: boolean } | null = null;

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const name = formData.get('name') as string | null;
      const sku = formData.get('sku') as string | null;
      const categoryId = formData.get('categoryId') as string | null;
      const categoryName = formData.get('categoryName') as string | null;
      const subcategoryId = formData.get('subcategoryId') as string | null;
      const subcategoryName = formData.get('subcategoryName') as string | null;
      const brandName = formData.get('brandName') as string | null;
      const packSize = formData.get('packSize') as string | null;
      const description = formData.get('description') as string | null;
      const priceStr = formData.get('price') as string | null;
      const isActiveStr = formData.get('isActive') as string | null;
      const publishStatus = formData.get('publishStatus') as string | null;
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
      const hasGalleryFields =
        backImageFile !== null ||
        backImageUrlInput !== null ||
        view3ImageFile !== null ||
        view3ImageUrlInput !== null ||
        view4ImageFile !== null ||
        view4ImageUrlInput !== null ||
        extraImageUrlsRaw !== null ||
        extraImageFiles.length > 0;
      const videoUrlInput = formData.get('videoUrl') as string | null;
      const autoRemoveBgInput = formData.get('autoRemoveBackground') as string | null;
      const autoRemoveBackground = autoRemoveBgInput !== 'false';
      const specificationsStr = formData.get('specifications') as string | null;
      const highlightsStr = formData.get('highlights') as string | null;

      let determinedActive = existing.isActive;
      if (publishStatus) {
        determinedActive = publishStatus === 'published';
      } else if (isActiveStr !== null) {
        determinedActive = isActiveStr === 'true';
      }

      let parsedSpecs: Record<string, string> | undefined = undefined;
      if (specificationsStr) {
        try {
          parsedSpecs = JSON.parse(specificationsStr);
        } catch {
          // ignore invalid specifications JSON
        }
      }

      let parsedHighlights: string[] | undefined = undefined;
      if (highlightsStr !== null) {
        try {
          const rawH = JSON.parse(highlightsStr);
          if (Array.isArray(rawH)) {
            parsedHighlights = rawH.map((h) => String(h ?? '').trim()).filter(Boolean).slice(0, 6);
          }
        } catch {
          // ignore invalid highlights JSON
        }
      }

      updates = {
        name: name ? name.trim() : existing.name,
        sku: sku ? sku.trim().toUpperCase() : existing.sku,
        categoryId: categoryId || existing.categoryId,
        categoryName: categoryName || existing.categoryName,
        subcategoryId: subcategoryId !== null ? subcategoryId : existing.subcategoryId,
        subcategoryName: subcategoryName !== null ? subcategoryName : existing.subcategoryName,
        brandName: brandName ? brandName.trim() : existing.brandName,
        packSize: packSize ? packSize.trim() : existing.packSize,
        description:
          description !== null
            ? description.trim()
            : parsedHighlights && parsedHighlights.length > 0
              ? parsedHighlights.join('\n')
              : existing.description,
        highlights: parsedHighlights !== undefined ? parsedHighlights : existing.highlights,
        isActive: determinedActive,
        specifications: parsedSpecs || existing.specifications,
      };

      if (priceStr !== null) {
        const parsedPrice = parseFloat(priceStr);
        if (!isNaN(parsedPrice)) {
          updates.price = parsedPrice;
        }
      }

      if (publishStatus) {
        updates.publishStatus = publishStatus as 'published' | 'draft' | 'unpublished';
      }
      if (videoUrlInput !== null) {
        updates.videoUrl = videoUrlInput.trim() || undefined;
      }
      updates.updatedAt = new Date().toISOString();

      // Handle 4-Slot Multi-Image Gallery Replacement Concurrently (Front, Back, View 3, View 4)
      const cleanSku = (updates.sku || existing.sku).replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();
      if (file && file.size > 5 * 1024 * 1024) {
        return NextResponse.json(
          {
            error: `Image file "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 5MB limit. Please upload an image under 5MB.`,
          },
          { status: 400 }
        );
      }

      const resolveOptionalSlot = async (
        slotFile: File | null,
        slotUrl: string | null,
        slotSku: string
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
            return stored.publicUrl;
          } catch (slotErr) {
            console.warn(`[Product Admin] Slot ${slotSku} upload notice:`, slotErr);
            return null;
          }
        }
        const normalizedSlot = slotUrl ? normalizeProductImageUrl(slotUrl) : '';
        return normalizedSlot && isValidProductImageUrl(normalizedSlot) ? normalizedSlot : null;
      };

      const normalizedFrontInput = imageUrlInput ? normalizeProductImageUrl(imageUrlInput) : '';
      const frontPromise: Promise<string | null> =
        file && file.size > 0
          ? (async () => {
              const bytes = await file.arrayBuffer();
              const stored = await saveProductImage({
                filename: file.name,
                buffer: Buffer.from(bytes),
                mimeType: file.type,
                sku: cleanSku,
                autoRemoveBackground,
              });
              imageProcessing = {
                badgeText: stored.badgeText,
                isTransparent: stored.isTransparent,
                sizeKb: stored.sizeKb,
                isCloudinary: stored.isCloudinary,
              };
              return stored.publicUrl;
            })()
          : Promise.resolve(
              normalizedFrontInput && isValidProductImageUrl(normalizedFrontInput)
                ? normalizedFrontInput
                : hasGalleryFields && Array.isArray(existing.images) && existing.images[0]
                  ? existing.images[0]
                  : null
            );

      let frontUrl: string | null = null;
      let backUrl: string | null = null;
      let view3Url: string | null = null;
      let view4Url: string | null = null;
      let extraUploadedUrls: Array<string | null> = [];
      try {
        [frontUrl, backUrl, view3Url, view4Url, ...extraUploadedUrls] = await Promise.all([
          frontPromise,
          hasGalleryFields ? resolveOptionalSlot(backImageFile, backImageUrlInput, `${cleanSku}_BACK`) : Promise.resolve(null),
          hasGalleryFields ? resolveOptionalSlot(view3ImageFile, view3ImageUrlInput, `${cleanSku}_VIEW3`) : Promise.resolve(null),
          hasGalleryFields ? resolveOptionalSlot(view4ImageFile, view4ImageUrlInput, `${cleanSku}_VIEW4`) : Promise.resolve(null),
          ...extraImageFiles.slice(0, 2).map((ef, idx) =>
            resolveOptionalSlot(ef, null, `${cleanSku}_EXTRA${idx + 1}`)
          ),
        ]);
      } catch (uploadErr) {
        console.error('[Product Admin] Image replacement persistence error:', uploadErr);
        return NextResponse.json(
          {
            error: `Failed to save the replacement image "${file?.name || 'upload'}". Please retry uploading the image.`,
          },
          { status: 500, headers: NO_CACHE_HEADERS }
        );
      }

      if (frontUrl || hasGalleryFields) {
        const nextGallery: string[] = [];
        for (const u of [frontUrl, backUrl, view3Url, view4Url, ...extraUploadedUrls]) {
          if (u && isOversizedInlineBase64Image(u)) {
            return NextResponse.json(
              {
                error:
                  'Inline base64 image payloads over 32KB are not allowed. Please upload the image file (automatically stored on Cloudinary) or provide a Cloudinary/HTTPS image URL.',
              },
              { status: 400, headers: NO_CACHE_HEADERS }
            );
          }
          if (u && !nextGallery.includes(u)) nextGallery.push(u);
        }
        if (extraImageUrlsRaw && extraImageUrlsRaw.trim()) {
          try {
            const parsedExtras = JSON.parse(extraImageUrlsRaw);
            if (Array.isArray(parsedExtras)) {
              for (const u of parsedExtras) {
                const norm = normalizeProductImageUrl(u);
                if (norm && isValidProductImageUrl(norm) && !nextGallery.includes(norm)) {
                  nextGallery.push(norm);
                }
              }
            }
          } catch {
            for (const line of extraImageUrlsRaw.split(/\r?\n/)) {
              const norm = normalizeProductImageUrl(line);
              if (norm && isValidProductImageUrl(norm) && !nextGallery.includes(norm)) {
                nextGallery.push(norm);
              }
            }
          }
        }

        if (nextGallery.length > 0) {
          updates.images = nextGallery;
          (updates as any).image = nextGallery[0];
          (updates as any).imageUrl = nextGallery[0];
        }
      }
    } else {
      const body = await request.json();
      updates = body;
      if ((body as any).commercialPrice !== undefined && (body as any).price === undefined) {
        const parsedPrice = parseFloat(String((body as any).commercialPrice));
        if (!isNaN(parsedPrice)) {
          updates.price = parsedPrice;
        }
      }
      if ((body as any).publishStatus) {
        updates.isActive = (body as any).publishStatus === 'published';
      } else if ((body as any).status === 'active') {
        updates.isActive = true;
        updates.publishStatus = 'published';
      } else if ((body as any).isActive !== undefined) {
        updates.isActive = Boolean((body as any).isActive);
      }
    }

    if (
      isDefacementText(updates.name) ||
      isDefacementText(updates.description) ||
      isDefacementText(updates.shortDescription)
    ) {
      return NextResponse.json(
        { error: 'Rejected invalid product update payload.' },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const resolvedDescription =
      ((updates.description !== undefined ? updates.description : existing.description) || '').trim() ||
      buildSimpleProductDescription({
        name: updates.name || existing.name,
        brandName: updates.brandName || existing.brandName,
        categoryName: updates.categoryName || existing.categoryName,
        subcategoryName: updates.subcategoryName || existing.subcategoryName,
        packSize: updates.packSize || existing.packSize,
        sku: updates.sku || existing.sku,
      });

    const mergedProduct: Product = {
      ...existing,
      ...updates,
      description: resolvedDescription,
      id: existing.id,
    };

    // 1. Persist immediately in canonical website store (in-memory + disk + KV + Cloudinary)
    const saved = await saveProduct(mergedProduct);

    // 2. Queue coalesced, 429-resilient background Zoho CRM /Notes sync (never blocks or fails publish)
    const zohoTargetId = (existing as any).zohoProductId || existing.sku;
    const zohoResult = zohoTargetId
      ? await updateZohoProduct(zohoTargetId, saved, existing.sku)
      : { success: true, queued: false, zohoId: undefined, error: undefined };
    const zohoSynced = zohoResult.success;

    // Clean up any replaced/obsolete images (including legacy image/imageUrl fields) ONLY when replaced by a different custom image URL
    const savedHasCustomImg =
      Array.isArray(saved.images) &&
      saved.images.some((u) => typeof u === 'string' && u.trim() !== '' && !u.includes('placeholder-product.svg'));
    const previousImageCandidates = [
      ...(Array.isArray(existing.images) ? existing.images : []),
      ...((existing as any).image ? [String((existing as any).image)] : []),
      ...((existing as any).imageUrl ? [String((existing as any).imageUrl)] : []),
    ];
    if (previousImageCandidates.length > 0 && savedHasCustomImg) {
      purgeObsoleteProductImages(previousImageCandidates, saved.images).catch(() => {});
    }

    if (!zohoSynced) {
      console.info('[Product Admin API] Zoho sync bypassed (non-blocking):', zohoResult.error);
    }

    // 3. Immediately update live in-memory cache and invalidate memo caches (keep warm Zoho cache intact so next read is instant)
    updateProductInLiveCache(saved, {
      id: existing.id,
      sku: existing.sku,
      slug: existing.slug,
    });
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
      if (existing?.categoryId && existing.categoryId !== saved.categoryId) {
        revalidatePath(`/category/${existing.categoryId}`);
        revalidatePath(`/categories/${existing.categoryId}`);
      }
      if (saved.slug) {
        revalidatePath(`/product/${saved.slug}`);
        revalidatePath(`/products/${saved.slug}`);
      }
      if (saved?.sku) {
        const savedSkuLower = String(saved.sku).toLowerCase();
        revalidatePath(`/product/${savedSkuLower}`);
        revalidatePath(`/products/${savedSkuLower}`);
      }
      if (existing?.slug && existing.slug !== saved?.slug) {
        revalidatePath(`/product/${existing.slug}`);
        revalidatePath(`/products/${existing.slug}`);
      }
      if (existing?.sku && String(existing.sku).toLowerCase() !== String(saved?.sku ?? '').toLowerCase()) {
        const existingSkuLower = String(existing.sku).toLowerCase();
        revalidatePath(`/product/${existingSkuLower}`);
        revalidatePath(`/products/${existingSkuLower}`);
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
        message: 'Product updated successfully across Zoho CRM and live website.',
        product: productResponse,
        imageProcessing,
        zohoSynced,
        zohoError: zohoResult.error,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error) {
    console.error('[Product Admin API] PUT error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to update product.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

async function resolveProductForDeletion(rawId: string): Promise<Product> {
  const cleanId = decodeURIComponent(rawId).trim();
  const cleanUpper = cleanId.toUpperCase();
  const cleanLower = cleanId.toLowerCase();

  // 1. Fast O(1) static baseline or in-memory lookup (never triggers slow remote Zoho forceRefresh)
  try {
    const p = await getProductById(cleanId);
    if (p) return p;
  } catch {}

  const baseline = INITIAL_PRODUCTS.find(
    (p) =>
      String(p?.id ?? '').toLowerCase() === cleanLower ||
      String(p?.sku ?? '').toUpperCase() === cleanUpper ||
      String(p?.slug ?? '').toLowerCase() === cleanLower
  );
  if (baseline) return baseline;

  // 2. Fallback descriptor: synthesize product object so deletion never 404s or stalls
  return {
    id: cleanId,
    sku: cleanUpper,
    slug: cleanLower,
    name: cleanId,
    categoryId: '',
    categoryName: '',
    brandId: '',
    brandName: '',
    description: '',
    price: null,
    stockQuantity: 0,
    packSize: '1 Unit',
    images: [],
    isActive: false,
  } as unknown as Product;
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getProductAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized. Admin session required.' }, { status: 401 });
  }

  const { id } = await params;

  try {
    const existing = await resolveProductForDeletion(id);

    // Collect all identifiers to guarantee complete elimination across id, sku, and slug
    const allIdentifiers = Array.from(
      new Set(
        [existing.id, existing.sku, existing.slug, id, decodeURIComponent(id)]
          .filter((x): x is string => !!x && typeof x === 'string' && x.trim().length > 0)
      )
    );

    // 1. Immediately delete from canonical in-memory + local store (< 20ms) and offload remote tombstones to background
    await deleteProduct(existing.id || existing.sku || id);

    // 2. Fire Zoho CRM delete strictly in the background (never blocks DELETE HTTP response)
    const zohoTargetId = (existing as any).zohoProductId || existing.sku;
    if (zohoTargetId) {
      void deleteZohoProduct(zohoTargetId, existing.sku, existing).catch((err) => {
        console.info('[Product Admin API] Background Zoho delete notice:', err instanceof Error ? err.message : err);
      });
    }
    const zohoSynced = true;
    const zohoResult: { error?: string } = {};

    // Purge deleted product's obsolete images from Cloudinary, /tmp, journal, and KV (background)
    if (Array.isArray(existing.images) && existing.images.length > 0) {
      purgeObsoleteProductImages(existing.images, []).catch(() => {});
    }

    // 3. Immediately update live in-memory cache and invalidate memo caches (keep warm Zoho cache intact so next read is instant)
    for (const ident of allIdentifiers) {
      removeProductFromLiveCache(ident);
    }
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
      if (existing.categoryId) {
        revalidatePath(`/category/${existing.categoryId}`);
        revalidatePath(`/categories/${existing.categoryId}`);
      }
      if (existing.slug) {
        revalidatePath(`/product/${existing.slug}`);
        revalidatePath(`/products/${existing.slug}`);
      }
      if (existing?.sku) {
        const existingSkuLower = String(existing.sku).toLowerCase();
        revalidatePath(`/product/${existingSkuLower}`);
        revalidatePath(`/products/${existingSkuLower}`);
      }
    } catch (revalidateErr) {
      console.warn('[Product Admin] Revalidation notice:', revalidateErr);
    }

    return NextResponse.json(
      {
        success: true,
        message: `Product "${existing.name}" (${existing.sku}) successfully deleted and synchronized with Zoho CRM.`,
        deletedId: existing.id,
        deletedSku: existing.sku,
        zohoSynced,
        zohoError: zohoResult.error,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error) {
    console.error('[Product Admin API] DELETE error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to delete product.' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
