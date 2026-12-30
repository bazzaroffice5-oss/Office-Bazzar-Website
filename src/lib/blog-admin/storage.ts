import { devLog, devWarn } from '@/lib/logger';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { revalidatePath } from 'next/cache';
import { callKV, getKVConfig } from '@/lib/distributed/coordinator';
import { zohoFetch, isZohoConfigured } from '@/lib/zoho/client';
import { ZOHO_ACCOUNT_PARENT_ID } from '@/lib/zoho/products';
import {
  saveDurableBlogPostOverride,
  deleteDurableBlogPostOverride,
  getDurableBlogState,
  getDurableBlogDeletedSlugs,
  getDurableBlogTrashedSlugs,
} from '@/lib/durable-store';
import { generateBlogSchemaGraph } from '@/lib/blog-admin/schema-generator';

export interface AdminBlogPost {
  slug: string;
  title: string;
  status: 'published' | 'draft' | 'scheduled' | 'trash';
  previousStatus?: 'published' | 'draft' | 'scheduled';
  publishedDate: string;
  scheduledDate?: string;
  author: string;
  category: string;
  tags: string[];
  featuredImage: string;
  imageAlt: string;
  excerpt: string;
  seoTitle?: string;
  seoDescription?: string;
  focusKeyword?: string;
  secondaryKeywords?: string;
  canonicalUrl?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImage?: string;
  indexRobots?: boolean;
  content: string; // Markdown body
  updatedAt?: string;
  schemaJsonLd?: Record<string, unknown>;
  schemaTypes?: string[];
}

export interface MediaItem {
  id: string;
  name: string;
  url: string;
  folder: string;
  size: string;
  date: string;
  dimensions?: string;
}

const GITHUB_REPO_OWNER = 'bazzaroffice5-oss';
const GITHUB_REPO_NAME = 'Office-Bazzar-Website';
const GITHUB_BRANCH = 'main';

// ----------------------------------------------------------------------
// Cache Invalidation Helper (Zero-latency in-memory + Next.js ISR bust)
// ----------------------------------------------------------------------

let blogCacheVersion = 0;

export function getBlogCacheVersion(): number {
  return blogCacheVersion;
}

export function sanitizeBlogImageUrl(raw: unknown): { url: string; error?: string } {
  if (typeof raw !== 'string') return { url: '' };
  const trimmed = raw.trim();
  if (!trimmed) return { url: '' };
  if (/^blob:/i.test(trimmed)) {
    return {
      url: '',
      error: 'Temporary blob: image URLs are not allowed. Paste a live https:// (Cloudinary) URL or upload the image.',
    };
  }
  if (/^data:/i.test(trimmed)) {
    return {
      url: '',
      error: 'Inline data: image URIs are not allowed. Paste a live https:// (Cloudinary) URL or upload the image.',
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return { url: parsed.protocol === 'http:' ? trimmed.replace(/^http:\/\//i, 'https://') : trimmed };
      }
    } catch {
      return { url: '', error: 'Please enter a valid https:// image URL.' };
    }
  }
  if (trimmed.startsWith('/')) {
    return { url: trimmed };
  }
  return { url: '', error: 'Image URL must start with https:// (e.g. https://res.cloudinary.com/...) or /.' };
}

export function revalidateBlogCache(slug?: string) {
  blogCacheVersion += 1;
  cachedLocalBlogState = null;
  try {
    revalidatePath('/');
    revalidatePath('/blog');
    revalidatePath('/blogs');
    revalidatePath('/sitemap.xml');
    revalidatePath('/blog/[slug]', 'page');
    revalidatePath('/blogs/[slug]', 'page');
    if (slug) {
      revalidatePath(`/blog/${slug}`);
      revalidatePath(`/blogs/${slug}`);
    }
  } catch (err) {
    // Non-critical in static export/build phases
    devWarn('[Cache Revalidation] Note:', err);
  }
}

// ----------------------------------------------------------------------
// Durable Store (Upstash Redis KV in Cloud / Local Journal File)
// ----------------------------------------------------------------------

interface LocalBlogState {
  version: 1;
  deletedSlugs: string[];
  posts: Record<string, AdminBlogPost>;
}

function getLocalStateFilePath(): string {
  try {
    const candidate = path.join(process.cwd(), 'src', 'lib', 'data', 'blog_storage_state.json');
    if (fs.existsSync(candidate)) return candidate;
    // Check if writable
    fs.accessSync(path.dirname(candidate), fs.constants.W_OK);
    return candidate;
  } catch {
    return path.join(os.tmpdir(), 'officebazzar_blog_storage_state.json');
  }
}

let cachedLocalBlogState: { filePath: string; mtimeMs: number; state: LocalBlogState } | null = null;

function readLocalBlogState(): LocalBlogState {
  const filePath = getLocalStateFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const mtimeMs = fs.statSync(filePath).mtimeMs;
      if (
        cachedLocalBlogState &&
        cachedLocalBlogState.filePath === filePath &&
        cachedLocalBlogState.mtimeMs === mtimeMs
      ) {
        return {
          version: 1,
          deletedSlugs: [...cachedLocalBlogState.state.deletedSlugs],
          posts: { ...cachedLocalBlogState.state.posts },
        };
      }
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1) {
        const nextState: LocalBlogState = {
          version: 1,
          deletedSlugs: Array.isArray(parsed.deletedSlugs) ? parsed.deletedSlugs : [],
          posts: parsed.posts && typeof parsed.posts === 'object' ? parsed.posts : {},
        };
        cachedLocalBlogState = { filePath, mtimeMs, state: nextState };
        return {
          version: 1,
          deletedSlugs: [...nextState.deletedSlugs],
          posts: { ...nextState.posts },
        };
      }
    } else {
      cachedLocalBlogState = null;
    }
  } catch {
    // fallback
  }

  return {
    version: 1,
    deletedSlugs: [],
    posts: {},
  };
}

function writeLocalBlogState(state: LocalBlogState): void {
  const filePath = getLocalStateFilePath();
  cachedLocalBlogState = null;
  try {
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf8');
    const mtimeMs = fs.statSync(filePath).mtimeMs;
    cachedLocalBlogState = {
      filePath,
      mtimeMs,
      state: {
        version: 1,
        deletedSlugs: [...state.deletedSlugs],
        posts: { ...state.posts },
      },
    };
  } catch {
    // Read-only serverless filesystem expected
  }
}

// In-memory cache + inflight deduplication for Zoho Blog Notes (15-min TTL; Cloudinary is primary)
let deletedBlogsNoteId: string | null = null;
let trashedBlogsNoteId: string | null = null;
let cachedZohoDeletedBlogs: Set<string> | null = null;
let cachedZohoTrashedBlogs: Set<string> | null = null;
let lastZohoBlogNotesFetch = 0;
let inflightZohoBlogNotesPromise: Promise<{ deleted: Set<string>; trashed: Set<string> }> | null = null;
const ZOHO_BLOG_NOTES_CACHE_TTL = 15 * 60 * 1000;

async function fetchZohoBlogStatusNotes(force = false): Promise<{ deleted: Set<string>; trashed: Set<string> }> {
  const now = Date.now();
  if (!force && cachedZohoDeletedBlogs && cachedZohoTrashedBlogs && now - lastZohoBlogNotesFetch < ZOHO_BLOG_NOTES_CACHE_TTL) {
    return { deleted: cachedZohoDeletedBlogs, trashed: cachedZohoTrashedBlogs };
  }
  if (!force && inflightZohoBlogNotesPromise) {
    return inflightZohoBlogNotesPromise;
  }

  const run = (async () => {
    const deleted = new Set<string>();
    const trashed = new Set<string>();
    if (!(await isZohoConfigured())) return { deleted, trashed };

    try {
      const res = await zohoFetch<any>(
        `/Accounts/${ZOHO_ACCOUNT_PARENT_ID}/Notes?fields=id,Note_Title,Note_Content&per_page=200`,
        { method: 'GET', cache: 'no-store' }
      );
      if (res?.data && Array.isArray(res.data)) {
        for (const item of res.data) {
          if (item.Note_Title === 'OB_DELETED_BLOGS') {
            deletedBlogsNoteId = item.id;
            if (item.Note_Content) {
              try {
                const parsed = JSON.parse(item.Note_Content);
                if (Array.isArray(parsed)) {
                  parsed.forEach((s) => typeof s === 'string' && deleted.add(s.toLowerCase().trim()));
                }
              } catch {}
            }
          } else if (item.Note_Title === 'OB_TRASHED_BLOGS') {
            trashedBlogsNoteId = item.id;
            if (item.Note_Content) {
              try {
                const parsed = JSON.parse(item.Note_Content);
                if (Array.isArray(parsed)) {
                  parsed.forEach((s) => typeof s === 'string' && trashed.add(s.toLowerCase().trim()));
                }
              } catch {}
            }
          } else if (
            typeof item.Note_Title === 'string' &&
            (item.Note_Title.startsWith('OB_BLOG_') || item.Note_Title.startsWith('OB_DEL_BLOG_'))
          ) {
            const titleSlug = item.Note_Title
              .replace(/^OB_(?:DEL_)?BLOG_(?:DEL_)?/, '')
              .toLowerCase()
              .trim();
            if (item.Note_Title.startsWith('OB_DEL_BLOG_') || item.Note_Title.startsWith('OB_BLOG_DEL_')) {
              if (titleSlug) deleted.add(titleSlug);
            } else if (item.Note_Content) {
              try {
                const parsed = JSON.parse(item.Note_Content);
                const slugVal = String(parsed?.slug ?? titleSlug ?? '').toLowerCase().trim();
                if (slugVal && (parsed?.isDeleted === true || parsed?.status === 'deleted')) {
                  deleted.add(slugVal);
                } else if (slugVal && parsed?.status === 'trash') {
                  trashed.add(slugVal);
                }
              } catch {}
            }
          }
        }
      }
      cachedZohoDeletedBlogs = deleted;
      cachedZohoTrashedBlogs = trashed;
      lastZohoBlogNotesFetch = Date.now();
    } catch (err) {
      devWarn('[BlogStore] Error fetching Zoho blog status notes:', err);
    }
    return { deleted, trashed };
  })().finally(() => {
    inflightZohoBlogNotesPromise = null;
  });

  inflightZohoBlogNotesPromise = run;
  return run;
}

export async function recordZohoBlogStatus(slug: string, status: 'published' | 'draft' | 'scheduled' | 'trash'): Promise<void> {
  const clean = slug.toLowerCase().trim();
  if (!cachedZohoTrashedBlogs) cachedZohoTrashedBlogs = new Set();
  if (status === 'trash') {
    cachedZohoTrashedBlogs.add(clean);
  } else {
    cachedZohoTrashedBlogs.delete(clean);
  }

  if (!(await isZohoConfigured())) return;

  try {
    if (!trashedBlogsNoteId) {
      await fetchZohoBlogStatusNotes(true);
    }
    const payload = JSON.stringify(Array.from(cachedZohoTrashedBlogs));
    if (trashedBlogsNoteId) {
      await zohoFetch<any>('/Notes', {
        method: 'PUT',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{ id: trashedBlogsNoteId, Note_Content: payload }],
        }),
      });
    } else {
      const res = await zohoFetch<any>(`/Accounts/${ZOHO_ACCOUNT_PARENT_ID}/Notes`, {
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{ Note_Title: 'OB_TRASHED_BLOGS', Note_Content: payload }],
        }),
      });
      const createdId = res?.data?.[0]?.details?.id;
      if (createdId) trashedBlogsNoteId = String(createdId);
    }
  } catch (err) {
    devWarn('[BlogStore] Error persisting Zoho trashed blog note:', err);
  }
}

async function recordZohoDeletedBlog(slug: string): Promise<void> {
  const clean = slug.toLowerCase().trim();
  if (!cachedZohoDeletedBlogs) cachedZohoDeletedBlogs = new Set();
  cachedZohoDeletedBlogs.add(clean);

  if (!(await isZohoConfigured())) return;

  try {
    if (!deletedBlogsNoteId) {
      await fetchZohoBlogStatusNotes(true);
    }
    const payload = JSON.stringify(Array.from(cachedZohoDeletedBlogs));
    if (deletedBlogsNoteId) {
      await zohoFetch<any>('/Notes', {
        method: 'PUT',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{ id: deletedBlogsNoteId, Note_Content: payload }],
        }),
      });
    } else {
      const res = await zohoFetch<any>(`/Accounts/${ZOHO_ACCOUNT_PARENT_ID}/Notes`, {
        method: 'POST',
        cache: 'no-store',
        body: JSON.stringify({
          data: [{ Note_Title: 'OB_DELETED_BLOGS', Note_Content: payload }],
        }),
      });
      const createdId = res?.data?.[0]?.details?.id;
      if (createdId) deletedBlogsNoteId = String(createdId);
    }
  } catch (err) {
    devWarn('[BlogStore] Error persisting Zoho deleted blog note:', err);
  }
}

/**
 * Returns set of permanently deleted post slugs from cloud KV, Zoho Notes, and local journal.
 */
export async function getDurableDeletedSlugs(): Promise<Set<string>> {
  const deletedSet = new Set<string>();

  // 1. Read local state
  const localState = readLocalBlogState();
  localState.deletedSlugs.forEach((s) => deletedSet.add(s));

  // 2. Read cloud KV if configured
  const kvConfig = getKVConfig();
  if (kvConfig) {
    try {
      const cloudMembers = await callKV<string[]>(['SMEMBERS', 'blog:deleted_slugs']);
      if (Array.isArray(cloudMembers)) {
        cloudMembers.forEach((s) => {
          if (s) deletedSet.add(s);
        });
      }
    } catch (e) {
      devWarn('[Durable Store] Error reading cloud deleted slugs:', e);
    }
  }

  // 3. Read Cloudinary raw JSON state store first (primary durable store — avoids burning Zoho API credits on reads)
  let cloudinaryLoaded = false;
  try {
    const cloudDeleted = await getDurableBlogDeletedSlugs();
    cloudDeleted.forEach((s) => deletedSet.add(s));
    cloudinaryLoaded = true;
  } catch {}

  // 4. Always union cached Zoho tombstones (zero API cost), and fetch from Zoho if Cloudinary was unavailable
  if (cachedZohoDeletedBlogs) {
    cachedZohoDeletedBlogs.forEach((s) => deletedSet.add(s));
  }
  if (!cloudinaryLoaded) {
    try {
      const { deleted } = await fetchZohoBlogStatusNotes();
      deleted.forEach((s) => deletedSet.add(s));
    } catch {}
  }

  return deletedSet;
}

/**
 * Returns set of trashed post slugs from Cloudinary DB (primary) with Zoho Notes fallback.
 */
export async function getDurableTrashedSlugs(): Promise<Set<string>> {
  const trashedSet = new Set<string>();
  let cloudinaryLoaded = false;

  // Read Cloudinary raw JSON state store trashed slugs first (avoids burning Zoho API credits)
  try {
    const cloudTrashed = await getDurableBlogTrashedSlugs();
    cloudTrashed.forEach((s) => trashedSet.add(s));
    cloudinaryLoaded = true;
  } catch {}

  if (cachedZohoTrashedBlogs) {
    cachedZohoTrashedBlogs.forEach((s) => trashedSet.add(s));
  }
  if (!cloudinaryLoaded) {
    try {
      const { trashed } = await fetchZohoBlogStatusNotes();
      trashed.forEach((s) => trashedSet.add(s));
    } catch {}
  }

  return trashedSet;
}

/**
 * Returns map of posts stored or updated in durable storage.
 */
export async function getDurablePosts(): Promise<Map<string, AdminBlogPost>> {
  const postMap = new Map<string, AdminBlogPost>();

  // 1. Read Cloudinary raw JSON state store first
  try {
    const cloudBlogState = await getDurableBlogState();
    if (cloudBlogState && cloudBlogState.posts) {
      for (const [slug, post] of Object.entries(cloudBlogState.posts)) {
        if (post && post.slug) {
          postMap.set(slug, post as AdminBlogPost);
        }
      }
    }
  } catch {}

  // 2. Cloud KV posts (short-circuits immediately if KV 403 circuit is open)
  const kvConfig = getKVConfig();
  if (kvConfig) {
    try {
      const activeSlugs = await callKV<string[]>(['SMEMBERS', 'blog:all_slugs']);
      if (Array.isArray(activeSlugs) && activeSlugs.length > 0) {
        const fetchPromises = activeSlugs.map(async (slug) => {
          const raw = await callKV<string>(['GET', `blog:post:${slug}`]);
          if (raw) {
            try {
              const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
              if (parsed && parsed.slug) {
                return parsed as AdminBlogPost;
              }
            } catch {}
          }
          return null;
        });

        const cloudPosts = await Promise.all(fetchPromises);
        cloudPosts.forEach((cp) => {
          if (cp) postMap.set(cp.slug, cp);
        });
      }
    } catch (e) {
      devWarn('[Durable Store] Error reading cloud posts:', e);
    }
  }

  // 3. Overlay authoritative local journal LAST so immediate local publish/update/delete wins within 1s
  const localState = readLocalBlogState();
  const localDeleted = new Set(localState.deletedSlugs.map((s) => s.toLowerCase()));
  for (const deletedSlug of localDeleted) {
    postMap.delete(deletedSlug);
  }
  for (const [slug, post] of Object.entries(localState.posts)) {
    if (post && post.slug && !localDeleted.has(slug.toLowerCase())) {
      postMap.set(slug, post);
    }
  }

  return postMap;
}

/**
 * Persist an article to durable storage (local journal immediately + non-blocking KV/Cloudinary sync).
 */
export async function saveDurablePost(post: AdminBlogPost): Promise<void> {
  // Update local journal immediately (authoritative on-disk persistence)
  const localState = readLocalBlogState();
  localState.deletedSlugs = localState.deletedSlugs.filter((s) => s !== post.slug);
  localState.posts[post.slug] = post;
  writeLocalBlogState(localState);

  // Update cloud KV with tight timeout (0ms short-circuit when Upstash 403 circuit is open)
  const kvConfig = getKVConfig();
  if (kvConfig) {
    try {
      await Promise.race([
        Promise.all([
          callKV(['SET', `blog:post:${post.slug}`, JSON.stringify(post)]),
          callKV(['SADD', 'blog:all_slugs', post.slug]),
          callKV(['SREM', 'blog:deleted_slugs', post.slug]),
          callKV(['DEL', `blog:deleted:${post.slug}`]),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 800)),
      ]);
    } catch (e) {
      devWarn('[Durable Store] Cloud KV save warning:', e);
    }
  }

  // Offload Zoho CRM Notes status to background so publish completes in 1–2s
  void recordZohoBlogStatus(post.slug, post.status).catch((e) => {
    devWarn('[Durable Store] Zoho blog status record warning:', e);
  });

  // Update in-memory Cloudinary cache immediately & sync Cloudinary with bounded 1.2s wait
  await Promise.race([
    saveDurableBlogPostOverride(post).catch((e) => {
      devWarn('[Durable Store] Cloudinary blog save warning:', e);
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 1200)),
  ]);
}

/**
 * Permanently deletes an article from durable storage.
 */
export async function deleteDurablePost(slug: string): Promise<void> {
  // Update local journal immediately
  const localState = readLocalBlogState();
  if (!localState.deletedSlugs.includes(slug)) {
    localState.deletedSlugs.push(slug);
  }
  delete localState.posts[slug];
  writeLocalBlogState(localState);

  // Update cloud KV with tight timeout (0ms short-circuit when Upstash 403 circuit is open)
  const kvConfig = getKVConfig();
  if (kvConfig) {
    try {
      await Promise.race([
        Promise.all([
          callKV(['DEL', `blog:post:${slug}`]),
          callKV(['SREM', 'blog:all_slugs', slug]),
          callKV(['SADD', 'blog:deleted_slugs', slug]),
          callKV(['SET', `blog:deleted:${slug}`, '1']),
        ]),
        new Promise<void>((resolve) => setTimeout(resolve, 800)),
      ]);
    } catch (e) {
      devWarn('[Durable Store] Cloud KV delete warning:', e);
    }
  }

  // Offload Zoho CRM Account Notes fallback to background
  void recordZohoDeletedBlog(slug).catch((e) => {
    devWarn('[Durable Store] Zoho delete record warning:', e);
  });

  // Update in-memory Cloudinary cache immediately & sync Cloudinary delete with bounded 1.2s wait
  await Promise.race([
    deleteDurableBlogPostOverride(slug).catch((e) => {
      devWarn('[Durable Store] Cloudinary blog delete warning:', e);
    }),
    new Promise<void>((resolve) => setTimeout(resolve, 1200)),
  ]);
}

// ----------------------------------------------------------------------
// Frontmatter & Markdown Serialization
// ----------------------------------------------------------------------

/**
 * Parse frontmatter and markdown body from raw file contents.
 */
export function parseMdoc(text: string): { data: Record<string, any>; body: string } {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return { data: {}, body: text };
  const yaml = match[1];
  const body = match[2];
  const data: Record<string, any> = {};
  let currentKey: string | null = null;

  yaml.split('\n').forEach((line) => {
    line = line.trim();
    if (!line || line.startsWith('#')) return;
    if (line.startsWith('- ')) {
      if (currentKey && Array.isArray(data[currentKey])) {
        data[currentKey].push(line.replace(/^- /, '').replace(/^["']|["']$/g, '').trim());
      }
      return;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx > 0) {
      const key = line.substring(0, colonIdx).trim();
      const val = line.substring(colonIdx + 1).trim();
      if (!val) {
        data[key] = [];
        currentKey = key;
      } else {
        currentKey = null;
        const cleanVal = val.replace(/^["']|["']$/g, '').trim();
        if (cleanVal === 'true') data[key] = true;
        else if (cleanVal === 'false') data[key] = false;
        else data[key] = cleanVal;
      }
    }
  });

  return { data, body };
}

/**
 * Serialize an article object to YAML frontmatter + Markdown body.
 */
export function serializeMdoc(post: AdminBlogPost): string {
  const tagsYaml = (post.tags || []).map((t) => `  - "${t.replace(/"/g, '\\"')}"`).join('\n');
  const cleanTitle = (post.title || '').replace(/"/g, '\\"');
  const cleanExcerpt = (post.excerpt || '').replace(/"/g, '\\"').replace(/\n/g, ' ');
  const cleanAuthor = (post.author || 'Office Bazzar Team').replace(/"/g, '\\"');
  const cleanCategory = post.category || 'Housekeeping & Hygiene';
  const cleanImage = post.featuredImage || '/images/categories/office-supplies-stationery.jpg';
  const cleanAlt = (post.imageAlt || post.title || '').replace(/"/g, '\\"');
  const cleanSeoTitle = (post.seoTitle || `${post.title} | OfficeBazzar`).replace(/"/g, '\\"');
  const cleanSeoDesc = (post.seoDescription || post.excerpt || '').replace(/"/g, '\\"').replace(/\n/g, ' ');
  const cleanFocus = (post.focusKeyword || '').replace(/"/g, '\\"');
  const cleanSec = (post.secondaryKeywords || '').replace(/"/g, '\\"');
  const cleanCanonical = (post.canonicalUrl || `https://www.officebazzar.com/blog/${post.slug}`).replace(/"/g, '\\"');
  const cleanOgTitle = (post.ogTitle || post.seoTitle || post.title || '').replace(/"/g, '\\"');
  const cleanOgDesc = (post.ogDescription || post.seoDescription || post.excerpt || '').replace(/"/g, '\\"').replace(/\n/g, ' ');
  const cleanOgImage = (post.ogImage || cleanImage).replace(/"/g, '\\"');
  const indexRobots = post.indexRobots !== false;

  const lines = [
    '---',
    `title: "${cleanTitle}"`,
    `status: "${post.status}"`,
    post.previousStatus ? `previousStatus: "${post.previousStatus}"` : '',
    `publishedDate: "${post.publishedDate}"`,
    post.scheduledDate ? `scheduledDate: "${post.scheduledDate}"` : '',
    `author: "${cleanAuthor}"`,
    `category: "${cleanCategory}"`,
    'tags:',
    tagsYaml,
    `featuredImage: "${cleanImage}"`,
    `imageAlt: "${cleanAlt}"`,
    `excerpt: "${cleanExcerpt}"`,
    `seoTitle: "${cleanSeoTitle}"`,
    `seoDescription: "${cleanSeoDesc}"`,
    `focusKeyword: "${cleanFocus}"`,
    `secondaryKeywords: "${cleanSec}"`,
    `canonicalUrl: "${cleanCanonical}"`,
    `ogTitle: "${cleanOgTitle}"`,
    `ogDescription: "${cleanOgDesc}"`,
    `ogImage: "${cleanOgImage}"`,
    `indexRobots: ${indexRobots}`,
    '---',
    '',
    post.content.trim(),
    '',
  ].filter(Boolean);

  return lines.join('\n');
}

// ----------------------------------------------------------------------
// Admin Operations (List, Get, Save, Duplicate, Delete)
// ----------------------------------------------------------------------

/**
 * List all blog posts (published, drafts, scheduled, trash) for the admin dashboard.
 * Merges filesystem baseline with durable storage overlays and removes deleted posts.
 */
export async function listAllAdminPosts(): Promise<AdminBlogPost[]> {
  const blogState = await getDurableBlogState(true);
  const [durableDeleted, durablePosts] = await Promise.all([
    getDurableDeletedSlugs(),
    getDurablePosts(),
  ]);

  const deletedSlugs = new Set([
    ...durableDeleted,
    ...blogState.deletedSlugs.map((s) => s.toLowerCase()),
  ]);
  const trashedSlugs = new Set([
    ...(await getDurableTrashedSlugs()),
    ...blogState.trashedSlugs.map((s) => s.toLowerCase()),
  ]);
  const unpubSlugs = new Set(blogState.unpublishedSlugs.map((s) => s.toLowerCase()));

  const postsDir = path.join(process.cwd(), 'content', 'posts');
  const postMap = new Map<string, AdminBlogPost>();

  // 1. Read baseline posts from disk
  if (fs.existsSync(postsDir)) {
    const subdirs = fs.readdirSync(postsDir);
    for (const slug of subdirs) {
      const cleanSlug = slug.toLowerCase();
      if (deletedSlugs.has(cleanSlug)) continue; // Permanently deleted
      const fullDir = path.join(postsDir, slug);
      if (fs.statSync(fullDir).isDirectory()) {
        const mdocPath = path.join(fullDir, 'index.mdoc');
        if (fs.existsSync(mdocPath)) {
          try {
            const raw = fs.readFileSync(mdocPath, 'utf8');
            const { data, body } = parseMdoc(raw);
            let validStatus = ['published', 'draft', 'scheduled', 'trash'].includes(data.status)
              ? (data.status as 'published' | 'draft' | 'scheduled' | 'trash')
              : 'published';

            if (trashedSlugs.has(cleanSlug)) {
              validStatus = 'trash';
            } else if (unpubSlugs.has(cleanSlug)) {
              validStatus = 'draft';
            }

            postMap.set(cleanSlug, {
              slug: cleanSlug,
              title: data.title || slug,
              status: validStatus,
              previousStatus: data.previousStatus,
              publishedDate: data.publishedDate || '2026-07-22',
              scheduledDate: data.scheduledDate,
              author: data.author || 'Office Bazzar Team',
              category: data.category || 'Housekeeping & Hygiene',
              tags: Array.isArray(data.tags) ? data.tags : [],
              featuredImage: data.featuredImage || '/images/categories/office-supplies-stationery.jpg',
              imageAlt: data.imageAlt || data.title || '',
              excerpt: data.excerpt || '',
              seoTitle: data.seoTitle,
              seoDescription: data.seoDescription,
              focusKeyword: data.focusKeyword,
              secondaryKeywords: data.secondaryKeywords,
              canonicalUrl: data.canonicalUrl,
              ogTitle: data.ogTitle,
              ogDescription: data.ogDescription,
              ogImage: data.ogImage,
              indexRobots: data.indexRobots !== false,
              content: body,
            });
          } catch (e) {
            console.error(`Error reading ${mdocPath}:`, e);
          }
        }
      }
    }
  }

  // 2. Overlay durable storage posts
  for (const [slug, durablePost] of durablePosts.entries()) {
    const cleanSlug = slug.toLowerCase();
    if (deletedSlugs.has(cleanSlug)) continue;
    postMap.set(cleanSlug, durablePost);
  }

  // 3. Overlay blogState posts directly from Cloudinary
  if (blogState && blogState.posts) {
    for (const [slug, p] of Object.entries(blogState.posts)) {
      const cleanSlug = slug.toLowerCase();
      if (deletedSlugs.has(cleanSlug)) continue;
      const existing = postMap.get(cleanSlug);
      postMap.set(cleanSlug, {
        ...(existing || {}),
        ...p,
        slug: cleanSlug,
      } as AdminBlogPost);
    }
  }

  // 4. Force apply trashed and unpublished overrides
  for (const trashedSlug of trashedSlugs) {
    if (deletedSlugs.has(trashedSlug)) continue;
    const existing = postMap.get(trashedSlug);
    if (existing) {
      postMap.set(trashedSlug, { ...existing, status: 'trash' });
    }
  }

  for (const unpubSlug of unpubSlugs) {
    if (deletedSlugs.has(unpubSlug) || trashedSlugs.has(unpubSlug)) continue;
    const existing = postMap.get(unpubSlug);
    if (existing) {
      postMap.set(unpubSlug, { ...existing, status: 'draft' });
    }
  }

  // Guarantee deleted slugs are removed
  for (const d of deletedSlugs) {
    postMap.delete(d);
  }

  const posts = Array.from(postMap.values());
  // Sort newest first
  posts.sort((a, b) => new Date(b.publishedDate).getTime() - new Date(a.publishedDate).getTime());
  return posts;
}

/**
 * Retrieve a single post by slug for the admin editor.
 */
export async function getAdminPostBySlug(slug: string): Promise<AdminBlogPost | null> {
  const cleanSlug = slug.toLowerCase().trim();
  const blogState = await getDurableBlogState(true);
  const deletedSlugs = new Set([
    ...(await getDurableDeletedSlugs()),
    ...blogState.deletedSlugs.map((s) => s.toLowerCase()),
  ]);
  if (deletedSlugs.has(cleanSlug)) return null;

  // 1. Check Cloudinary raw asset state first
  if (blogState.posts && blogState.posts[cleanSlug]) {
    const p = { ...blogState.posts[cleanSlug] };
    if (blogState.trashedSlugs.map((s) => s.toLowerCase()).includes(cleanSlug)) {
      p.status = 'trash';
    } else if (blogState.unpublishedSlugs.map((s) => s.toLowerCase()).includes(cleanSlug)) {
      p.status = 'draft';
    }
    return p as AdminBlogPost;
  }

  // 2. Check durable KV store
  const durablePosts = await getDurablePosts();
  if (durablePosts.has(cleanSlug)) {
    const dp = { ...durablePosts.get(cleanSlug)! };
    if (blogState.trashedSlugs.map((s) => s.toLowerCase()).includes(cleanSlug)) {
      dp.status = 'trash';
    } else if (blogState.unpublishedSlugs.map((s) => s.toLowerCase()).includes(cleanSlug)) {
      dp.status = 'draft';
    }
    return dp;
  }

  // 2. Check disk
  const mdocPath = path.join(process.cwd(), 'content', 'posts', slug, 'index.mdoc');
  if (fs.existsSync(mdocPath)) {
    const raw = fs.readFileSync(mdocPath, 'utf8');
    const { data, body } = parseMdoc(raw);
    const validStatus = ['published', 'draft', 'scheduled', 'trash'].includes(data.status)
      ? (data.status as 'published' | 'draft' | 'scheduled' | 'trash')
      : 'published';

    return {
      slug,
      title: data.title || slug,
      status: validStatus,
      previousStatus: data.previousStatus,
      publishedDate: data.publishedDate || new Date().toISOString().split('T')[0],
      scheduledDate: data.scheduledDate,
      author: data.author || 'Office Bazzar Team',
      category: data.category || 'Housekeeping & Hygiene',
      tags: Array.isArray(data.tags) ? data.tags : [],
      featuredImage: data.featuredImage || '/images/categories/office-supplies-stationery.jpg',
      imageAlt: data.imageAlt || data.title || '',
      excerpt: data.excerpt || '',
      seoTitle: data.seoTitle,
      seoDescription: data.seoDescription,
      focusKeyword: data.focusKeyword,
      secondaryKeywords: data.secondaryKeywords,
      canonicalUrl: data.canonicalUrl,
      ogTitle: data.ogTitle,
      ogDescription: data.ogDescription,
      ogImage: data.ogImage,
      indexRobots: data.indexRobots !== false,
      content: body,
    };
  }
  return null;
}

/**
 * Save or publish an article.
 * Saves to authoritative durable store, disk (if local), and commits to GitHub if configured.
 * Automatically invalidates Next.js caches across all public routes.
 */
export async function saveAdminPost(post: AdminBlogPost): Promise<{
  success: boolean;
  message: string;
  slug: string;
  gitCommitSha?: string;
  schemaTypes?: string[];
}> {
  const nowIso = new Date().toISOString();
  const safeFeatured = sanitizeBlogImageUrl(post.featuredImage);
  const safeOg = sanitizeBlogImageUrl(post.ogImage);
  const normalizedFeaturedImage = safeFeatured.url;
  const normalizedOgImage = safeOg.url || post.ogImage?.trim() === '' ? safeOg.url : normalizedFeaturedImage;

  const schemaResult = generateBlogSchemaGraph({
    slug: post.slug,
    title: post.title,
    excerpt: post.excerpt,
    category: post.category,
    tags: post.tags,
    author: post.author,
    featuredImage: normalizedFeaturedImage,
    ogImage: normalizedOgImage,
    publishedDate: post.publishedDate,
    updatedAt: nowIso,
    seoDescription: post.seoDescription,
    focusKeyword: post.focusKeyword,
    secondaryKeywords: post.secondaryKeywords,
    canonicalUrl: post.canonicalUrl,
    content: post.content,
  });

  const enrichedPost: AdminBlogPost = {
    ...post,
    featuredImage: normalizedFeaturedImage,
    ogImage: normalizedOgImage,
    updatedAt: nowIso,
    schemaJsonLd: schemaResult.jsonLd,
    schemaTypes: schemaResult.detectedTypes,
  };

  const serialized = serializeMdoc(enrichedPost);
  const filePath = `content/posts/${enrichedPost.slug}/index.mdoc`;
  const token = process.env.GITHUB_TOKEN || process.env.BLOG_GITHUB_TOKEN;

  // 1. Write to local disk if writable
  try {
    const postDir = path.join(process.cwd(), 'content', 'posts', enrichedPost.slug);
    if (!fs.existsSync(postDir)) {
      fs.mkdirSync(postDir, { recursive: true });
    }
    fs.writeFileSync(path.join(postDir, 'index.mdoc'), serialized, 'utf8');
  } catch {
    // Read-only serverless filesystem expected
  }

  // 2. Persist to authoritative durable store (Local journal + Cloud KV + Cloudinary) with auto-generated @graph schema
  await saveDurablePost(enrichedPost);

  // 3. Invalidate in-memory reader cache & Next.js route caches IMMEDIATELY (1–2s live propagation)
  revalidateBlogCache(enrichedPost.slug);

  // 4. Commit to GitHub repository in background if token is present (never blocks publish latency)
  const gitSha: string | undefined = undefined;
  if (token) {
    void (async () => {
      try {
        const apiUrl = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${filePath}`;

        let existingSha: string | undefined;
        const getRes = await fetch(`${apiUrl}?ref=${GITHUB_BRANCH}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'OfficeBazzar-Admin-Panel',
          },
        });

        if (getRes.ok) {
          const fileInfo = await getRes.json();
          existingSha = fileInfo.sha;
        }

        await fetch(apiUrl, {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'OfficeBazzar-Admin-Panel',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: `${
              enrichedPost.status === 'published'
                ? 'feat(blog): publish'
                : enrichedPost.status === 'trash'
                ? 'chore(blog): trash'
                : 'chore(blog): update'
            } "${enrichedPost.title}"`,
            content: Buffer.from(serialized).toString('base64'),
            branch: GITHUB_BRANCH,
            sha: existingSha,
          }),
        });
      } catch (gitErr) {
        devWarn('[Admin Storage] Background GitHub commit warning:', gitErr);
      }
    })();
  }

  const statusMsg =
    post.status === 'published'
      ? 'Article published live successfully.'
      : post.status === 'trash'
      ? 'Article moved to trash.'
      : post.status === 'scheduled'
      ? 'Article scheduled successfully.'
      : 'Article saved as draft.';

  return {
    success: true,
    message: statusMsg,
    slug: post.slug,
    gitCommitSha: gitSha,
    schemaTypes: schemaResult.detectedTypes,
  };
}

/**
 * Duplicate a post.
 */
export async function duplicateAdminPost(slug: string): Promise<AdminBlogPost> {
  const original = await getAdminPostBySlug(slug);
  if (!original) throw new Error('Original post not found');

  const newSlug = `${original.slug}-copy-${Math.floor(Math.random() * 900 + 100)}`;
  const cloned: AdminBlogPost = {
    ...original,
    slug: newSlug,
    title: `${original.title} (Copy)`,
    status: 'draft',
    canonicalUrl: `https://www.officebazzar.com/blog/${newSlug}`,
    publishedDate: new Date().toISOString().split('T')[0],
  };

  await saveAdminPost(cloned);
  return cloned;
}

/**
 * Delete an article permanently.
 * Removes from disk if writable, marks deleted in durable store, removes from GitHub if configured,
 * and purges all public and sitemap caches.
 */
export async function deleteAdminPost(slug: string): Promise<{ success: boolean; message: string }> {
  // 1. Verify article existence
  const existing = await getAdminPostBySlug(slug);
  if (!existing) {
    const deletedSlugs = await getDurableDeletedSlugs();
    if (deletedSlugs.has(slug)) {
      return { success: true, message: `Article "${slug}" is already deleted.` };
    }
    throw new Error(`Article "${slug}" not found in database.`);
  }

  const token = process.env.GITHUB_TOKEN || process.env.BLOG_GITHUB_TOKEN;
  const filePath = `content/posts/${slug}/index.mdoc`;

  // 2. Delete from local disk if writable
  try {
    const postDir = path.join(process.cwd(), 'content', 'posts', slug);
    if (fs.existsSync(postDir)) {
      fs.rmSync(postDir, { recursive: true, force: true });
    }
  } catch {
    // Read-only serverless filesystem expected
  }

  // 3. Delete from durable store and register permanent deletion tombstone
  await deleteDurablePost(slug);

  // 4. Purge caches synchronously BEFORE returning so /, /blog, /blogs, /sitemap.xml, and /blog/[slug] update immediately
  revalidateBlogCache(slug);

  // 5. Delete from GitHub in background if token is configured (never blocks delete latency)
  if (token) {
    void (async () => {
      try {
        const apiUrl = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/contents/${filePath}`;
        const getRes = await fetch(`${apiUrl}?ref=${GITHUB_BRANCH}`, {
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/vnd.github.v3+json',
            'User-Agent': 'OfficeBazzar-Admin-Panel',
          },
        });

        if (getRes.ok) {
          const fileInfo = await getRes.json();
          await fetch(apiUrl, {
            method: 'DELETE',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/vnd.github.v3+json',
              'User-Agent': 'OfficeBazzar-Admin-Panel',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: `chore(blog): delete post "${slug}"`,
              sha: fileInfo.sha,
              branch: GITHUB_BRANCH,
            }),
          });
        }
      } catch (err) {
        devWarn('[Admin Storage] GitHub delete warning:', err);
      }
    })();
  }

  return {
    success: true,
    message: `Article "${slug}" permanently deleted from database.`,
  };
}

// ----------------------------------------------------------------------
// Media Library Operations
// ----------------------------------------------------------------------

/**
 * Scan media files from public/images/blog/ and public/images/categories/.
 */
export async function listMediaItems(): Promise<MediaItem[]> {
  const media: MediaItem[] = [];

  const blogDir = path.join(process.cwd(), 'public', 'images', 'blog');
  if (fs.existsSync(blogDir)) {
    const blogFiles = fs.readdirSync(blogDir);
    blogFiles.forEach((file) => {
      if (/\.(jpe?g|png|webp|svg|gif)$/i.test(file)) {
        const fullPath = path.join(blogDir, file);
        const stat = fs.statSync(fullPath);
        media.push({
          id: `/images/blog/${file}`,
          name: file,
          url: `/images/blog/${file}`,
          folder: 'blog',
          size: `${Math.round(stat.size / 1024)} KB`,
          date: stat.mtime.toISOString().split('T')[0],
        });
      }
    });
  }

  const catDir = path.join(process.cwd(), 'public', 'images', 'categories');
  if (fs.existsSync(catDir)) {
    const catFiles = fs.readdirSync(catDir);
    catFiles.forEach((file) => {
      if (/\.(jpe?g|png|webp|svg|gif)$/i.test(file)) {
        const fullPath = path.join(catDir, file);
        const stat = fs.statSync(fullPath);
        media.push({
          id: `/images/categories/${file}`,
          name: file,
          url: `/images/categories/${file}`,
          folder: 'categories',
          size: `${Math.round(stat.size / 1024)} KB`,
          date: stat.mtime.toISOString().split('T')[0],
        });
      }
    });
  }

  return media;
}

/**
 * Save an uploaded media file to public/images/blog/ and commit to GitHub if configured.
 */
export async function saveUploadedMedia(
  filename: string,
  buffer: Buffer
): Promise<{
  success: boolean;
  url: string;
  name?: string;
  size?: string;
  isTransparent?: boolean;
  isCloudinary?: boolean;
  badgeText?: string;
  message: string;
}> {
  // Enforce 4.2MB raw upload ceiling (safely below Vercel's 4.5MB serverless body limit)
  const MAX_FILE_SIZE = Math.round(4.2 * 1024 * 1024);
  if (buffer.length > MAX_FILE_SIZE) {
    return {
      success: false,
      url: '',
      message: `File size (${(buffer.length / (1024 * 1024)).toFixed(1)} MB) exceeds the 4.2MB upload limit. Please use a smaller image.`,
    };
  }

  // 1. Primary path: Optimize to <=350KB WebP (max 1200px wide, no forced background stripping) & upload to Cloudinary
  try {
    const { processAndOptimizeImage } = await import('@/lib/images/processor');
    const processed = await processAndOptimizeImage({
      buffer,
      filename,
      folder: 'office-bazzar-blogs',
      maxWidth: 1200,
      maxHeight: 1200,
      autoRemoveBackground: false,
      maxSizeBytes: 350 * 1024,
    });

    if (processed.isCloudinary && processed.publicUrl.startsWith('https://')) {
      return {
        success: true,
        url: processed.publicUrl,
        name: processed.filename,
        size: `${processed.sizeKb} KB`,
        isTransparent: processed.isTransparent,
        isCloudinary: true,
        badgeText: processed.badgeText,
        message: 'Image uploaded to Cloudinary successfully.',
      };
    }
  } catch (err) {
    devWarn('[BlogMedia] Primary processor notice, attempting direct Cloudinary upload:', err);
  }

  // 2. Fallback path: Compress via Sharp if available and upload directly to Cloudinary (no read-only disk dependency)
  let cleanName = filename
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '-')
    .replace(/-+/g, '-');

  let finalBuffer = buffer;
  const isSvg = cleanName.endsWith('.svg');
  if (!isSvg) {
    try {
      const sharpModule = await import('sharp');
      const sharp = sharpModule.default || sharpModule;
      finalBuffer = await sharp(buffer)
        .rotate()
        .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 84, effort: 4 })
        .toBuffer();
      cleanName = cleanName.replace(/\.[^.]+$/, '.webp');
    } catch (e) {
      devWarn('[BlogMedia] Sharp compression skipped, uploading raw buffer to Cloudinary:', e);
      finalBuffer = buffer;
    }
  }

  try {
    const { uploadToCloudinaryDirect } = await import('@/lib/images/processor');
    const cloudinaryUrl = await uploadToCloudinaryDirect(finalBuffer, 'office-bazzar-blogs');
    if (cloudinaryUrl && cloudinaryUrl.startsWith('https://')) {
      const sizeKb = Math.max(1, Math.round(finalBuffer.length / 1024));
      return {
        success: true,
        url: cloudinaryUrl,
        name: cleanName,
        size: `${sizeKb} KB`,
        isTransparent: false,
        isCloudinary: true,
        badgeText: `Optimized WebP • ${sizeKb} KB • Live on Cloudinary`,
        message: 'Image uploaded to Cloudinary successfully.',
      };
    }
  } catch (cloudErr) {
    console.error('[BlogMedia] Direct Cloudinary upload failed:', cloudErr);
  }

  // 3. Only allow local public/ write when running on a writable local dev filesystem (never return broken 404 URLs on Vercel)
  const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!isServerless) {
    try {
      const blogDir = path.join(process.cwd(), 'public', 'images', 'blog');
      if (!fs.existsSync(blogDir)) {
        fs.mkdirSync(blogDir, { recursive: true });
      }
      const targetPath = path.join(blogDir, cleanName);
      fs.writeFileSync(targetPath, finalBuffer);
      const sizeKb = Math.max(1, Math.round(finalBuffer.length / 1024));
      return {
        success: true,
        url: `/images/blog/${cleanName}`,
        name: cleanName,
        size: `${sizeKb} KB`,
        isTransparent: false,
        isCloudinary: false,
        badgeText: `Optimized WebP • ${sizeKb} KB • Local Dev`,
        message: 'Image saved to local development storage.',
      };
    } catch (err) {
      devWarn('[BlogMedia] Local disk write failed:', err);
    }
  }

  return {
    success: false,
    url: '',
    isCloudinary: false,
    message:
      'Cloudinary upload failed. Please check CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET environment variables and retry.',
  };
}
