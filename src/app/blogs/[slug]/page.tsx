import { permanentRedirect } from 'next/navigation';
import { getBlogPostBySlug, normalizeBlogSlugCandidate } from '@/lib/keystatic/reader';

export const dynamic = 'force-dynamic';
export const dynamicParams = true;

export default async function BlogPostRedirect({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const post = await getBlogPostBySlug(slug);
  const targetSlug = post?.slug || normalizeBlogSlugCandidate(slug) || slug;
  permanentRedirect(`/blog/${encodeURIComponent(targetSlug)}`);
}
