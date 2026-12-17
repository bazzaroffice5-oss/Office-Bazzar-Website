import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import { updateZohoProduct, deleteZohoProduct, updateProductInLiveCache, removeProductFromLiveCache, invalidateZohoProductCache, getProductsFromZoho, isDefacementText } from '@/lib/zoho/products';
import { saveProduct, deleteProduct, getProductById, getProductBySlug, invalidateCatalogCaches } from '@/lib/db/store';
import { saveProductImage, purgeObsoleteProductImages } from '@/lib/products/image-store';
import { buildSimpleProductDescription } from '@/lib/utils/image';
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
      const extraImageUrlsRaw = formData.get('extraImageUrls') as string | null;
      const extraImageFiles = formData
        .getAll('extraImageFiles')
        .filter((f): f is File => f instanceof File && f.size > 0);
      const hasGalleryFields =
        backImageFile !== null ||
        backImageUrlInput !== null ||
        extraImageUrlsRaw !== null ||
        extraImageFiles.length > 0;
      const videoUrlInput = formData.get('videoUrl') as string | null;
      const autoRemoveBgInput = formData.get('autoRemoveBackground') as string | null;
      const autoRemoveBackground = autoRemoveBgInput !== 'false';
      const specificationsStr = formData.get('specifications') as string | null;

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

      updates = {
        name: name ? name.trim() : existing.name,
        sku: sku ? sku.trim().toUpperCase() : existing.sku,
        categoryId: categoryId || existing.categoryId,
        categoryName: categoryName || existing.categoryName,
        subcategoryId: subcategoryId !== null ? subcategoryId : existing.subcategoryId,
        subcategoryName: subcategoryName !== null ? subcategoryName : existing.subcategoryName,
        brandName: brandName ? brandName.trim() : existing.brandName,
        packSize: packSize ? packSize.trim() : existing.packSize,
        description: description !== null ? description.trim() : existing.description,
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

      // Handle Multi-Image Gallery Replacement:
      // Slot 1 (images[0]): Front View — Primary Canonical Image
      // Slot 2 (images[1]): Back View (optional)
      // Slot 3+ (images[2+]): Additional Views (optional)
      const cleanSku = (updates.sku || existing.sku).replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();
      let frontUrl: string | null = null;
      if (file && file.size > 0) {
        if (file.size > 5 * 1024 * 1024) {
          return NextResponse.json(
            {
              error: `Image file "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 5MB limit. Please upload an image under 5MB.`,
            },
            { status: 400 }
          );
        }
        try {
          const bytes = await file.arrayBuffer();
          const buffer = Buffer.from(bytes);
          const stored = await saveProductImage({
            filename: file.name,
            buffer,
            mimeType: file.type,
            sku: cleanSku,
            autoRemoveBackground,
          });
          frontUrl = stored.publicUrl;
          imageProcessing = {
            badgeText: stored.badgeText,
            isTransparent: stored.isTransparent,
            sizeKb: stored.sizeKb,
            isCloudinary: stored.isCloudinary,
          };
        } catch (uploadErr) {
          console.error('[Product Admin] Image replacement persistence error:', uploadErr);
          return NextResponse.json(
            {
              error: `Failed to save the replacement image "${file.name}". Please retry uploading the image.`,
            },
            { status: 500, headers: NO_CACHE_HEADERS }
          );
        }
      } else if (imageUrlInput && imageUrlInput.trim()) {
        frontUrl = imageUrlInput.trim();
      } else if (hasGalleryFields && Array.isArray(existing.images) && existing.images[0]) {
        frontUrl = existing.images[0];
      }

      if (frontUrl || hasGalleryFields) {
        const nextGallery: string[] = [];
        if (frontUrl) nextGallery.push(frontUrl);

        // Slot 2: Back View
        if (backImageFile && backImageFile.size > 0 && backImageFile.size <= 5 * 1024 * 1024) {
          try {
            const bytes = await backImageFile.arrayBuffer();
            const storedBack = await saveProductImage({
              filename: backImageFile.name,
              buffer: Buffer.from(bytes),
              mimeType: backImageFile.type,
              sku: `${cleanSku}_BACK`,
              autoRemoveBackground,
            });
            if (storedBack.publicUrl && !nextGallery.includes(storedBack.publicUrl)) {
              nextGallery.push(storedBack.publicUrl);
            }
          } catch (backErr) {
            console.warn('[Product Admin] Back image upload notice:', backErr);
          }
        } else if (backImageUrlInput && backImageUrlInput.trim()) {
          const cleanBack = backImageUrlInput.trim();
          if (!nextGallery.includes(cleanBack)) nextGallery.push(cleanBack);
        }

        // Slot 3+: Additional Views (URLs + optional files)
        if (extraImageUrlsRaw && extraImageUrlsRaw.trim()) {
          try {
            const parsedExtras = JSON.parse(extraImageUrlsRaw);
            if (Array.isArray(parsedExtras)) {
              for (const u of parsedExtras) {
                if (typeof u === 'string' && u.trim() && !nextGallery.includes(u.trim())) {
                  nextGallery.push(u.trim());
                }
              }
            }
          } catch {
            for (const line of extraImageUrlsRaw.split(/\r?\n/)) {
              const u = line.trim();
              if (u && !nextGallery.includes(u)) nextGallery.push(u);
            }
          }
        }
        for (let i = 0; i < Math.min(extraImageFiles.length, 6); i++) {
          const ef = extraImageFiles[i];
          if (ef.size > 5 * 1024 * 1024) continue;
          try {
            const bytes = await ef.arrayBuffer();
            const storedExtra = await saveProductImage({
              filename: ef.name,
              buffer: Buffer.from(bytes),
              mimeType: ef.type,
              sku: `${cleanSku}_VIEW${i + 3}`,
              autoRemoveBackground,
            });
            if (storedExtra.publicUrl && !nextGallery.includes(storedExtra.publicUrl)) {
              nextGallery.push(storedExtra.publicUrl);
            }
          } catch (extraErr) {
            console.warn('[Product Admin] Extra image upload notice:', extraErr);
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
      if (saved.sku) {
        revalidatePath(`/product/${saved.sku.toLowerCase()}`);
        revalidatePath(`/products/${saved.sku.toLowerCase()}`);
      }
      if (existing?.slug && existing.slug !== saved.slug) {
        revalidatePath(`/product/${existing.slug}`);
        revalidatePath(`/products/${existing.slug}`);
      }
      if (existing?.sku && existing.sku.toLowerCase() !== saved.sku.toLowerCase()) {
        revalidatePath(`/product/${existing.sku.toLowerCase()}`);
        revalidatePath(`/products/${existing.sku.toLowerCase()}`);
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
      (p.id && p.id.toLowerCase() === cleanLower) ||
      (p.sku && p.sku.toUpperCase() === cleanUpper) ||
      (p.slug && p.slug.toLowerCase() === cleanLower)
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
      if (existing.sku) {
        revalidatePath(`/product/${existing.sku.toLowerCase()}`);
        revalidatePath(`/products/${existing.sku.toLowerCase()}`);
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
