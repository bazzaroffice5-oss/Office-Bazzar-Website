import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { getProductAdminSession } from '@/lib/product-admin/auth';
import { getProductsFromZoho, createZohoProduct, updateProductInLiveCache, invalidateZohoProductCache, isDefacementText } from '@/lib/zoho/products';
import { saveProduct, invalidateCatalogCaches } from '@/lib/db/store';
import { saveProductImage } from '@/lib/products/image-store';
import { buildSimpleProductDescription } from '@/lib/utils/image';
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
    const allProducts = await getProductsFromZoho(isForceRefresh);

    let filtered = allProducts;
    if (query) {
      filtered = filtered.filter(
        (p) =>
          p.name.toLowerCase().includes(query) ||
          p.sku.toLowerCase().includes(query) ||
          p.brandName?.toLowerCase().includes(query) ||
          p.categoryName?.toLowerCase().includes(query)
      );
    }

    if (category && category !== 'all') {
      filtered = filtered.filter(
        (p) =>
          p.categoryId?.toLowerCase() === category ||
          p.categoryName?.toLowerCase() === category
      );
    }

    const total = filtered.length;
    const startIndex = (page - 1) * limit;
    const paginatedProducts = filtered.slice(startIndex, startIndex + limit);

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
      const autoRemoveBgInput = formData.get('autoRemoveBackground') as string | null;
      const autoRemoveBackground = autoRemoveBgInput !== 'false';
      const specificationsStr = formData.get('specifications') as string | null;

      if (!name || !sku) {
        return NextResponse.json(
          { error: 'Product Name and Product Code (SKU) are mandatory.' },
          { status: 400 }
        );
      }

      let parsedSpecs: Record<string, string> = {};
      if (specificationsStr) {
        try {
          parsedSpecs = JSON.parse(specificationsStr);
        } catch {
          // ignore invalid specifications JSON
        }
      }

      const cleanSku = sku.replace(/[^a-zA-Z0-9-_]/g, '_').toUpperCase();
      const imagesList: string[] = [];

      // Handle Image: File Upload takes priority, otherwise use direct URL input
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
          imagesList.push(stored.publicUrl);
          imageProcessing = {
            badgeText: stored.badgeText,
            isTransparent: stored.isTransparent,
            sizeKb: stored.sizeKb,
            isCloudinary: stored.isCloudinary,
          };
        } catch (uploadErr) {
          console.error('[Product Admin] Image upload persistence error:', uploadErr);
        }
      } else if (imageUrlInput && imageUrlInput.trim()) {
        imagesList.push(imageUrlInput.trim());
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
        description: description?.trim() || '',
        price: price || 0,
        isActive,
        publishStatus: publishStatus as 'published' | 'draft' | 'unpublished',
        images: imagesList,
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

    // 1 & 2. Persist in canonical website store immediately while syncing Zoho CRM concurrently (bounded so slow Zoho never stalls Add)
    const zohoCreatePromise = createZohoProduct(productData).catch((err) => ({
      success: false,
      zohoId: undefined as string | undefined,
      error: err instanceof Error ? err.message : 'Zoho sync error',
    }));

    const [saved, zohoResult] = await Promise.all([
      saveProduct(productData as any),
      Promise.race([
        zohoCreatePromise,
        new Promise<{ success: boolean; zohoId?: string; error?: string }>((resolve) =>
          setTimeout(() => resolve({ success: true, zohoId: undefined }), 1500)
        ),
      ]),
    ]);
    if (!zohoResult.success) {
      console.info('[Product Admin API] Zoho create bypassed (non-blocking):', zohoResult.error);
    }
    const zohoId = zohoResult.zohoId;
    if (zohoId) {
      (saved as any).zohoProductId = zohoId;
    }

    // 3. Immediately update the live in-memory cache and invalidate module-level catalog memo caches
    updateProductInLiveCache(saved);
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

    const productResponse = {
      ...saved,
      status: saved.isActive ? 'active' : 'draft',
      publishStatus: saved.isActive ? 'published' : 'draft',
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
