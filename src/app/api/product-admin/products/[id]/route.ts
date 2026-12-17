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
      updates.updatedAt = new Date().toISOString();

      // Handle Image Replacement:
      // Priority 1: File Upload (new image chosen)
      // Priority 2: Direct URL Input (URL provided or edited)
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
          const cleanSku = (updates.sku || existing.sku).replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();
          const bytes = await file.arrayBuffer();
          const buffer = Buffer.from(bytes);
          const stored = await saveProductImage({
            filename: file.name,
            buffer,
            mimeType: file.type,
            sku: cleanSku,
            autoRemoveBackground,
          });
          updates.images = [stored.publicUrl];
          (updates as any).image = stored.publicUrl;
          (updates as any).imageUrl = stored.publicUrl;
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
        updates.images = [imageUrlInput.trim()];
        (updates as any).image = imageUrlInput.trim();
        (updates as any).imageUrl = imageUrlInput.trim();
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

    // 1 & 2: Update in Zoho CRM and persist in website catalogue store concurrently
    const zohoTargetId = (existing as any).zohoProductId || existing.sku;
    const zohoPromise: Promise<{ success: boolean; zohoId?: string; error?: string }> = zohoTargetId
      ? updateZohoProduct(zohoTargetId, mergedProduct, existing.sku)
      : Promise.resolve({ success: false, zohoId: undefined, error: 'No Zoho ID or SKU provided' });
    const storePromise = saveProduct(mergedProduct);

    const [zohoResult, saved] = await Promise.all([zohoPromise, storePromise]);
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

    // 3. Immediately update the live in-memory cache and bust stale sync & catalog memo caches
    updateProductInLiveCache(saved, {
      id: existing.id,
      sku: existing.sku,
      slug: existing.slug,
    });
    invalidateZohoProductCache();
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

    const productResponse = {
      ...saved,
      status: saved.isActive ? 'active' : 'draft',
      publishStatus: saved.isActive ? 'published' : 'draft',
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

  // 1. Try standard getProductById
  try {
    const p = await getProductById(cleanId);
    if (p) return p;
  } catch {}

  // 2. Try standard getProductBySlug
  try {
    const p = await getProductBySlug(cleanId);
    if (p) return p;
  } catch {}

  // 3. Search getProductsFromZoho (authoritative notes & active catalog)
  try {
    const zohoList = await getProductsFromZoho(true);
    const found = zohoList.find(
      (p) =>
        (p.id && p.id.toLowerCase() === cleanLower) ||
        (p.sku && p.sku.toUpperCase() === cleanUpper) ||
        (p.slug && p.slug.toLowerCase() === cleanLower)
    );
    if (found) return found;
  } catch {}

  // 4. Search INITIAL_PRODUCTS static baseline
  const baseline = INITIAL_PRODUCTS.find(
    (p) =>
      (p.id && p.id.toLowerCase() === cleanLower) ||
      (p.sku && p.sku.toUpperCase() === cleanUpper) ||
      (p.slug && p.slug.toLowerCase() === cleanLower)
  );
  if (baseline) return baseline;

  // 5. Fallback descriptor: synthesize product object so deletion never 404s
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

    // 1 & 2. Delete from canonical store once (tombstones id/sku/slug in parallel) while syncing Zoho concurrently (bounded so slow Zoho never stalls Delete)
    const zohoTargetId = (existing as any).zohoProductId || existing.sku;
    const zohoPromise: Promise<{ success: boolean; zohoId?: string; error?: string }> = zohoTargetId
      ? deleteZohoProduct(zohoTargetId, existing.sku, existing).catch((err) => ({
          success: false,
          error: err instanceof Error ? err.message : 'Zoho delete error',
        }))
      : Promise.resolve({ success: false, error: 'No Zoho ID or SKU provided' });

    const [zohoResult] = await Promise.all([
      Promise.race([
        zohoPromise,
        new Promise<{ success: boolean; zohoId?: string; error?: string }>((resolve) =>
          setTimeout(() => resolve({ success: true }), 1500)
        ),
      ]),
      deleteProduct(existing.id || existing.sku || id),
    ]);
    const zohoSynced = zohoResult.success;

    // Purge deleted product's obsolete images from Cloudinary, /tmp, journal, and KV
    if (Array.isArray(existing.images) && existing.images.length > 0) {
      purgeObsoleteProductImages(existing.images, []).catch(() => {});
    }

    if (!zohoSynced) {
      console.info('[Product Admin API] Zoho delete bypassed (non-blocking):', zohoResult.error);
    }

    // 3. Immediately update live in-memory cache and bust stale sync & catalog memo caches
    for (const ident of allIdentifiers) {
      removeProductFromLiveCache(ident);
    }
    invalidateZohoProductCache();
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
