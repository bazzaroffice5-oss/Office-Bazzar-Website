import { devLog, devWarn } from '@/lib/logger';
import { createReader } from '@keystatic/core/reader';
import keystaticConfig from '../../../keystatic.config';
import { BLOG_POSTS } from '@/lib/data/blog';
import {
  getDurableDeletedSlugs,
  getDurableTrashedSlugs,
  getDurablePosts,
  getBlogCacheVersion,
} from '@/lib/blog-admin/storage';
import { getDurableBlogState } from '@/lib/durable-store';

// Initialize server-side Keystatic reader reading directly from repo content
const reader = createReader(process.cwd(), keystaticConfig);

// Module-level TTL memoization for compiled published blog posts (invalidates immediately on Blog Admin publish/update/delete)
const BLOG_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let publishedPostsCache: { posts: KeystaticBlogPost[]; fetchedAt: number; version: number } | null = null;
let inflightPublishedPostsPromise: Promise<KeystaticBlogPost[]> | null = null;

export interface KeystaticBlogPost {
  id: string;
  slug: string;
  title: string;
  status: 'published' | 'draft' | 'scheduled' | 'trash';
  excerpt: string;
  category: string;
  categories: string[];
  tags: string[];
  readTime: string;
  publishedDate: string;
  publishedIsoDate: string;
  modifiedIsoDate: string;
  author: string;
  imageUrl: string;
  imageAlt: string;
  content: any; // Keystatic Document AST
  htmlContent?: string; // Sanitized semantic HTML for rich admin-authored posts
  schemaJsonLd?: Record<string, unknown>; // Auto-generated content-matched JSON-LD @graph
  seo: {
    title: string;
    description: string;
    canonical: string;
    ogTitle: string;
    ogDescription: string;
    ogImage: string;
    focusKeyword?: string;
    secondaryKeywords?: string;
  };
}

const PRIMARY_CANONICAL_HOST = 'https://www.officebazzar.com';

/**
 * Normalize a blog slug candidate by decoding URI components, stripping leading
 * /blog/ or category path prefixes, and collapsing separators to lowercase hyphens.
 */
export function normalizeBlogSlugCandidate(rawSlug: string): string {
  if (!rawSlug) return '';
  let decoded = rawSlug;
  try {
    decoded = decodeURIComponent(rawSlug);
  } catch {}
  const trimmed = decoded.trim().replace(/^\/+|\/+$/g, '');
  if (!trimmed) return '';
  // If a path or category prefix was passed (e.g. "office-stationery/my-post" or "blog/my-post"), extract the final slug segment
  const segments = trimmed.split('/').filter(Boolean);
  const lastSegment = segments.length > 0 ? segments[segments.length - 1] : trimmed;
  return lastSegment
    .toLowerCase()
    .replace(/\.html?$/i, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveSafeBlogImageUrl(...candidates: Array<unknown>): string {
  const fallback = '/images/categories/office-supplies-stationery.jpg';
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    if (/^(?:blob:|data:)/i.test(trimmed)) continue;
    if (/^https?:\/\//i.test(trimmed)) {
      return trimmed.replace(/^http:\/\//i, 'https://');
    }
    if (trimmed.startsWith('/')) {
      return trimmed;
    }
  }
  return fallback;
}

function formatDisplayDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });
    }
  } catch {}
  return dateStr;
}

function estimateReadingTimeFromNodes(nodes: any): string {
  if (typeof nodes === 'string') {
    const words = nodes.trim().split(/\s+/).filter(Boolean).length;
    return `${Math.max(1, Math.ceil(words / 200))} min read`;
  }
  if (!Array.isArray(nodes)) return '4 min read';
  let text = '';
  function extractText(node: any) {
    if (node?.text) text += ' ' + node.text;
    if (Array.isArray(node?.children)) {
      node.children.forEach(extractText);
    }
  }
  nodes.forEach(extractText);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const mins = Math.max(1, Math.ceil(words / 200));
  return `${mins} min read`;
}

function escapeHtmlAttr(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function sanitizeBlogHtml(html: string): string {
  let clean = html
    .replace(/<(script|style|iframe|object|embed|meta|link)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|meta|link)[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/href\s*=\s*(['"])\s*(?:javascript|data|vbscript):[^'"]*\1/gi, 'href="#"')
    .replace(/src\s*=\s*(['"])\s*(?:javascript|vbscript):[^'"]*\1/gi, '');

  // Convert any inline Markdown links [label](url) inside HTML text segments
  clean = clean.replace(
    /(^|>)([^<]+)(?=<|$)/g,
    (_seg, open, textContent) =>
      open +
      textContent.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m: string, label: string, url: string) => {
        const cleanUrl = url.trim();
        if (/^(?:javascript|data|vbscript):/i.test(cleanUrl)) return label;
        const normalized =
          !cleanUrl.startsWith('/') &&
          !cleanUrl.startsWith('#') &&
          !/^(?:https?:|mailto:|tel:)/i.test(cleanUrl)
            ? `https://${cleanUrl}`
            : cleanUrl;
        const isExternal =
          /^https?:\/\//i.test(normalized) && !normalized.toLowerCase().includes('officebazzar.com');
        const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<a href="${escapeHtmlAttr(normalized)}"${attrs}>${label}</a>`;
      })
  );

  // Preserve href and ensure external links have target="_blank" rel="noopener noreferrer"
  clean = clean.replace(/<a\s+([^>]*href\s*=\s*['"]([^'"]+)['"][^>]*)>/gi, (_m, _attrs, href) => {
    const trimmed = href.trim();
    if (!trimmed || /^(?:javascript|data|vbscript):/i.test(trimmed)) {
      return '<a href="#">';
    }
    const normalized =
      !trimmed.startsWith('/') &&
      !trimmed.startsWith('#') &&
      !/^(?:https?:|mailto:|tel:)/i.test(trimmed)
        ? `https://${trimmed}`
        : trimmed;
    const isExternal =
      /^https?:\/\//i.test(normalized) && !normalized.toLowerCase().includes('officebazzar.com');
    return isExternal
      ? `<a href="${escapeHtmlAttr(normalized)}" target="_blank" rel="noopener noreferrer">`
      : `<a href="${escapeHtmlAttr(normalized)}">`;
  });

  return clean;
}

function formatInlineMarkdownToHtml(text: string): string {
  let out = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  // Images: ![alt](url)
  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => {
    if (/^javascript:/i.test(url)) return '';
    return `<img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(alt)}" loading="lazy" />`;
  });
  // Markdown links: [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
    if (/^javascript:/i.test(url)) return label;
    const isExternal = /^https?:\/\//i.test(url) && !url.toLowerCase().includes('officebazzar.com');
    const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeHtmlAttr(url)}"${attrs}>${label}</a>`;
  });
  // Bare URLs (not already inside an href/src attribute)
  out = out.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (_m, lead, url) => {
    const cleanUrl = url.replace(/[.,;!?]+$/, '');
    const trailing = url.slice(cleanUrl.length);
    const isExternal = !cleanUrl.toLowerCase().includes('officebazzar.com');
    const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `${lead}<a href="${escapeHtmlAttr(cleanUrl)}"${attrs}>${cleanUrl}</a>${trailing}`;
  });
  // Bold & Italic
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

/**
 * Convert admin-authored HTML or Markdown content into clean, sanitized semantic HTML
 * for live blog rendering on /blog/[slug].
 */
function convertBlogContentToSafeHtml(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;

  // If already semantic HTML, sanitize and ensure external links have safe attributes
  if (/<\/?(h[1-6]|p|ul|ol|li|strong|em|b|i|a|blockquote|img|table|div|br)\b/i.test(trimmed)) {
    return sanitizeBlogHtml(trimmed);
  }

  // Convert Markdown / plain structured text line-by-line
  const lines = trimmed.replace(/\r\n/g, '\n').split('\n');
  const htmlParts: string[] = [];
  let inUl = false;
  let inOl = false;

  const closeLists = () => {
    if (inUl) {
      htmlParts.push('</ul>');
      inUl = false;
    }
    if (inOl) {
      htmlParts.push('</ol>');
      inOl = false;
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      closeLists();
      continue;
    }

    const h3Match = line.match(/^###\s+(.+)$/);
    if (h3Match) {
      closeLists();
      htmlParts.push(`<h3>${formatInlineMarkdownToHtml(h3Match[1])}</h3>`);
      continue;
    }

    const h2Match = line.match(/^##\s+(.+)$/);
    if (h2Match) {
      closeLists();
      htmlParts.push(`<h2>${formatInlineMarkdownToHtml(h2Match[1])}</h2>`);
      continue;
    }

    const h1Match = line.match(/^#\s+(.+)$/);
    if (h1Match) {
      closeLists();
      htmlParts.push(`<h2>${formatInlineMarkdownToHtml(h1Match[1])}</h2>`);
      continue;
    }

    const ulMatch = line.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (inOl) {
        htmlParts.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push('<ul>');
        inUl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdownToHtml(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = line.match(/^\d+[.)]\s+(.+)$/);
    if (olMatch) {
      if (inUl) {
        htmlParts.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push('<ol>');
        inOl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdownToHtml(olMatch[1])}</li>`);
      continue;
    }

    const quoteMatch = line.match(/^>\s+(.+)$/);
    if (quoteMatch) {
      closeLists();
      htmlParts.push(`<blockquote><p>${formatInlineMarkdownToHtml(quoteMatch[1])}</p></blockquote>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p>${formatInlineMarkdownToHtml(line)}</p>`);
  }

  closeLists();
  return sanitizeBlogHtml(htmlParts.join('\n'));
}

function normalizeContentToAst(content: any): any[] {
  if (Array.isArray(content)) return content;
  if (typeof content === 'string') {
    return content
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((para) => ({
        type: 'paragraph',
        children: [{ text: para }],
      }));
  }
  return [];
}

/**
 * Fetch all published blog posts with pagination, category filter, and search.
 * Strictly excludes draft, trashed, scheduled, and deleted articles so they are never public or indexed.
 */
export async function getBlogPosts(options: {
  page?: number;
  perPage?: number;
  categorySlug?: string;
  search?: string;
  includeDrafts?: boolean;
} = {}): Promise<{
  posts: KeystaticBlogPost[];
  totalPages: number;
  totalPosts: number;
}> {
  const { page = 1, perPage = 12, categorySlug, search, includeDrafts = false } = options;

  // Fast path: reuse module-level memoized published posts array (auto-busted immediately when blogCacheVersion increments)
  const currentCacheVersion = getBlogCacheVersion();
  if (!includeDrafts) {
    const now = Date.now();
    let basePosts: KeystaticBlogPost[] | null = null;
    if (
      publishedPostsCache &&
      publishedPostsCache.version === currentCacheVersion &&
      now - publishedPostsCache.fetchedAt < BLOG_CACHE_TTL_MS
    ) {
      basePosts = publishedPostsCache.posts;
    } else if (inflightPublishedPostsPromise && publishedPostsCache?.version === currentCacheVersion) {
      basePosts = await inflightPublishedPostsPromise;
    }

    if (basePosts) {
      let filtered = basePosts;
      if (categorySlug) {
        const targetSlug = categorySlug.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        filtered = filtered.filter(
          (p) =>
            p.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') === targetSlug ||
            p.categories.some((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, '-') === targetSlug)
        );
      }
      if (search && search.trim().length > 0) {
        const q = search.toLowerCase().trim();
        filtered = filtered.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.excerpt.toLowerCase().includes(q) ||
            p.category.toLowerCase().includes(q)
        );
      }
      const startIdx = (page - 1) * perPage;
      return {
        posts: filtered.slice(startIdx, startIdx + perPage),
        totalPages: Math.max(1, Math.ceil(filtered.length / perPage)),
        totalPosts: filtered.length,
      };
    }
  }

  let resolveInflight: ((posts: KeystaticBlogPost[]) => void) | undefined;
  const finishInflight = (result: KeystaticBlogPost[]) => {
    if (resolveInflight) {
      const fn = resolveInflight;
      resolveInflight = undefined;
      fn(result);
    }
    inflightPublishedPostsPromise = null;
  };
  if (!includeDrafts && !inflightPublishedPostsPromise) {
    inflightPublishedPostsPromise = new Promise<KeystaticBlogPost[]>((resolve) => {
      resolveInflight = resolve;
    });
  }

  try {
  const [deletedSlugs, trashedSlugs, durablePosts, blogState] = await Promise.all([
    getDurableDeletedSlugs().catch(() => new Set<string>()),
    getDurableTrashedSlugs().catch(() => new Set<string>()),
    getDurablePosts().catch(() => new Map<string, any>()),
    getDurableBlogState().catch(() => ({
      version: 0,
      updatedAt: '',
      posts: {} as Record<string, any>,
      deletedSlugs: [] as string[],
      trashedSlugs: [] as string[],
      unpublishedSlugs: [] as string[],
    })),
  ]);

  const allDeleted = new Set([
    ...deletedSlugs,
    ...blogState.deletedSlugs.map((s) => s.toLowerCase()),
  ]);
  const allTrashed = new Set([
    ...trashedSlugs,
    ...blogState.trashedSlugs.map((s) => s.toLowerCase()),
  ]);
  const allUnpub = new Set(blogState.unpublishedSlugs.map((s) => s.toLowerCase()));

  let rawPosts: Array<{ slug: string; entry: any }> = [];

  try {
    rawPosts = await reader.collections.posts.all();
  } catch (error) {
    devWarn('[Keystatic Reader] Error reading from disk:', error);
  }

  // Filter out any permanently deleted posts
  rawPosts = rawPosts.filter((p) => !allDeleted.has(p.slug.toLowerCase()));

  const postMap = new Map<string, KeystaticBlogPost>();

  // 1. Process Keystatic repository posts
  for (const { slug, entry } of rawPosts) {
    const cleanSlug = slug.toLowerCase().trim();
    const durable = durablePosts.get(cleanSlug) || (blogState.posts ? blogState.posts[cleanSlug] : undefined);
    const isTrashed = allTrashed.has(cleanSlug);
    const isUnpub = allUnpub.has(cleanSlug);
    const effectiveStatus = (isTrashed
      ? 'trash'
      : isUnpub
      ? 'draft'
      : durable
      ? durable.status
      : entry.status || 'published') as
      | 'published'
      | 'draft'
      | 'scheduled'
      | 'trash';
    const effectivePublishedDate = durable ? durable.publishedDate : entry.publishedDate;

    // Filter drafts, future scheduled posts, and trash items unless explicitly requested
    if (!includeDrafts) {
      if (effectiveStatus === 'scheduled' && effectivePublishedDate) {
        const pubTime = new Date(effectivePublishedDate).getTime();
        if (!isNaN(pubTime) && pubTime > Date.now()) continue;
      } else if (effectiveStatus !== 'published') {
        continue;
      }
    }

    const rawContent = durable ? durable.content : await entry.content();
    const content = normalizeContentToAst(rawContent);
    const htmlContent = typeof rawContent === 'string' ? convertBlogContentToSafeHtml(rawContent) : undefined;
    const isoDate = effectivePublishedDate
      ? new Date(effectivePublishedDate).toISOString()
      : new Date().toISOString();

    const title = durable?.title || entry.title || 'Untitled Post';
    const excerpt = durable?.excerpt || entry.excerpt || '';
    const canonical = durable?.canonicalUrl || entry.canonicalUrl || `${PRIMARY_CANONICAL_HOST}/blog/${slug}`;
    const imageUrl = resolveSafeBlogImageUrl(durable?.featuredImage, durable?.coverImage, durable?.imageUrl, entry.featuredImage);
    const category = durable?.category || entry.category || 'Housekeeping & Hygiene';
    const tags = durable?.tags || (Array.isArray(entry.tags) ? entry.tags.filter(Boolean) : []);

    postMap.set(slug, {
      id: `keystatic-${slug}`,
      slug,
      title,
      status: effectiveStatus,
      excerpt,
      category,
      categories: [category],
      tags,
      readTime: estimateReadingTimeFromNodes(rawContent),
      publishedDate: formatDisplayDate(effectivePublishedDate),
      publishedIsoDate: isoDate,
      modifiedIsoDate: isoDate,
      author: durable?.author || entry.author || 'Office Bazzar Team',
      imageUrl,
      imageAlt: durable?.imageAlt || entry.imageAlt || title,
      content,
      htmlContent,
      seo: {
        title: durable?.seoTitle || entry.seoTitle || `${title} | OfficeBazzar`,
        description: durable?.seoDescription || entry.seoDescription || excerpt,
        canonical,
        ogTitle: durable?.ogTitle || entry.seoTitle || title,
        ogDescription: durable?.ogDescription || entry.seoDescription || excerpt,
        ogImage: durable?.ogImage || imageUrl,
        focusKeyword: durable?.focusKeyword || entry.focusKeyword,
      },
    });
  }

  // 2. Include any newly created or updated posts in durable storage + Cloudinary blogState.posts
  const mergedDurableMap = new Map<string, any>();
  for (const [rawKey, post] of durablePosts.entries()) {
    const k = normalizeBlogSlugCandidate(post?.slug || rawKey);
    if (k) mergedDurableMap.set(k, post);
  }
  if (blogState?.posts && typeof blogState.posts === 'object') {
    for (const [rawKey, post] of Object.entries(blogState.posts)) {
      if (!post || typeof post !== 'object') continue;
      const k = normalizeBlogSlugCandidate((post as any).slug || rawKey);
      if (k) mergedDurableMap.set(k, post);
    }
  }

  for (const [cleanSlug, durable] of mergedDurableMap.entries()) {
    if (allDeleted.has(cleanSlug)) continue;
    if (postMap.has(cleanSlug)) continue;

    const isTrashed = allTrashed.has(cleanSlug);
    const isUnpub = allUnpub.has(cleanSlug);
    const effectiveStatus = (isTrashed
      ? 'trash'
      : isUnpub
      ? 'draft'
      : durable.status || 'published') as
      | 'published'
      | 'draft'
      | 'scheduled'
      | 'trash';

    if (!includeDrafts) {
      if (effectiveStatus === 'scheduled' && durable.publishedDate) {
        const pubTime = new Date(durable.publishedDate).getTime();
        if (!isNaN(pubTime) && pubTime > Date.now()) continue;
      } else if (effectiveStatus !== 'published') {
        continue;
      }
    }

    const canonicalSlug = normalizeBlogSlugCandidate(durable.slug || cleanSlug) || cleanSlug;
    const isoDate = durable.publishedDate ? new Date(durable.publishedDate).toISOString() : new Date().toISOString();
    const canonical = durable.canonicalUrl || `${PRIMARY_CANONICAL_HOST}/blog/${canonicalSlug}`;
    const imageUrl = resolveSafeBlogImageUrl(durable.featuredImage, durable.coverImage, durable.imageUrl);
    const content = normalizeContentToAst(durable.content);
    const htmlContent = convertBlogContentToSafeHtml(durable.content);

    postMap.set(canonicalSlug, {
      id: `durable-${canonicalSlug}`,
      slug: canonicalSlug,
      title: durable.title,
      status: effectiveStatus,
      excerpt: durable.excerpt || '',
      category: durable.category || 'Office Stationery',
      categories: [durable.category || 'Office Stationery'],
      tags: Array.isArray(durable.tags) ? durable.tags : [],
      readTime: estimateReadingTimeFromNodes(durable.content),
      publishedDate: formatDisplayDate(durable.publishedDate),
      publishedIsoDate: isoDate,
      modifiedIsoDate: durable.updatedAt || isoDate,
      author: durable.author || 'Office Bazzar Team',
      imageUrl,
      imageAlt: durable.imageAlt || durable.title,
      content,
      htmlContent,
      schemaJsonLd: durable.schemaJsonLd,
      seo: {
        title: durable.seoTitle || `${durable.title} | OfficeBazzar`,
        description: durable.seoDescription || durable.excerpt || '',
        canonical,
        ogTitle: durable.ogTitle || durable.title,
        ogDescription: durable.ogDescription || durable.excerpt || '',
        ogImage: durable.ogImage || imageUrl,
        focusKeyword: durable.focusKeyword,
        secondaryKeywords: durable.secondaryKeywords,
      },
    });
  }

  // 3. Fallback to static blog data only if rawPosts AND durablePosts were completely empty
  // and no deletions occurred.
  if (postMap.size === 0 && deletedSlugs.size === 0 && durablePosts.size === 0 && rawPosts.length === 0) {
    for (const p of BLOG_POSTS) {
      if (deletedSlugs.has(p.slug) || trashedSlugs.has(p.slug.toLowerCase().trim())) continue;
      const d = new Date(p.publishedDate);
      const iso = !isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString();
      postMap.set(p.slug, {
        id: p.id,
        slug: p.slug,
        title: p.title,
        status: 'published' as const,
        excerpt: p.excerpt,
        category: p.category,
        categories: [p.category],
        tags: p.tags,
        readTime: p.readTime,
        publishedDate: p.publishedDate,
        publishedIsoDate: iso,
        modifiedIsoDate: iso,
        author: p.author,
        imageUrl: p.imageUrl,
        imageAlt: p.title,
        content: p.content.map((para) => ({
          type: 'paragraph',
          children: [{ text: para }],
        })),
        seo: {
          title: `${p.title} | OfficeBazzar`,
          description: p.excerpt,
          canonical: `${PRIMARY_CANONICAL_HOST}/blog/${p.slug}`,
          ogTitle: p.title,
          ogDescription: p.excerpt,
          ogImage: p.imageUrl,
        },
      });
    }
  }

  let posts: KeystaticBlogPost[] = Array.from(postMap.values());

  // Sort newest first BEFORE caching the canonical published list
  posts.sort(
    (a, b) => new Date(b.publishedIsoDate).getTime() - new Date(a.publishedIsoDate).getTime()
  );

  if (!includeDrafts) {
    publishedPostsCache = { posts, fetchedAt: Date.now(), version: currentCacheVersion };
    finishInflight(posts);
  }

  // Filter by category
  if (categorySlug) {
    const targetSlug = categorySlug.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    posts = posts.filter(
      (p) =>
        p.category.toLowerCase().replace(/[^a-z0-9]+/g, '-') === targetSlug ||
        p.categories.some((c) => c.toLowerCase().replace(/[^a-z0-9]+/g, '-') === targetSlug)
    );
  }

  // Filter by search query
  if (search && search.trim().length > 0) {
    const q = search.toLowerCase().trim();
    posts = posts.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.excerpt.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }

  const startIdx = (page - 1) * perPage;
  const paginated = posts.slice(startIdx, startIdx + perPage);

  return {
    posts: paginated,
    totalPages: Math.max(1, Math.ceil(posts.length / perPage)),
    totalPosts: posts.length,
  };
  } catch (err) {
    devWarn('[Keystatic Reader] Non-blocking getBlogPosts fallback:', err instanceof Error ? err.message : err);
    finishInflight(publishedPostsCache?.posts || []);
    const fallback = publishedPostsCache?.posts || [];
    const startIdx = (page - 1) * perPage;
    return {
      posts: fallback.slice(startIdx, startIdx + perPage),
      totalPages: Math.max(1, Math.ceil(fallback.length / perPage)),
      totalPosts: fallback.length,
    };
  }
}

/**
 * Fetch a single blog post by its slug (or normalized / category-prefixed / alias slug).
 * Strictly excludes trashed, draft, or deleted articles for public requests.
 */
export async function getBlogPostBySlug(
  slug: string,
  includeDrafts = false
): Promise<KeystaticBlogPost | null> {
  if (!slug) return null;

  const cleanSlug = normalizeBlogSlugCandidate(slug);
  if (!cleanSlug) return null;

  // Fast path: check warm memoized published posts cache first (respects instant blogCacheVersion invalidation)
  const currentCacheVersion = getBlogCacheVersion();
  if (
    !includeDrafts &&
    publishedPostsCache &&
    publishedPostsCache.version === currentCacheVersion &&
    Date.now() - publishedPostsCache.fetchedAt < BLOG_CACHE_TTL_MS
  ) {
    const warmMatch = publishedPostsCache.posts.find(
      (p) =>
        p.slug === cleanSlug ||
        normalizeBlogSlugCandidate(p.slug) === cleanSlug
    );
    if (warmMatch) return warmMatch;
  }

  // 1. If slug is permanently deleted or trashed, NEVER return it for public view!
  const [deletedSlugs, trashedSlugs, blogState] = await Promise.all([
    getDurableDeletedSlugs(),
    getDurableTrashedSlugs(),
    getDurableBlogState(),
  ]);
  const allDeleted = new Set([
    ...Array.from(deletedSlugs).map((s) => normalizeBlogSlugCandidate(s)),
    ...blogState.deletedSlugs.map((s) => normalizeBlogSlugCandidate(s)),
  ]);
  const allTrashed = new Set([
    ...Array.from(trashedSlugs).map((s) => normalizeBlogSlugCandidate(s)),
    ...blogState.trashedSlugs.map((s) => normalizeBlogSlugCandidate(s)),
  ]);
  const allUnpub = new Set(blogState.unpublishedSlugs.map((s) => normalizeBlogSlugCandidate(s)));

  if (allDeleted.has(cleanSlug)) {
    return null;
  }
  if (!includeDrafts && (allTrashed.has(cleanSlug) || allUnpub.has(cleanSlug))) {
    return null;
  }

  // 2. Check durable storage + Cloudinary blogState.posts (case-insensitive / normalized)
  const durablePosts = await getDurablePosts();
  let durable: any = durablePosts.get(slug) || durablePosts.get(cleanSlug);
  if (!durable) {
    for (const [k, v] of durablePosts.entries()) {
      if (normalizeBlogSlugCandidate(v?.slug || k) === cleanSlug) {
        durable = v;
        break;
      }
    }
  }
  if (!durable && blogState?.posts && typeof blogState.posts === 'object') {
    durable = blogState.posts[cleanSlug] || blogState.posts[slug];
    if (!durable) {
      for (const [k, v] of Object.entries(blogState.posts)) {
        if (v && normalizeBlogSlugCandidate((v as any).slug || k) === cleanSlug) {
          durable = v;
          break;
        }
      }
    }
  }

  if (durable) {
    const resolvedSlug = normalizeBlogSlugCandidate(durable.slug || cleanSlug) || cleanSlug;
    const effectiveStatus = (durable.status || 'published') as 'published' | 'draft' | 'scheduled' | 'trash';
    if (!includeDrafts) {
      if (effectiveStatus === 'scheduled' && durable.publishedDate) {
        const pubTime = new Date(durable.publishedDate).getTime();
        if (!isNaN(pubTime) && pubTime > Date.now()) return null;
      } else if (effectiveStatus !== 'published') {
        return null;
      }
    }

    const isoDate = durable.publishedDate ? new Date(durable.publishedDate).toISOString() : new Date().toISOString();
    const canonical = durable.canonicalUrl || `${PRIMARY_CANONICAL_HOST}/blog/${resolvedSlug}`;
    const imageUrl = resolveSafeBlogImageUrl(durable.featuredImage, durable.coverImage, durable.imageUrl);
    const content = normalizeContentToAst(durable.content);
    const htmlContent = convertBlogContentToSafeHtml(durable.content);

    return {
      id: `durable-${resolvedSlug}`,
      slug: resolvedSlug,
      title: durable.title,
      status: effectiveStatus === 'scheduled' ? 'published' : effectiveStatus,
      excerpt: durable.excerpt || '',
      category: durable.category || 'Office Stationery',
      categories: [durable.category || 'Office Stationery'],
      tags: Array.isArray(durable.tags) ? durable.tags : [],
      readTime: estimateReadingTimeFromNodes(durable.content),
      publishedDate: formatDisplayDate(durable.publishedDate),
      publishedIsoDate: isoDate,
      modifiedIsoDate: durable.updatedAt || isoDate,
      author: durable.author || 'Office Bazzar Team',
      imageUrl,
      imageAlt: durable.imageAlt || durable.title,
      content,
      htmlContent,
      schemaJsonLd: durable.schemaJsonLd,
      seo: {
        title: durable.seoTitle || `${durable.title} | OfficeBazzar`,
        description: durable.seoDescription || durable.excerpt || '',
        canonical,
        ogTitle: durable.ogTitle || durable.title,
        ogDescription: durable.ogDescription || durable.excerpt || '',
        ogImage: durable.ogImage || imageUrl,
        focusKeyword: durable.focusKeyword,
        secondaryKeywords: durable.secondaryKeywords,
      },
    };
  }

  // 3. Check Keystatic reader (using normalized slug)
  try {
    const entry =
      (await reader.collections.posts.read(cleanSlug)) ||
      (cleanSlug !== slug ? await reader.collections.posts.read(slug) : null);
    if (entry) {
      const status = (entry.status || 'published') as 'published' | 'draft' | 'scheduled' | 'trash';
      if (!includeDrafts) {
        if (status === 'scheduled' && entry.publishedDate) {
          const pubTime = new Date(entry.publishedDate).getTime();
          if (!isNaN(pubTime) && pubTime > Date.now()) return null;
        } else if (status !== 'published') {
          return null;
        }
      }

      const rawContent = await entry.content();
      const content = normalizeContentToAst(rawContent);
      const isoDate = entry.publishedDate ? new Date(entry.publishedDate).toISOString() : new Date().toISOString();
      const title = entry.title || 'Untitled Post';
      const excerpt = entry.excerpt || '';
      const canonical = entry.canonicalUrl || `${PRIMARY_CANONICAL_HOST}/blog/${cleanSlug}`;
      const imageUrl = resolveSafeBlogImageUrl(entry.featuredImage);

      return {
        id: `keystatic-${cleanSlug}`,
        slug: cleanSlug,
        title,
        status,
        excerpt,
        category: entry.category || 'Housekeeping & Hygiene',
        categories: [entry.category || 'Housekeeping & Hygiene'],
        tags: Array.isArray(entry.tags) ? entry.tags.filter(Boolean) : [],
        readTime: estimateReadingTimeFromNodes(rawContent),
        publishedDate: formatDisplayDate(entry.publishedDate),
        publishedIsoDate: isoDate,
        modifiedIsoDate: isoDate,
        author: entry.author || 'Office Bazzar Team',
        imageUrl,
        imageAlt: entry.imageAlt || title,
        content,
        seo: {
          title: entry.seoTitle || `${title} | OfficeBazzar`,
          description: entry.seoDescription || excerpt,
          canonical,
          ogTitle: entry.seoTitle || title,
          ogDescription: entry.seoDescription || excerpt,
          ogImage: imageUrl,
          focusKeyword: entry.focusKeyword,
        },
      };
    }
  } catch (err) {
    devWarn(`[Keystatic Reader] Error fetching post by slug "${slug}":`, err);
  }

  // 4. Fallback to static post definition ONLY if NOT deleted/trashed
  const staticMatch = BLOG_POSTS.find(
    (p) =>
      p.slug === slug ||
      normalizeBlogSlugCandidate(p.slug) === cleanSlug ||
      normalizeBlogSlugCandidate(p.title) === cleanSlug
  );
  if (staticMatch) {
    const staticClean = normalizeBlogSlugCandidate(staticMatch.slug);
    if (!allDeleted.has(staticClean) && (includeDrafts || (!allTrashed.has(staticClean) && !allUnpub.has(staticClean)))) {
      const d = new Date(staticMatch.publishedDate);
      const iso = !isNaN(d.getTime()) ? d.toISOString() : new Date().toISOString();
      return {
        id: staticMatch.id,
        slug: staticMatch.slug,
        title: staticMatch.title,
        status: 'published',
        excerpt: staticMatch.excerpt,
        category: staticMatch.category,
        categories: [staticMatch.category],
        tags: staticMatch.tags,
        readTime: staticMatch.readTime,
        publishedDate: staticMatch.publishedDate,
        publishedIsoDate: iso,
        modifiedIsoDate: iso,
        author: staticMatch.author,
        imageUrl: staticMatch.imageUrl,
        imageAlt: staticMatch.title,
        content: staticMatch.content.map((para) => ({
          type: 'paragraph',
          children: [{ text: para }],
        })),
        seo: {
          title: `${staticMatch.title} | OfficeBazzar`,
          description: staticMatch.excerpt,
          canonical: `${PRIMARY_CANONICAL_HOST}/blog/${staticMatch.slug}`,
          ogTitle: staticMatch.title,
          ogDescription: staticMatch.excerpt,
          ogImage: staticMatch.imageUrl,
        },
      };
    }
  }

  // 5. Cross-source fallback: resolve older, category-prefixed, id, canonical-URL, or title-normalized slugs
  try {
    const { posts: allLivePosts } = await getBlogPosts({ perPage: 1000, includeDrafts });
    const exactNormalized = allLivePosts.find((p) => {
      const pSlug = normalizeBlogSlugCandidate(p.slug);
      const pId = normalizeBlogSlugCandidate(p.id);
      const pTitleSlug = normalizeBlogSlugCandidate(p.title);
      const pCanonicalSlug = p.seo?.canonical ? normalizeBlogSlugCandidate(p.seo.canonical) : '';
      return (
        pSlug === cleanSlug ||
        pId === cleanSlug ||
        pTitleSlug === cleanSlug ||
        (pCanonicalSlug && pCanonicalSlug === cleanSlug)
      );
    });
    if (exactNormalized) return exactNormalized;

    // Strip any category prefix embedded in a hyphenated slug (e.g. "housekeeping-hygiene-<slug>")
    const strippedMatch = allLivePosts.find((p) => {
      const pSlug = normalizeBlogSlugCandidate(p.slug);
      const pCatSlug = normalizeBlogSlugCandidate(p.category);
      if (pCatSlug && cleanSlug === `${pCatSlug}-${pSlug}`) return true;
      if (pSlug.length >= 12 && (cleanSlug.endsWith(`-${pSlug}`) || pSlug.endsWith(`-${cleanSlug}`))) {
        return true;
      }
      return false;
    });
    if (strippedMatch) return strippedMatch;
  } catch (fallbackErr) {
    devWarn(`[Keystatic Reader] Cross-source fallback notice for "${slug}":`, fallbackErr);
  }

  return null;
}

/**
 * Retrieve all published blog slugs for static generation and sitemap.
 * Strictly excludes trashed, draft, or deleted articles.
 */
export async function getAllBlogSlugs(): Promise<string[]> {
  const { posts } = await getBlogPosts({ perPage: 1000, includeDrafts: false });
  return posts.map((p) => p.slug);
}

/**
 * Retrieve all categories with their published article count.
 */
export async function getAllBlogCategories(): Promise<
  Array<{ name: string; slug: string; count: number }>
> {
  const { posts } = await getBlogPosts({ perPage: 1000, includeDrafts: false });
  const catMap = new Map<string, { name: string; slug: string; count: number }>();

  for (const post of posts) {
    if (!post.category) continue;
    const catName = post.category;
    const slug = catName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const existing = catMap.get(slug);
    if (existing) {
      existing.count += 1;
    } else {
      catMap.set(slug, { name: catName, slug, count: 1 });
    }
  }

  return Array.from(catMap.values());
}
