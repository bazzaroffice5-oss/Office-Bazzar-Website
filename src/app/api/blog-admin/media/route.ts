import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/blog-admin/auth';
import { listMediaItems, saveUploadedMedia } from '@/lib/blog-admin/storage';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

export async function GET() {
  const session = await getAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_CACHE_HEADERS });
  }

  try {
    const items = await listMediaItems();
    return NextResponse.json({ media: items }, { headers: NO_CACHE_HEADERS });
  } catch (error) {
    console.error('[Media API Error]:', error);
    return NextResponse.json({ error: 'Failed to list media items' }, { status: 500, headers: NO_CACHE_HEADERS });
  }
}

export async function POST(request: NextRequest) {
  const session = await getAdminSession();
  if (!session.authenticated) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_CACHE_HEADERS });
  }

  try {
    const formData = await request.formData();
    const file = (formData.get('file') || formData.get('image') || formData.get('imageFile')) as File | null;

    if (!file || typeof file.arrayBuffer !== 'function') {
      return NextResponse.json({ success: false, error: 'No image file provided.' }, { status: 400, headers: NO_CACHE_HEADERS });
    }

    // 4.2MB raw upload ceiling (safely under Vercel's 4.5MB body limit; client pre-compresses to <350KB WebP)
    const MAX_MEDIA_SIZE = Math.round(4.2 * 1024 * 1024);
    if (file.size > MAX_MEDIA_SIZE) {
      return NextResponse.json(
        {
          success: false,
          error: `File "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2MB upload limit. Please use a smaller image.`,
        },
        { status: 400, headers: NO_CACHE_HEADERS }
      );
    }

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const result = await saveUploadedMedia(file.name || `blog-image-${Date.now()}.webp`, buffer);
    if (!result.success || !result.url) {
      const status = result.message?.toLowerCase().includes('limit') ? 400 : 502;
      return NextResponse.json(
        { success: false, error: result.message || 'Image upload to Cloudinary failed.' },
        { status, headers: NO_CACHE_HEADERS }
      );
    }

    return NextResponse.json(result, { headers: NO_CACHE_HEADERS });
  } catch (error) {
    console.error('[Media Upload Error]:', error);
    return NextResponse.json(
      { success: false, error: error instanceof Error ? error.message : 'Upload failed' },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

