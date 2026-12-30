'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { generateBlogSchemaGraph } from '@/lib/blog-admin/schema-generator';
import { advanceImageFallbackOnElement, FALLBACK_PRODUCT_IMAGE } from '@/lib/utils/image';
import {
  LayoutDashboard,
  FileText,
  Plus,
  Image as ImageIcon,
  Settings,
  Tag as TagIcon,
  Trash2,
  Clock,
  Eye,
  Edit3,
  ExternalLink,
  Search,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  ChevronRight,
  ChevronDown,
  Menu,
  X,
  Upload,
  Globe,
  Heading2,
  Heading3,
  Bold,
  Italic,
  List,
  ListOrdered,
  Quote,
  Link as LinkIcon,
  Table as TableIcon,
  Save,
  RefreshCw,
  CheckCircle,
  HelpCircle,
  Grid,
  ListFilter,
  Calendar,
  Loader2,
} from 'lucide-react';
import { AdminBlogPost, MediaItem } from '@/lib/blog-admin/storage';

interface Props {
  initialPosts: AdminBlogPost[];
  username: string;
}

const DEFAULT_CATEGORIES = [
  'Housekeeping & Hygiene',
  'Office Stationery',
  'Workplace Procurement',
  'Printers & Technology',
  'Packaging Supplies',
  'Corporate Facility Management',
  'Procurement Advisory',
];

const VISUAL_PROSE_CLASSES =
  'blog-prose prose prose-slate max-w-none text-sm text-slate-800 leading-relaxed ' +
  '[&_h2]:text-xl sm:[&_h2]:text-2xl [&_h2]:font-bold [&_h2]:text-slate-900 [&_h2]:mt-6 [&_h2]:mb-2.5 [&_h2]:leading-snug ' +
  '[&_h3]:text-lg [&_h3]:font-semibold [&_h3]:text-slate-900 [&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:leading-snug ' +
  '[&_p]:mb-3 [&_p]:leading-relaxed ' +
  '[&_strong]:font-bold [&_strong]:text-slate-900 [&_b]:font-bold [&_b]:text-slate-900 ' +
  '[&_em]:italic [&_i]:italic ' +
  '[&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ul>li]:mb-1 ' +
  '[&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_ol>li]:mb-1 ' +
  '[&_blockquote]:border-l-4 [&_blockquote]:border-[#004b87] [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-slate-600 [&_blockquote]:my-3 ' +
  '[&_a[href]]:cursor-pointer ' +
  '[&_img]:rounded-xl [&_img]:border [&_img]:border-slate-200 [&_img]:my-3 [&_img]:max-w-full ' +
  '[&_table]:w-full [&_table]:border-collapse [&_table]:my-3 [&_th]:border [&_th]:border-slate-200 [&_th]:bg-slate-50 [&_th]:p-2 [&_th]:text-left [&_td]:border [&_td]:border-slate-200 [&_td]:p-2';

function escapeHtmlAttr(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function normalizeBlogLinkUrl(raw: string): { url: string; isExternal: boolean; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: '', isExternal: false, error: 'Please enter a URL.' };
  if (/^(?:javascript|data|vbscript):/i.test(trimmed)) {
    return { url: '', isExternal: false, error: 'Unsafe URL protocol is not allowed.' };
  }
  let normalized = trimmed;
  if (
    !normalized.startsWith('/') &&
    !normalized.startsWith('#') &&
    !/^(?:https?:|mailto:|tel:)/i.test(normalized)
  ) {
    normalized = `https://${normalized}`;
  }
  const isExternal =
    /^https?:\/\//i.test(normalized) &&
    !normalized.toLowerCase().includes('officebazzar.com');
  return { url: normalized, isExternal };
}

function sanitizeVisualHtml(html: string): string {
  if (!html) return '';
  let clean = html
    .replace(/<(script|style|iframe|object|embed|meta|link|title|head)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|style|iframe|object|embed|meta|link)[^>]*\/?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/\s(style|class|id|dir|lang|data-[a-z0-9_-]+)\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/href\s*=\s*(['"])\s*javascript:[^'"]*\1/gi, 'href="#"')
    .replace(/src\s*=\s*(['"])\s*javascript:[^'"]*\1/gi, '')
    .replace(/<\/?(span|font|o:p)[^>]*>/gi, '')
    .replace(/<h1(\s[^>]*)?>/gi, '<h2>')
    .replace(/<\/h1>/gi, '</h2>')
    .replace(/<b(\s[^>]*)?>/gi, '<strong>')
    .replace(/<\/b>/gi, '</strong>')
    .replace(/<i(\s[^>]*)?>/gi, '<em>')
    .replace(/<\/i>/gi, '</em>');

  // Normalize links: preserve href, enforce target/rel on external links, keep internal links clean
  clean = clean.replace(/<a\s+([^>]*href\s*=\s*['"]([^'"]+)['"][^>]*)>/gi, (_m, _attrs, href) => {
    const normalized = normalizeBlogLinkUrl(href);
    if (!normalized.url) return '<a href="#">';
    const cleanHref = escapeHtmlAttr(normalized.url);
    return normalized.isExternal
      ? `<a href="${cleanHref}" target="_blank" rel="noopener noreferrer">`
      : `<a href="${cleanHref}">`;
  });

  return clean.trim();
}

function formatInlineMarkdown(text: string): string {
  let out = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  out = out.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) => {
    if (/^javascript:/i.test(url)) return '';
    return `<img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(alt)}" />`;
  });

  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) => {
    if (/^javascript:/i.test(url)) return label;
    const isExternal = /^https?:\/\//i.test(url) && !url.toLowerCase().includes('officebazzar.com');
    const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `<a href="${escapeHtmlAttr(url)}"${attrs}>${label}</a>`;
  });

  out = out.replace(/(^|[\s(>])(https?:\/\/[^\s<)]+)/g, (_m, lead, url) => {
    const cleanUrl = url.replace(/[.,;!?]+$/, '');
    const trailing = url.slice(cleanUrl.length);
    const isExternal = !cleanUrl.toLowerCase().includes('officebazzar.com');
    const attrs = isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    return `${lead}<a href="${escapeHtmlAttr(cleanUrl)}"${attrs}>${cleanUrl}</a>${trailing}`;
  });

  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

function contentToVisualHtml(input: string): string {
  if (!input || !input.trim()) return '';
  const trimmed = input.trim();

  if (/<\/?(h[1-6]|p|ul|ol|li|strong|em|b|i|a|blockquote|img|table|div|br)\b/i.test(trimmed)) {
    return sanitizeVisualHtml(trimmed);
  }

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

    const h3 = line.match(/^###\s+(.+)$/);
    if (h3) {
      closeLists();
      htmlParts.push(`<h3>${formatInlineMarkdown(h3[1])}</h3>`);
      continue;
    }

    const h2 = line.match(/^##\s+(.+)$/);
    if (h2) {
      closeLists();
      htmlParts.push(`<h2>${formatInlineMarkdown(h2[1])}</h2>`);
      continue;
    }

    const h1 = line.match(/^#\s+(.+)$/);
    if (h1) {
      closeLists();
      htmlParts.push(`<h2>${formatInlineMarkdown(h1[1])}</h2>`);
      continue;
    }

    const ul = line.match(/^[-*•]\s+(.+)$/);
    if (ul) {
      if (inOl) {
        htmlParts.push('</ol>');
        inOl = false;
      }
      if (!inUl) {
        htmlParts.push('<ul>');
        inUl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(ul[1])}</li>`);
      continue;
    }

    const ol = line.match(/^\d+[.)]\s+(.+)$/);
    if (ol) {
      if (inUl) {
        htmlParts.push('</ul>');
        inUl = false;
      }
      if (!inOl) {
        htmlParts.push('<ol>');
        inOl = true;
      }
      htmlParts.push(`<li>${formatInlineMarkdown(ol[1])}</li>`);
      continue;
    }

    const quote = line.match(/^>\s+(.+)$/);
    if (quote) {
      closeLists();
      htmlParts.push(`<blockquote><p>${formatInlineMarkdown(quote[1])}</p></blockquote>`);
      continue;
    }

    closeLists();
    htmlParts.push(`<p>${formatInlineMarkdown(line)}</p>`);
  }

  closeLists();
  return sanitizeVisualHtml(htmlParts.join('\n'));
}

export default function BlogAdminDashboardClient({ initialPosts, username }: Props) {
  const router = useRouter();
  const [posts, setPosts] = useState<AdminBlogPost[]>(initialPosts);
  const [currentView, setCurrentView] = useState<
    'dashboard' | 'posts' | 'editor' | 'media' | 'categories' | 'tags' | 'seo-manager' | 'settings'
  >('dashboard');

  // Sub-navigation & Sidebar state
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [postsSubmenuOpen, setPostsSubmenuOpen] = useState(true);

  // Filter & Search states
  const [postStatusTab, setPostStatusTab] = useState<'all' | 'published' | 'scheduled' | 'draft' | 'trash'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');

  // Categories & Tags local state
  const [categoriesList, setCategoriesList] = useState<string[]>(DEFAULT_CATEGORIES);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [newTagName, setNewTagName] = useState('');

  // Media Library state
  const [mediaItems, setMediaItems] = useState<MediaItem[]>([]);
  const [_mediaLoading, setMediaLoading] = useState(false);
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaViewMode, setMediaViewMode] = useState<'grid' | 'list'>('grid');
  const [mediaPickerOpen, setMediaPickerOpen] = useState(false);
  const [mediaPickerTarget, setMediaPickerTarget] = useState<'featured' | 'content'>('featured');
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [mediaUploadFeedback, setMediaUploadFeedback] = useState<{
    type: 'info' | 'success' | 'error';
    message: string;
  } | null>(null);

  // Editor form state (Featured image is empty by default; manual selection only)
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [formData, setFormData] = useState<AdminBlogPost>({
    slug: '',
    title: '',
    status: 'draft',
    publishedDate: new Date().toISOString().split('T')[0],
    scheduledDate: '',
    author: 'Office Bazzar Team',
    category: 'Housekeeping & Hygiene',
    tags: ['Procurement', 'Office Supplies'],
    featuredImage: '',
    imageAlt: '',
    excerpt: '',
    seoTitle: '',
    seoDescription: '',
    focusKeyword: '',
    secondaryKeywords: '',
    canonicalUrl: '',
    ogTitle: '',
    ogDescription: '',
    ogImage: '',
    indexRobots: true,
    content: '',
  });

  const [tagInput, setTagInput] = useState('');
  const [editorActiveTab, setEditorActiveTab] = useState<'visual' | 'code'>('visual');
  const visualEditorRef = useRef<HTMLDivElement>(null);
  const isInternalVisualUpdateRef = useRef(false);
  const [editorDevicePreview, setEditorDevicePreview] = useState<'desktop' | 'mobile'>('desktop');
  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Modals state
  const [deleteModalSlug, setDeleteModalSlug] = useState<string | null>(null);
  const [previewModalPost, setPreviewModalPost] = useState<AdminBlogPost | null>(null);
  const [trashingSlug, setTrashingSlug] = useState<string | null>(null);
  const [deletingSlug, setDeletingSlug] = useState<string | null>(null);
  const [restoringSlug, setRestoringSlug] = useState<string | null>(null);

  // Inline Link Editor state (preserves selection range across toolbar click)
  const [linkPopoverOpen, setLinkPopoverOpen] = useState(false);
  const [linkUrlInput, setLinkUrlInput] = useState('');
  const [linkTextInput, setLinkTextInput] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [editingExistingLink, setEditingExistingLink] = useState(false);
  const savedVisualRangeRef = useRef<Range | null>(null);
  const savedAnchorElRef = useRef<HTMLAnchorElement | null>(null);
  const savedCodeSelectionRef = useRef<{ start: number; end: number } | null>(null);

  // Quick Draft state on Dashboard
  const [quickDraftTitle, setQuickDraftTitle] = useState('');
  const [quickDraftContent, setQuickDraftContent] = useState('');
  const [quickDraftSaving, setQuickDraftSaving] = useState(false);

  // Real-time authoritative refresh of all posts from server database
  const fetchPosts = async () => {
    try {
      const res = await fetch(`/api/blog-admin/posts?_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.posts)) {
          setPosts(data.posts);
        }
      }
    } catch (e) {
      console.error('Failed to refresh posts:', e);
    }
  };

  // Load Media Library
  const loadMedia = async () => {
    setMediaLoading(true);
    try {
      const res = await fetch('/api/blog-admin/media');
      if (res.ok) {
        const data = await res.json();
        setMediaItems(data.media || []);
      }
    } catch (e) {
      console.error('Failed to load media:', e);
    } finally {
      setMediaLoading(false);
    }
  };

  useEffect(() => {
    loadMedia();
  }, []);

  // Post counts by status - Derived strictly from actual content
  const counts = useMemo(() => {
    const published = posts.filter((p) => p.status === 'published').length;
    const scheduled = posts.filter((p) => p.status === 'scheduled').length;
    const drafts = posts.filter((p) => p.status === 'draft').length;
    const trash = posts.filter((p) => p.status === 'trash').length;
    const total = published + scheduled + drafts + trash;
    return {
      all: posts.filter((p) => p.status !== 'trash').length,
      published,
      scheduled,
      drafts,
      trash,
      total,
    };
  }, [posts]);

  // Derived real category and tag metrics from actual non-trashed articles
  const categoriesCount = useMemo(() => {
    const unique = new Set(
      posts
        .filter((p) => p.status !== 'trash')
        .map((p) => p.category?.trim())
        .filter(Boolean)
    );
    return unique.size;
  }, [posts]);

  const tagsCount = useMemo(() => {
    const unique = new Set<string>();
    posts
      .filter((p) => p.status !== 'trash')
      .forEach((p) => {
        (p.tags || []).forEach((t) => {
          if (t && t.trim()) unique.add(t.trim());
        });
      });
    return unique.size;
  }, [posts]);

  // Filtered posts for Table View
  const filteredPosts = useMemo(() => {
    return posts.filter((post) => {
      // Status filter
      if (postStatusTab === 'all' && post.status === 'trash') return false;
      if (postStatusTab === 'published' && post.status !== 'published') return false;
      if (postStatusTab === 'scheduled' && post.status !== 'scheduled') return false;
      if (postStatusTab === 'draft' && post.status !== 'draft') return false;
      if (postStatusTab === 'trash' && post.status !== 'trash') return false;

      // Category filter
      if (categoryFilter !== 'ALL' && post.category !== categoryFilter) return false;

      // Search filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchTitle = post.title.toLowerCase().includes(q);
        const matchSlug = post.slug.toLowerCase().includes(q);
        const matchExcerpt = post.excerpt.toLowerCase().includes(q);
        if (!matchTitle && !matchSlug && !matchExcerpt) return false;
      }

      return true;
    });
  }, [posts, postStatusTab, categoryFilter, searchQuery]);

  // Real Editorial Health Audit (Factual counts, no arbitrary scores)
  const auditData = useMemo(() => {
    const active = posts.filter((p) => p.status !== 'trash');
    let missingAlt = 0;
    let missingMeta = 0;
    let titleLengthIssues = 0;

    active.forEach((p) => {
      if (!p.imageAlt || !p.imageAlt.trim()) missingAlt++;
      const desc = p.seoDescription || p.excerpt;
      if (!desc || desc.length < 50) missingMeta++;
      const title = p.seoTitle || p.title;
      if (title.length < 35 || title.length > 65) titleLengthIssues++;
    });

    return {
      missingAlt,
      missingMeta,
      titleLengthIssues,
      totalActive: active.length,
    };
  }, [posts]);

  // Open New Post Editor (Featured image empty by default)
  const handleNewPost = () => {
    setEditingSlug(null);
    setFormData({
      slug: '',
      title: '',
      status: 'draft',
      publishedDate: new Date().toISOString().split('T')[0],
      scheduledDate: '',
      author: 'Office Bazzar Team',
      category: categoriesList[0] || 'Housekeeping & Hygiene',
      tags: ['Procurement', 'Office Supplies'],
      featuredImage: '', // Manual only
      imageAlt: '',
      excerpt: '',
      seoTitle: '',
      seoDescription: '',
      focusKeyword: '',
      secondaryKeywords: '',
      canonicalUrl: '',
      ogTitle: '',
      ogDescription: '',
      ogImage: '',
      indexRobots: true,
      content: '',
    });
    setTagInput('Procurement, Office Supplies');
    setSaveMessage(null);
    setEditorActiveTab('visual');
    setCurrentView('editor');
    setMobileMenuOpen(false);
  };

  // Open Edit Post Editor
  const handleEditPost = (post: AdminBlogPost) => {
    setEditingSlug(post.slug);
    setFormData({ ...post, content: contentToVisualHtml(post.content || '') });
    setTagInput((post.tags || []).join(', '));
    setSaveMessage(null);
    setEditorActiveTab('visual');
    setCurrentView('editor');
    setMobileMenuOpen(false);
  };

  // Duplicate Post action
  const handleDuplicatePost = async (post: AdminBlogPost) => {
    try {
      const res = await fetch(`/api/blog-admin/posts/${post.slug}/duplicate`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        await fetchPosts();
        setSaveMessage({ type: 'success', text: `Post duplicated: ${data.post.title}` });
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Move to Trash action (optimistic UI update + resilient dual persistence)
  const handleMoveToTrash = async (post: AdminBlogPost) => {
    setTrashingSlug(post.slug);
    const prevPosts = [...posts];
    const prevStatus = post.status !== 'trash' ? post.status : 'published';

    // Optimistic UI state update
    setPosts((prev) =>
      prev.map((p) =>
        p.slug === post.slug
          ? {
              ...p,
              previousStatus: prevStatus,
              status: 'trash' as const,
            }
          : p
      )
    );

    const updated: AdminBlogPost = {
      ...post,
      previousStatus: prevStatus,
      status: 'trash',
    };

    try {
      const res = await fetch(`/api/blog-admin/posts/${encodeURIComponent(post.slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'trash', previousStatus: prevStatus }),
      });
      if (!res.ok) {
        const fallbackRes = await fetch('/api/blog-admin/posts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
        if (!fallbackRes.ok) {
          const data = await fallbackRes.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to move to trash.');
        }
      }
      await fetchPosts();
      try {
        router.refresh();
      } catch {}
    } catch (e: unknown) {
      setPosts(prevPosts);
      alert(e instanceof Error ? e.message : 'Failed to move to trash.');
    } finally {
      setTrashingSlug(null);
    }
  };

  // Restore from Trash action (optimistic UI update + resilient restore)
  const handleRestoreFromTrash = async (post: AdminBlogPost) => {
    setRestoringSlug(post.slug);
    const targetStatus = post.previousStatus || 'published';
    const prevPosts = [...posts];

    // Optimistic UI state update
    setPosts((prev) =>
      prev.map((p) =>
        p.slug === post.slug
          ? {
              ...p,
              status: targetStatus,
              previousStatus: undefined,
            }
          : p
      )
    );

    const updated: AdminBlogPost = {
      ...post,
      status: targetStatus,
    };
    delete updated.previousStatus;

    try {
      const res = await fetch(`/api/blog-admin/posts/${encodeURIComponent(post.slug)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: targetStatus }),
      });
      if (!res.ok) {
        const fallbackRes = await fetch('/api/blog-admin/posts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
        if (!fallbackRes.ok) {
          const data = await fallbackRes.json().catch(() => ({}));
          throw new Error(data.error || 'Failed to restore post.');
        }
      }
      await fetchPosts();
      try {
        router.refresh();
      } catch {}
    } catch (e: unknown) {
      setPosts(prevPosts);
      alert(e instanceof Error ? e.message : 'Failed to restore post.');
    } finally {
      setRestoringSlug(null);
    }
  };

  // Delete Confirm (Optimistic removal + strict server verification)
  const handleDeleteConfirm = async () => {
    if (!deleteModalSlug) return;
    const slugToDelete = deleteModalSlug;
    setDeletingSlug(slugToDelete);
    const prevPosts = [...posts];

    // Optimistically remove from UI
    setPosts((prev) => prev.filter((p) => p.slug !== slugToDelete));

    try {
      const res = await fetch(`/api/blog-admin/posts/${encodeURIComponent(slugToDelete)}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || data.message || 'Delete operation failed on server.');
      }
      setDeleteModalSlug(null);
      await fetchPosts();
      try {
        router.refresh();
      } catch {}
      if (currentView === 'editor' && editingSlug === slugToDelete) {
        setCurrentView('posts');
      }
    } catch (err: unknown) {
      setPosts(prevPosts);
      alert(err instanceof Error ? err.message : 'Delete operation failed on server.');
    } finally {
      setDeletingSlug(null);
    }
  };

  // Auto-generate slug from title
  const handleTitleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const title = e.target.value;
    const updates: Partial<AdminBlogPost> = { title };
    if (!editingSlug) {
      const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      updates.slug = slug;
      updates.canonicalUrl = `https://www.officebazzar.com/blog/${slug}`;
    }
    setFormData((prev) => ({ ...prev, ...updates }));
  };

  // Duplicate slug check
  const isDuplicateSlug = useMemo(() => {
    if (!formData.slug.trim()) return false;
    return posts.some(
      (p) => p.slug.toLowerCase() === formData.slug.trim().toLowerCase() && p.slug !== editingSlug
    );
  }, [posts, formData.slug, editingSlug]);

  // Keep Visual contentEditable canvas synced when switching tabs or loading a post
  useEffect(() => {
    if (currentView !== 'editor' || editorActiveTab !== 'visual') return;
    if (isInternalVisualUpdateRef.current) {
      isInternalVisualUpdateRef.current = false;
      return;
    }
    const el = visualEditorRef.current;
    if (!el) return;
    const targetHtml = contentToVisualHtml(formData.content || '');
    if (el.innerHTML !== targetHtml) {
      el.innerHTML = targetHtml;
    }
  }, [currentView, editorActiveTab, editingSlug, formData.content]);

  const syncVisualToState = () => {
    const el = visualEditorRef.current;
    if (!el) return;
    isInternalVisualUpdateRef.current = true;
    const clean = sanitizeVisualHtml(el.innerHTML);
    setFormData((prev) => ({ ...prev, content: clean }));
  };

  const insertHtmlAtVisualCaret = (html: string) => {
    const el = visualEditorRef.current;
    if (!el) return;
    el.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      if (typeof document.execCommand === 'function') {
        document.execCommand('insertHTML', false, html);
      } else {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const frag = range.createContextualFragment(html);
        range.insertNode(frag);
      }
    } else {
      el.innerHTML = `${el.innerHTML}${html}`;
    }
    syncVisualToState();
  };

  // Smart paste handler: uploads clipboard images to Cloudinary OR converts rich HTML/Markdown/URLs into clean semantic HTML
  const handleVisualPaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (items && items.length > 0) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item && item.type && item.type.startsWith('image/')) {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            e.preventDefault();
            void uploadBlogImageFile(pastedFile, 'editor');
            return;
          }
        }
      }
    }

    e.preventDefault();
    const htmlData = e.clipboardData.getData('text/html');
    const plainData = e.clipboardData.getData('text/plain');

    let cleanHtml = '';
    if (htmlData && /<(h[1-6]|ul|ol|li|strong|b|em|i|a|blockquote|table|p)\b/i.test(htmlData)) {
      cleanHtml = sanitizeVisualHtml(htmlData);
    } else if (plainData) {
      cleanHtml = contentToVisualHtml(plainData);
    }

    if (cleanHtml) {
      insertHtmlAtVisualCaret(cleanHtml);
    }
  };

  // Insert syntax helper for Code / Text mode
  const insertCodeSnippet = (prefix: string, suffix = '') => {
    const textarea = document.getElementById('blog-content-textarea') as HTMLTextAreaElement;
    if (!textarea) {
      setFormData((prev) => ({ ...prev, content: `${prev.content}${prefix}${suffix}` }));
      return;
    }
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;
    const selected = text.substring(start, end) || 'Sample text';
    const replacement = prefix + selected + suffix;
    const newContent = text.substring(0, start) + replacement + text.substring(end);
    setFormData((prev) => ({ ...prev, content: newContent }));
    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
    }, 50);
  };

  const insertImageInEditor = (url: string, alt: string) => {
    const imgHtml = `<p><img src="${escapeHtmlAttr(url)}" alt="${escapeHtmlAttr(alt)}" /></p>`;
    if (editorActiveTab === 'visual') {
      insertHtmlAtVisualCaret(imgHtml);
    } else {
      insertCodeSnippet(imgHtml, '');
    }
  };

  const openLinkEditor = () => {
    setLinkError(null);
    if (editorActiveTab === 'code') {
      const textarea = document.getElementById('blog-content-textarea') as HTMLTextAreaElement | null;
      if (textarea) {
        const start = textarea.selectionStart ?? 0;
        const end = textarea.selectionEnd ?? start;
        savedCodeSelectionRef.current = { start, end };
        setLinkTextInput(textarea.value.substring(start, end));
      } else {
        savedCodeSelectionRef.current = null;
        setLinkTextInput('');
      }
      savedVisualRangeRef.current = null;
      savedAnchorElRef.current = null;
      setEditingExistingLink(false);
      setLinkUrlInput('');
      setLinkPopoverOpen(true);
      return;
    }

    const el = visualEditorRef.current;
    const sel = typeof window !== 'undefined' ? window.getSelection() : null;
    let anchorEl: HTMLAnchorElement | null = null;
    let selectedText = '';

    if (el && sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0).cloneRange();
      savedVisualRangeRef.current = range;
      selectedText = sel.toString();

      let node: Node | null = range.commonAncestorContainer;
      while (node && node !== el) {
        if (node.nodeType === Node.ELEMENT_NODE && (node as HTMLElement).tagName === 'A') {
          anchorEl = node as HTMLAnchorElement;
          break;
        }
        node = node.parentNode;
      }
    } else {
      savedVisualRangeRef.current = null;
    }

    savedAnchorElRef.current = anchorEl;
    setEditingExistingLink(Boolean(anchorEl));
    setLinkUrlInput(anchorEl ? anchorEl.getAttribute('href') || '' : '');
    setLinkTextInput(selectedText || (anchorEl ? anchorEl.textContent || '' : ''));
    setLinkPopoverOpen(true);
  };

  const applyInlineLink = () => {
    const normalized = normalizeBlogLinkUrl(linkUrlInput);
    if (normalized.error || !normalized.url) {
      setLinkError(normalized.error || 'Please enter a valid URL.');
      return;
    }

    const attrs = normalized.isExternal ? ' target="_blank" rel="noopener noreferrer"' : '';
    const displayLabel = linkTextInput.trim() || normalized.url;

    if (editorActiveTab === 'code') {
      const textarea = document.getElementById('blog-content-textarea') as HTMLTextAreaElement | null;
      const saved = savedCodeSelectionRef.current;
      const anchorHtml = `<a href="${escapeHtmlAttr(normalized.url)}"${attrs}>${escapeHtmlAttr(displayLabel)}</a>`;
      if (textarea && saved) {
        const text = textarea.value;
        const nextContent = text.substring(0, saved.start) + anchorHtml + text.substring(saved.end);
        setFormData((prev) => ({ ...prev, content: nextContent }));
        setTimeout(() => {
          textarea.focus();
          const caret = saved.start + anchorHtml.length;
          textarea.setSelectionRange(caret, caret);
        }, 30);
      } else {
        setFormData((prev) => ({ ...prev, content: `${prev.content}${anchorHtml}` }));
      }
      setLinkPopoverOpen(false);
      setLinkError(null);
      return;
    }

    const el = visualEditorRef.current;
    if (!el) return;

    const existingAnchor = savedAnchorElRef.current;
    if (existingAnchor && el.contains(existingAnchor)) {
      existingAnchor.setAttribute('href', normalized.url);
      if (normalized.isExternal) {
        existingAnchor.setAttribute('target', '_blank');
        existingAnchor.setAttribute('rel', 'noopener noreferrer');
      } else {
        existingAnchor.removeAttribute('target');
        existingAnchor.removeAttribute('rel');
      }
      if (linkTextInput.trim()) {
        existingAnchor.textContent = displayLabel;
      }
      syncVisualToState();
      setLinkPopoverOpen(false);
      setLinkError(null);
      return;
    }

    const anchor = document.createElement('a');
    anchor.setAttribute('href', normalized.url);
    if (normalized.isExternal) {
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
    }
    anchor.textContent = displayLabel;

    el.focus();
    const sel = window.getSelection();
    const savedRange = savedVisualRangeRef.current;

    if (savedRange && el.contains(savedRange.commonAncestorContainer)) {
      savedRange.deleteContents();
      savedRange.insertNode(anchor);
      const afterRange = document.createRange();
      afterRange.setStartAfter(anchor);
      afterRange.collapse(true);
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(afterRange);
      }
    } else {
      const p = document.createElement('p');
      p.appendChild(anchor);
      el.appendChild(p);
    }

    syncVisualToState();
    setLinkPopoverOpen(false);
    setLinkError(null);
  };

  const removeInlineLink = () => {
    const el = visualEditorRef.current;
    const existingAnchor = savedAnchorElRef.current;
    if (el && existingAnchor && el.contains(existingAnchor)) {
      const textNode = document.createTextNode(existingAnchor.textContent || '');
      existingAnchor.parentNode?.replaceChild(textNode, existingAnchor);
      syncVisualToState();
    }
    savedAnchorElRef.current = null;
    setEditingExistingLink(false);
    setLinkPopoverOpen(false);
    setLinkError(null);
  };

  // Unified WordPress-style formatting toolbar handler (works in both Visual and Code / Text modes)
  const applyEditorFormat = (
    action: 'h2' | 'h3' | 'bold' | 'italic' | 'ul' | 'ol' | 'quote' | 'link' | 'table'
  ) => {
    if (action === 'link') {
      openLinkEditor();
      return;
    }

    if (editorActiveTab === 'code') {
      switch (action) {
        case 'h2':
          insertCodeSnippet('<h2>', '</h2>\n');
          return;
        case 'h3':
          insertCodeSnippet('<h3>', '</h3>\n');
          return;
        case 'bold':
          insertCodeSnippet('<strong>', '</strong>');
          return;
        case 'italic':
          insertCodeSnippet('<em>', '</em>');
          return;
        case 'ul':
          insertCodeSnippet('<ul>\n  <li>', '</li>\n</ul>\n');
          return;
        case 'ol':
          insertCodeSnippet('<ol>\n  <li>', '</li>\n</ol>\n');
          return;
        case 'quote':
          insertCodeSnippet('<blockquote><p>', '</p></blockquote>\n');
          return;
        case 'table':
          insertCodeSnippet(
            '<table>\n  <thead><tr><th>Item</th><th>Description</th><th>Specification</th></tr></thead>\n  <tbody><tr><td>Product A</td><td>Heavy Duty</td><td>High Grade</td></tr></tbody>\n</table>\n',
            ''
          );
          return;
      }
    }

    // Visual Mode direct formatting
    const el = visualEditorRef.current;
    if (!el) return;
    el.focus();

    switch (action) {
      case 'h2':
        document.execCommand('formatBlock', false, '<h2>');
        syncVisualToState();
        break;
      case 'h3':
        document.execCommand('formatBlock', false, '<h3>');
        syncVisualToState();
        break;
      case 'bold':
        document.execCommand('bold', false);
        syncVisualToState();
        break;
      case 'italic':
        document.execCommand('italic', false);
        syncVisualToState();
        break;
      case 'ul':
        document.execCommand('insertUnorderedList', false);
        syncVisualToState();
        break;
      case 'ol':
        document.execCommand('insertOrderedList', false);
        syncVisualToState();
        break;
      case 'quote':
        document.execCommand('formatBlock', false, '<blockquote>');
        syncVisualToState();
        break;
      case 'table':
        insertHtmlAtVisualCaret(
          '<table><thead><tr><th>Item</th><th>Description</th><th>Specification</th></tr></thead><tbody><tr><td>Product A</td><td>Heavy Duty</td><td>High Grade</td></tr></tbody></table><p><br/></p>'
        );
        break;
    }
  };

  // Save / Publish / Schedule / Trash
  const handleSave = async (overrideStatus?: 'published' | 'draft' | 'scheduled' | 'trash') => {
    if (!formData.title.trim()) {
      setSaveMessage({ type: 'error', text: 'Article title is required.' });
      return;
    }
    if (!formData.slug.trim()) {
      setSaveMessage({ type: 'error', text: 'URL slug is required.' });
      return;
    }
    if (isDuplicateSlug) {
      setSaveMessage({ type: 'error', text: 'URL slug is already taken. Please enter a unique slug.' });
      return;
    }

    const trimmedFeaturedImage = (formData.featuredImage || '').trim();
    if (/^(?:blob:|data:)/i.test(trimmedFeaturedImage)) {
      setSaveMessage({
        type: 'error',
        text: 'Temporary blob: or inline data: image URIs are not allowed. Paste a live https:// (Cloudinary) URL or upload the image.',
      });
      return;
    }
    if (trimmedFeaturedImage && !/^https?:\/\//i.test(trimmedFeaturedImage) && !trimmedFeaturedImage.startsWith('/')) {
      setSaveMessage({
        type: 'error',
        text: 'Featured image URL must start with https:// (e.g. https://res.cloudinary.com/...) or /.',
      });
      return;
    }

    setIsSaving(true);
    setSaveMessage(null);

    const targetStatus = overrideStatus || formData.status;
    const postPayload: AdminBlogPost = {
      ...formData,
      featuredImage: trimmedFeaturedImage,
      ogImage: (formData.ogImage || '').trim(),
      status: targetStatus,
      tags: tagInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    };

    try {
      const res = await fetch('/api/blog-admin/posts', {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(postPayload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save post.');
      }

      setSaveMessage({
        type: 'success',
        text:
          targetStatus === 'published'
            ? 'Post published live successfully.'
            : targetStatus === 'scheduled'
            ? 'Post scheduled for publication.'
            : 'Post saved as draft.',
      });

      // Update state
      setPosts((prev) => {
        const idx = prev.findIndex((p) => p.slug === postPayload.slug);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = postPayload;
          return next;
        }
        return [postPayload, ...prev];
      });

      setFormData(postPayload);
      setEditingSlug(postPayload.slug);
      await fetchPosts();
      try {
        router.refresh();
      } catch {}
    } catch (err) {
      setSaveMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error saving article.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Quick Draft from Dashboard (Featured image empty by default)
  const handleQuickDraftSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickDraftTitle.trim()) return;

    setQuickDraftSaving(true);
    const slug = quickDraftTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

    const newPost: AdminBlogPost = {
      slug: slug || `draft-${Date.now()}`,
      title: quickDraftTitle,
      status: 'draft',
      publishedDate: new Date().toISOString().split('T')[0],
      author: 'Office Bazzar Team',
      category: categoriesList[0] || 'Housekeeping & Hygiene',
      tags: ['Draft'],
      featuredImage: '', // No automatic image
      imageAlt: '',
      excerpt: quickDraftContent.slice(0, 140),
      canonicalUrl: `https://www.officebazzar.com/blog/${slug}`,
      content: quickDraftContent,
    };

    try {
      const res = await fetch('/api/blog-admin/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newPost),
      });
      if (res.ok) {
        await fetchPosts();
        try {
          router.refresh();
        } catch {}
        setQuickDraftTitle('');
        setQuickDraftContent('');
      }
    } catch (e) {
      console.error(e);
    } finally {
      setQuickDraftSaving(false);
    }
  };

  // Client-side HTML5 canvas compression: max 1200px width, WebP ~0.85 quality (<350KB target)
  const compressBlogImageFile = async (file: File): Promise<File> => {
    if (typeof window === 'undefined' || !file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      return file;
    }

    try {
      const objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new window.Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = objectUrl;
      });
      URL.revokeObjectURL(objectUrl);

      const maxWidth = 1200;
      const scale = img.naturalWidth > maxWidth ? maxWidth / img.naturalWidth : 1;
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return file;
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      const targetMaxBytes = 350 * 1024;
      const qualities = [0.85, 0.74, 0.62, 0.5];
      let bestBlob: Blob | null = null;

      for (const q of qualities) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/webp', q)
        );
        if (blob) {
          bestBlob = blob;
          if (blob.size <= targetMaxBytes) break;
        }
      }

      if (!bestBlob) return file;
      const baseName = (file.name || `pasted-image-${Date.now()}`).replace(/\.[^/.]+$/, '');
      return new File([bestBlob], `${baseName}.webp`, { type: 'image/webp' });
    } catch {
      return file;
    }
  };

  // Unified Blog Image Upload handler (supports file pick, drag-and-drop, and Ctrl+V clipboard paste)
  const uploadBlogImageFile = async (
    rawFile: File,
    target: 'featured' | 'editor' | 'library'
  ) => {
    setUploadingMedia(true);
    setMediaUploadFeedback({
      type: 'info',
      message: 'Compressing to WebP & uploading to Cloudinary...',
    });

    try {
      const compressedFile = await compressBlogImageFile(rawFile);
      const body = new FormData();
      body.append('file', compressedFile);

      const res = await fetch('/api/blog-admin/media', {
        method: 'POST',
        body,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.url) {
        const errMsg = data?.error || data?.message || `Upload failed (HTTP ${res.status}).`;
        setMediaUploadFeedback({ type: 'error', message: errMsg });
        return;
      }

      const altText =
        formData.title?.trim() ||
        rawFile.name.replace(/\.[^/.]+$/, '').replace(/[-_]+/g, ' ').trim() ||
        'Blog image';

      if (target === 'featured') {
        setFormData((prev) => ({
          ...prev,
          featuredImage: data.url,
          imageAlt: prev.imageAlt || altText,
        }));
      } else if (target === 'editor') {
        insertImageInEditor(data.url, altText);
      }

      setMediaUploadFeedback({
        type: 'success',
        message: data.badgeText || `Uploaded to Cloudinary (${data.size || 'WebP'}).`,
      });
      await loadMedia();
      if (mediaPickerOpen) {
        setMediaPickerOpen(false);
      }
    } catch (err) {
      console.error('Upload error:', err);
      setMediaUploadFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Network error while uploading image.',
      });
    } finally {
      setUploadingMedia(false);
    }
  };

  const handleFileUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    explicitTarget?: 'featured' | 'editor' | 'library'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const resolvedTarget =
      explicitTarget ||
      (mediaPickerOpen ? (mediaPickerTarget === 'featured' ? 'featured' : 'editor') : 'library');
    await uploadBlogImageFile(file, resolvedTarget);
  };

  const handleFeaturedImagePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    const items = e.clipboardData?.items;
    if (items) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item && item.type && item.type.startsWith('image/')) {
          const pastedFile = item.getAsFile();
          if (pastedFile) {
            e.preventDefault();
            void uploadBlogImageFile(pastedFile, 'featured');
            return;
          }
        }
      }
    }
    const pastedText = e.clipboardData?.getData('text/plain')?.trim() || '';
    if (/^(?:blob:|data:)/i.test(pastedText)) {
      e.preventDefault();
      setMediaUploadFeedback({
        type: 'error',
        message: 'Temporary blob: or inline data: URIs are not allowed. Paste a live https:// (Cloudinary) URL.',
      });
      return;
    }
    if (/^https?:\/\//i.test(pastedText)) {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl && (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA')) return;
      e.preventDefault();
      setFormData((prev) => ({
        ...prev,
        featuredImage: pastedText.replace(/^http:\/\//i, 'https://'),
      }));
      setMediaUploadFeedback({
        type: 'success',
        message: 'Direct image URL applied.',
      });
    }
  };

  const handleFeaturedImageDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const droppedFile = e.dataTransfer?.files?.[0];
    if (droppedFile && droppedFile.type.startsWith('image/')) {
      void uploadBlogImageFile(droppedFile, 'featured');
    }
  };

  // Logout handler
  const handleLogout = async () => {
    await fetch('/api/blog-admin/logout', { method: 'POST' });
    window.location.reload();
  };

  // SEO Calculation values
  const displaySeoTitle = formData.seoTitle || `${formData.title} | OfficeBazzar`;
  const displaySeoDesc = formData.seoDescription || formData.excerpt;
  const titleLen = displaySeoTitle.length;
  const descLen = displaySeoDesc.length;

  // Read-only auto-detected Schema Markup (@graph) preview
  const [showSchemaJson, setShowSchemaJson] = useState(false);
  const autoSchemaPreview = useMemo(
    () =>
      generateBlogSchemaGraph({
        slug: formData.slug || 'article-slug',
        title: formData.title || 'Untitled Article',
        excerpt: formData.excerpt,
        category: formData.category,
        tags: formData.tags,
        author: formData.author,
        featuredImage: formData.featuredImage,
        ogImage: formData.ogImage,
        publishedDate: formData.publishedDate,
        seoDescription: formData.seoDescription,
        focusKeyword: formData.focusKeyword,
        secondaryKeywords: formData.secondaryKeywords,
        canonicalUrl: formData.canonicalUrl,
        content: formData.content,
      }),
    [
      formData.slug,
      formData.title,
      formData.excerpt,
      formData.category,
      formData.tags,
      formData.author,
      formData.featuredImage,
      formData.ogImage,
      formData.publishedDate,
      formData.seoDescription,
      formData.focusKeyword,
      formData.secondaryKeywords,
      formData.canonicalUrl,
      formData.content,
    ]
  );

  return (
    <div data-admin="blog-admin" className="min-h-screen bg-[#f0f2f5] text-slate-800 flex flex-col font-sans">
      {/* ===================== TOP ADMIN BAR ===================== */}
      <header className="sticky top-0 z-40 bg-[#004b87] text-white h-12 flex items-center justify-between px-3 sm:px-4 shadow-sm select-none border-b border-[#0a355c]">
        {/* Left: Brand & Mobile Toggle */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden p-1.5 text-blue-100 hover:text-white rounded-lg hover:bg-white/10"
            aria-label="Toggle menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setCurrentView('dashboard');
              setMobileMenuOpen(false);
            }}
            className="flex items-center gap-2 cursor-pointer hover:opacity-90 transition-opacity focus:outline-none"
            title="Blog Admin Dashboard Home"
            aria-label="Blog Admin Dashboard Home"
          >
            <span className="w-7 h-7 rounded-lg bg-white/10 flex items-center justify-center font-bold text-white text-xs border border-white/20">
              OB
            </span>
            <span className="text-sm font-bold tracking-tight text-white hidden sm:inline">
              OfficeBazzar CMS
            </span>
          </button>

          <span className="text-blue-300/40 hidden sm:inline">|</span>

          {/* Quick + New Post button */}
          <button
            onClick={handleNewPost}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/20 text-xs font-semibold text-white transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Post</span>
          </button>

          {/* Live site link */}
          <Link
            href="/blog"
            target="_blank"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md hover:bg-white/10 text-xs font-medium text-blue-100 hover:text-white transition-colors"
          >
            <Globe className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Visit Blog</span>
            <ExternalLink className="w-3 h-3 text-blue-200" />
          </Link>
        </div>

        {/* Right: Environment indicator, Admin profile & Logout */}
        <div className="flex items-center gap-3 text-xs">
          <div className="hidden lg:flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/10 text-blue-100 border border-white/20 text-[11px] font-semibold">
            <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" />
            Production Environment
          </div>

          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-full bg-white/20 flex items-center justify-center text-[10px] font-bold text-white">
              {username.charAt(0).toUpperCase()}
            </div>
            <span className="text-blue-100 font-medium hidden sm:inline max-w-[150px] truncate">
              {username}
            </span>
          </div>

          <button
            onClick={handleLogout}
            title="Log out"
            className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </header>

      {/* ===================== BODY WRAPPER (SIDEBAR + MAIN CANVAS) ===================== */}
      <div className="flex-1 flex min-h-[calc(100vh-3rem)]">
        {/* ===================== WORDPRESS-STYLE LEFT SIDEBAR ===================== */}
        <aside
          className={`fixed inset-y-12 left-0 z-30 bg-[#0a355c] text-slate-200 flex flex-col transition-all duration-200 ease-in-out md:static ${
            sidebarCollapsed ? 'w-16' : 'w-60'
          } ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}`}
        >
          {/* Main Navigation Menu */}
          <nav className="flex-1 py-3 px-2 space-y-0.5 overflow-y-auto text-xs font-medium">
            {/* 1. Dashboard */}
            <button
              onClick={() => {
                setCurrentView('dashboard');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'dashboard'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <LayoutDashboard className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>Dashboard</span>}
            </button>

            {/* 2. Posts */}
            <div>
              <button
                onClick={() => {
                  setPostsSubmenuOpen((prev) => !prev);
                  if (currentView !== 'posts' && currentView !== 'editor') {
                    setCurrentView('posts');
                  }
                }}
                className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                  currentView === 'posts' || currentView === 'editor'
                    ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                    : 'text-slate-300 hover:text-white hover:bg-white/5'
                }`}
              >
                <div className="flex items-center gap-3">
                  <FileText className="w-4 h-4 shrink-0" />
                  {!sidebarCollapsed && <span>Posts</span>}
                </div>
                {!sidebarCollapsed && (
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      postsSubmenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                )}
              </button>

              {/* Posts Submenu */}
              {postsSubmenuOpen && !sidebarCollapsed && (
                <div className="pl-9 pr-2 py-1 space-y-1">
                  <button
                    onClick={() => {
                      setPostStatusTab('all');
                      setCurrentView('posts');
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left py-1.5 px-2 rounded-md text-xs cursor-pointer ${
                      currentView === 'posts' && postStatusTab === 'all'
                        ? 'text-white font-semibold bg-white/10'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    All Posts ({counts.all})
                  </button>

                  <button
                    onClick={handleNewPost}
                    className={`w-full text-left py-1.5 px-2 rounded-md text-xs cursor-pointer ${
                      currentView === 'editor' && !editingSlug
                        ? 'text-white font-semibold bg-white/10'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Add New Post
                  </button>

                  <button
                    onClick={() => {
                      setCurrentView('categories');
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left py-1.5 px-2 rounded-md text-xs cursor-pointer ${
                      currentView === 'categories'
                        ? 'text-white font-semibold bg-white/10'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Categories ({categoriesList.length})
                  </button>

                  <button
                    onClick={() => {
                      setCurrentView('tags');
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full text-left py-1.5 px-2 rounded-md text-xs cursor-pointer ${
                      currentView === 'tags'
                        ? 'text-white font-semibold bg-white/10'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Tags
                  </button>
                </div>
              )}
            </div>

            {/* 3. Media Library */}
            <button
              onClick={() => {
                setCurrentView('media');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'media'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <ImageIcon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span>Media Library</span>}
              </div>
              {!sidebarCollapsed && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-white/10 text-slate-300">
                  {mediaItems.length}
                </span>
              )}
            </button>

            {/* 4. SEO Manager */}
            <button
              onClick={() => {
                setCurrentView('seo-manager');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'seo-manager'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <Search className="w-4 h-4 shrink-0 text-[#16a34a]" />
                {!sidebarCollapsed && <span>SEO Audit</span>}
              </div>
              {!sidebarCollapsed && auditData.missingAlt > 0 && (
                <span className="w-2 h-2 rounded-full bg-amber-400" />
              )}
            </button>

            {/* 5. Published Quick Filter */}
            <button
              onClick={() => {
                setPostStatusTab('published');
                setCurrentView('posts');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'posts' && postStatusTab === 'published'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                {!sidebarCollapsed && <span>Published</span>}
              </div>
              {!sidebarCollapsed && (
                <span className="text-[11px] font-semibold text-emerald-400">{counts.published}</span>
              )}
            </button>

            {/* 6. Scheduled Posts */}
            <button
              onClick={() => {
                setPostStatusTab('scheduled');
                setCurrentView('posts');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'posts' && postStatusTab === 'scheduled'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <Clock className="w-4 h-4 shrink-0 text-blue-300" />
                {!sidebarCollapsed && <span>Scheduled</span>}
              </div>
              {!sidebarCollapsed && (
                <span className="text-[11px] font-semibold text-blue-300">{counts.scheduled}</span>
              )}
            </button>

            {/* 7. Drafts */}
            <button
              onClick={() => {
                setPostStatusTab('draft');
                setCurrentView('posts');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'posts' && postStatusTab === 'draft'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <FileText className="w-4 h-4 shrink-0 text-amber-300" />
                {!sidebarCollapsed && <span>Drafts</span>}
              </div>
              {!sidebarCollapsed && (
                <span className="text-[11px] font-semibold text-amber-300">{counts.drafts}</span>
              )}
            </button>

            {/* 8. Trash */}
            <button
              onClick={() => {
                setPostStatusTab('trash');
                setCurrentView('posts');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'posts' && postStatusTab === 'trash'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <div className="flex items-center gap-3">
                <Trash2 className="w-4 h-4 shrink-0 text-rose-300" />
                {!sidebarCollapsed && <span>Trash</span>}
              </div>
              {!sidebarCollapsed && (
                <span className="text-[11px] font-semibold text-rose-300">{counts.trash}</span>
              )}
            </button>

            {/* 9. Settings */}
            <button
              onClick={() => {
                setCurrentView('settings');
                setMobileMenuOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors cursor-pointer ${
                currentView === 'settings'
                  ? 'bg-[#004b87] text-white font-semibold border-l-4 border-[#16a34a]'
                  : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
              {!sidebarCollapsed && <span>Settings</span>}
            </button>
          </nav>

          {/* Sidebar Collapse Toggle */}
          <div className="p-2 border-t border-white/10 hidden md:block">
            <button
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              className="w-full flex items-center justify-center p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer text-xs"
              title={sidebarCollapsed ? 'Expand menu' : 'Collapse menu'}
            >
              <ChevronRight
                className={`w-4 h-4 transition-transform ${
                  sidebarCollapsed ? '' : 'rotate-180'
                }`}
              />
              {!sidebarCollapsed && <span className="ml-2">Collapse Menu</span>}
            </button>
          </div>
        </aside>

        {/* Mobile backdrop */}
        {mobileMenuOpen && (
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 z-20 bg-black/50 backdrop-blur-xs md:hidden"
          />
        )}

        {/* ===================== MAIN APPLICATION WORKSPACE ===================== */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto overflow-x-hidden">
          {/* ===================== VIEW 1: DASHBOARD ===================== */}
          {currentView === 'dashboard' && (
            <div className="space-y-6">
              {/* Dashboard Welcome Header */}
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
                    Corporate Blog Management
                  </h1>
                  <p className="text-xs text-slate-500 mt-1">
                    Manage office supplies articles, media assets, and scheduled corporate publications.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleNewPost}
                    className="px-4 py-2 rounded-xl bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-bold tracking-wide flex items-center gap-2 shadow-xs transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Write New Post</span>
                  </button>
                </div>
              </div>

              {/* Real Content Metrics: 6 Factual Database Cards */}
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Total Blogs</span>
                    <FileText className="w-4 h-4 text-[#004b87]" />
                  </div>
                  <p className="text-2xl font-bold text-slate-900 mt-2">{counts.total}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Database records</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Published</span>
                    <CheckCircle2 className="w-4 h-4 text-[#16a34a]" />
                  </div>
                  <p className="text-2xl font-bold text-[#16a34a] mt-2">{counts.published}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Live on /blog</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Drafts</span>
                    <Clock className="w-4 h-4 text-amber-500" />
                  </div>
                  <p className="text-2xl font-bold text-amber-600 mt-2">{counts.drafts}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Unpublished drafts</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Scheduled</span>
                    <Calendar className="w-4 h-4 text-blue-500" />
                  </div>
                  <p className="text-2xl font-bold text-blue-600 mt-2">{counts.scheduled}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Queued release</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Trash</span>
                    <Trash2 className="w-4 h-4 text-rose-500" />
                  </div>
                  <p className="text-2xl font-bold text-rose-600 mt-2">{counts.trash}</p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Soft-deleted</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs">
                  <div className="flex items-center justify-between text-slate-500">
                    <span className="text-[11px] font-semibold uppercase tracking-wider">Taxonomy</span>
                    <TagIcon className="w-4 h-4 text-purple-500" />
                  </div>
                  <p className="text-xl font-bold text-slate-800 mt-2">{categoriesCount} <span className="text-xs text-slate-400 font-normal">cats</span> / {tagsCount} <span className="text-xs text-slate-400 font-normal">tags</span></p>
                  <p className="text-[10px] text-slate-400 mt-0.5">Active categories & tags</p>
                </div>
              </div>

              {/* 2-Column Dashboard Grid: Quick Draft + Recently Updated Posts */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left: Quick Draft Form */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-xs space-y-4">
                  <div className="border-b border-slate-100 pb-3">
                    <h2 className="text-sm font-bold text-slate-900">Quick Draft</h2>
                    <p className="text-xs text-slate-400 mt-0.5">Save an article idea to the repository</p>
                  </div>

                  <form onSubmit={handleQuickDraftSave} className="space-y-3">
                    <div>
                      <input
                        type="text"
                        value={quickDraftTitle}
                        onChange={(e) => setQuickDraftTitle(e.target.value)}
                        placeholder="Title"
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#004b87]"
                      />
                    </div>
                    <div>
                      <textarea
                        rows={4}
                        value={quickDraftContent}
                        onChange={(e) => setQuickDraftContent(e.target.value)}
                        placeholder="Write draft notes or summary..."
                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#004b87] resize-none"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={quickDraftSaving || !quickDraftTitle.trim()}
                      className="px-4 py-2 bg-[#004b87] hover:bg-[#0a355c] text-white rounded-xl text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
                    >
                      {quickDraftSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      <span>Save Draft</span>
                    </button>
                  </form>
                </div>

                {/* Right: Recently Updated Posts */}
                <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
                  <div className="p-5 border-b border-slate-100 flex items-center justify-between">
                    <div>
                      <h2 className="text-sm font-bold text-slate-900">Recently Updated Posts</h2>
                      <p className="text-xs text-slate-400 mt-0.5">Articles stored in repository</p>
                    </div>
                    <button
                      onClick={() => {
                        setPostStatusTab('all');
                        setCurrentView('posts');
                      }}
                      className="text-xs font-semibold text-[#004b87] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <span>All Posts ({counts.all})</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {posts.slice(0, 5).map((post) => (
                      <div
                        key={post.slug}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                post.status === 'published'
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : post.status === 'scheduled'
                                  ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {post.status}
                            </span>
                            <span className="text-xs text-slate-500">{post.category}</span>
                            <span className="text-slate-300">•</span>
                            <span className="text-xs text-slate-400">{post.publishedDate}</span>
                          </div>
                          <h3 className="text-sm font-semibold text-slate-900 truncate max-w-lg">
                            {post.title}
                          </h3>
                        </div>

                        <div className="flex items-center gap-1.5 self-end sm:self-center shrink-0">
                          <button
                            onClick={() => setPreviewModalPost(post)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                            title="Preview"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleEditPost(post)}
                            className="px-3 py-1.5 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 2: POSTS DIRECTORY ===================== */}
          {currentView === 'posts' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h1 className="text-xl font-bold text-slate-900">Posts</h1>
                  <button
                    onClick={handleNewPost}
                    className="px-3 py-1 rounded-md bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add New</span>
                  </button>
                </div>

                {saveMessage && (
                  <span
                    className={`text-xs px-3 py-1.5 rounded-lg font-medium animate-in fade-in ${
                      saveMessage.type === 'success'
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-rose-50 text-rose-800 border border-rose-200'
                    }`}
                  >
                    {saveMessage.text}
                  </span>
                )}
              </div>

              {/* Status Tabs */}
              <div className="flex items-center gap-2 border-b border-slate-200 pb-2 text-xs text-slate-500 overflow-x-auto">
                <button
                  onClick={() => setPostStatusTab('all')}
                  className={`font-semibold cursor-pointer ${
                    postStatusTab === 'all' ? 'text-[#004b87]' : 'hover:text-slate-800'
                  }`}
                >
                  All <span className="text-slate-400">({counts.all})</span>
                </button>
                <span className="text-slate-300">|</span>

                <button
                  onClick={() => setPostStatusTab('published')}
                  className={`font-semibold cursor-pointer ${
                    postStatusTab === 'published' ? 'text-[#004b87]' : 'hover:text-slate-800'
                  }`}
                >
                  Published <span className="text-slate-400">({counts.published})</span>
                </button>
                <span className="text-slate-300">|</span>

                <button
                  onClick={() => setPostStatusTab('scheduled')}
                  className={`font-semibold cursor-pointer ${
                    postStatusTab === 'scheduled' ? 'text-[#004b87]' : 'hover:text-slate-800'
                  }`}
                >
                  Scheduled <span className="text-slate-400">({counts.scheduled})</span>
                </button>
                <span className="text-slate-300">|</span>

                <button
                  onClick={() => setPostStatusTab('draft')}
                  className={`font-semibold cursor-pointer ${
                    postStatusTab === 'draft' ? 'text-[#004b87]' : 'hover:text-slate-800'
                  }`}
                >
                  Drafts <span className="text-slate-400">({counts.drafts})</span>
                </button>
                <span className="text-slate-300">|</span>

                <button
                  onClick={() => setPostStatusTab('trash')}
                  className={`font-semibold cursor-pointer ${
                    postStatusTab === 'trash' ? 'text-rose-600' : 'hover:text-slate-800'
                  }`}
                >
                  Trash <span className="text-slate-400">({counts.trash})</span>
                </button>
              </div>

              {/* Filters toolbar */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-3">
                <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="py-1.5 px-3 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 focus:outline-none focus:border-[#004b87]"
                  >
                    <option value="ALL">All Categories</option>
                    {categoriesList.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search posts..."
                    className="w-full pl-8 pr-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#004b87]"
                  />
                </div>
              </div>

              {/* Posts Table */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 font-bold uppercase tracking-wider text-[10px]">
                      <tr>
                        <th className="py-3 px-4">Title</th>
                        <th className="py-3 px-4">Author</th>
                        <th className="py-3 px-4">Categories</th>
                        <th className="py-3 px-4">Tags</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4">Alt Text Status</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredPosts.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-12 text-center text-slate-400 font-medium">
                            No posts found.
                          </td>
                        </tr>
                      ) : (
                        filteredPosts.map((post) => (
                          <tr key={post.slug} className="hover:bg-slate-50/70 transition-colors group">
                            <td className="py-3.5 px-4 max-w-xs sm:max-w-md">
                              <p className="font-bold text-slate-900 truncate">{post.title}</p>
                              <p className="text-[11px] text-slate-400 font-mono truncate">
                                /blog/{post.slug}
                              </p>

                              <div className="flex items-center gap-2 mt-1 text-[11px] font-medium text-slate-400 opacity-90 group-hover:opacity-100">
                                {post.status !== 'trash' ? (
                                  <>
                                    <button
                                      onClick={() => handleEditPost(post)}
                                      className="text-[#004b87] hover:underline cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                    <span>|</span>
                                    <button
                                      onClick={() => handleDuplicatePost(post)}
                                      className="text-blue-600 hover:underline cursor-pointer"
                                    >
                                      Duplicate
                                    </button>
                                    <span>|</span>
                                    <button
                                      onClick={() => setPreviewModalPost(post)}
                                      className="text-slate-600 hover:underline cursor-pointer"
                                    >
                                      Preview
                                    </button>
                                    <span>|</span>
                                    <button
                                      disabled={trashingSlug === post.slug}
                                      onClick={() => handleMoveToTrash(post)}
                                      className="text-rose-600 hover:underline cursor-pointer disabled:opacity-50"
                                    >
                                      {trashingSlug === post.slug ? (
                                        <span className="inline-flex items-center gap-1">
                                          <Loader2 className="w-3 h-3 animate-spin inline" /> Trashing...
                                        </span>
                                      ) : (
                                        'Trash'
                                      )}
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      disabled={restoringSlug === post.slug}
                                      onClick={() => handleRestoreFromTrash(post)}
                                      className="text-emerald-600 hover:underline cursor-pointer disabled:opacity-50"
                                    >
                                      {restoringSlug === post.slug ? (
                                        <span className="inline-flex items-center gap-1">
                                          <Loader2 className="w-3 h-3 animate-spin inline" /> Restoring...
                                        </span>
                                      ) : (
                                        'Restore'
                                      )}
                                    </button>
                                    <span>|</span>
                                    <button
                                      disabled={deletingSlug === post.slug}
                                      onClick={() => setDeleteModalSlug(post.slug)}
                                      className="text-rose-600 hover:underline cursor-pointer font-bold disabled:opacity-50"
                                    >
                                      {deletingSlug === post.slug ? 'Deleting...' : 'Delete Permanently'}
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>

                            <td className="py-3.5 px-4 text-slate-700 whitespace-nowrap">
                              {post.author}
                            </td>

                            <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                              {post.category}
                            </td>

                            <td className="py-3.5 px-4 text-slate-500 whitespace-nowrap max-w-[120px] truncate">
                              {(post.tags || []).slice(0, 2).join(', ')}
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              <div className="space-y-0.5">
                                <span
                                  className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                                    post.status === 'published'
                                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      : post.status === 'scheduled'
                                      ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                      : post.status === 'trash'
                                      ? 'bg-rose-50 text-rose-700 border border-rose-200'
                                      : 'bg-amber-50 text-amber-700 border border-amber-200'
                                  }`}
                                >
                                  {post.status}
                                </span>
                                <p className="text-[11px] text-slate-400">{post.publishedDate}</p>
                              </div>
                            </td>

                            <td className="py-3.5 px-4 whitespace-nowrap">
                              {!post.imageAlt ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                                  <AlertTriangle className="w-3 h-3" /> Missing Alt
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                                  <CheckCircle className="w-3 h-3" /> Configured
                                </span>
                              )}
                            </td>

                            <td className="py-3.5 px-4 text-right whitespace-nowrap">
                              <button
                                onClick={() => handleEditPost(post)}
                                className="px-3 py-1.5 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold cursor-pointer"
                              >
                                Edit
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 3: 2-COLUMN BLOG EDITOR ===================== */}
          {currentView === 'editor' && (
            <div className="space-y-4">
              {/* Top Editor Bar */}
              <div className="flex items-center justify-between pb-2 border-b border-slate-200 flex-wrap gap-2">
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setCurrentView('posts')}
                    className="p-1 rounded-md hover:bg-slate-200 text-slate-500 cursor-pointer"
                  >
                    ← Back to Posts
                  </button>
                  <span className="text-xs text-slate-400">|</span>
                  <span className="text-xs font-bold text-slate-700">
                    {editingSlug ? 'Edit Post' : 'Add New Post'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {saveMessage && (
                    <span
                      className={`text-xs px-2.5 py-1 rounded-md font-medium ${
                        saveMessage.type === 'success'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-rose-50 text-rose-800 border border-rose-200'
                      }`}
                    >
                      {saveMessage.text}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => handleSave('draft')}
                    disabled={isSaving}
                    className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewModalPost(formData)}
                    className="px-3 py-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-semibold transition-colors cursor-pointer"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSave()}
                    disabled={isSaving}
                    className="px-4 py-1.5 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    {isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>{formData.status === 'published' ? 'Update Post' : formData.status === 'scheduled' ? 'Schedule Post' : 'Publish Post'}</span>
                  </button>
                </div>
              </div>

              {/* 2-Column WordPress Layout */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                {/* Left Main Column */}
                <div className="lg:col-span-2 space-y-5">
                  {/* Title and Permalink */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
                    <input
                      type="text"
                      value={formData.title}
                      onChange={handleTitleChange}
                      placeholder="Add title"
                      className="w-full text-xl sm:text-2xl font-bold text-slate-900 placeholder:text-slate-300 focus:outline-none border-b border-transparent focus:border-slate-200 pb-2"
                    />

                    {/* Permalink Display */}
                    <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono flex-wrap bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                      <span className="font-semibold text-slate-600">Permalink:</span>
                      <span className="text-slate-400">https://www.officebazzar.com/blog/</span>
                      <input
                        type="text"
                        value={formData.slug}
                        onChange={(e) =>
                          setFormData((prev) => ({
                            ...prev,
                            slug: e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                            canonicalUrl: `https://www.officebazzar.com/blog/${e.target.value}`,
                          }))
                        }
                        className="font-bold text-[#004b87] bg-white border border-slate-200 px-2 py-0.5 rounded-md focus:outline-none"
                      />
                      {isDuplicateSlug && (
                        <span className="text-rose-600 text-[11px] font-semibold">⚠️ Duplicate Slug</span>
                      )}
                    </div>
                  </div>

                  {/* Formatting Toolbar & WordPress-Style Visual / Code Content Editor */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                    <div className="bg-slate-50 border-b border-slate-200 p-2.5 flex items-center justify-between flex-wrap gap-2">
                      <div className="flex items-center gap-1 flex-wrap">
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('h2')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Heading 2 (H2)"
                        >
                          <Heading2 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('h3')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Heading 3 (H3)"
                        >
                          <Heading3 className="w-4 h-4" />
                        </button>
                        <div className="w-px h-4 bg-slate-300 mx-1" />
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('bold')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Bold"
                        >
                          <Bold className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('italic')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Italic"
                        >
                          <Italic className="w-4 h-4" />
                        </button>
                        <div className="w-px h-4 bg-slate-300 mx-1" />
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('ul')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Bulleted List"
                        >
                          <List className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('ol')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Numbered List"
                        >
                          <ListOrdered className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('quote')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Quote"
                        >
                          <Quote className="w-4 h-4" />
                        </button>
                        <div className="w-px h-4 bg-slate-300 mx-1" />
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('link')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Insert Link"
                        >
                          <LinkIcon className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setMediaPickerTarget('content');
                            setMediaPickerOpen(true);
                          }}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer flex items-center gap-1 text-xs font-semibold"
                          title="Insert Media"
                        >
                          <ImageIcon className="w-4 h-4" />
                          <span>Add Media</span>
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyEditorFormat('table')}
                          className="p-1.5 rounded-md hover:bg-slate-200 text-slate-700 cursor-pointer"
                          title="Insert Table"
                        >
                          <TableIcon className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex bg-slate-200/70 rounded-lg p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setFormData((prev) => ({ ...prev, content: contentToVisualHtml(prev.content || '') }));
                            setEditorActiveTab('visual');
                          }}
                          className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                            editorActiveTab === 'visual' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          Visual
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (editorActiveTab === 'visual') {
                              syncVisualToState();
                            }
                            setEditorActiveTab('code');
                          }}
                          className={`px-3 py-1 rounded-md font-semibold cursor-pointer ${
                            editorActiveTab === 'code' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          Code / Text
                        </button>
                      </div>
                    </div>

                    {linkPopoverOpen && (
                      <div className="px-4 py-3 bg-blue-50/70 border-b border-blue-200 flex flex-col gap-2">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                              Link Text
                            </label>
                            <input
                              type="text"
                              value={linkTextInput}
                              onChange={(e) => setLinkTextInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  applyInlineLink();
                                } else if (e.key === 'Escape') {
                                  setLinkPopoverOpen(false);
                                }
                              }}
                              placeholder="Selected text or anchor label"
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                              URL (Internal /path or https://...)
                            </label>
                            <input
                              type="text"
                              autoFocus
                              value={linkUrlInput}
                              onChange={(e) => {
                                setLinkUrlInput(e.target.value);
                                if (linkError) setLinkError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  applyInlineLink();
                                } else if (e.key === 'Escape') {
                                  setLinkPopoverOpen(false);
                                }
                              }}
                              placeholder="/category/office-stationery or https://..."
                              className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                            />
                          </div>
                        </div>
                        {linkError && (
                          <p className="text-[11px] font-semibold text-rose-600">{linkError}</p>
                        )}
                        <div className="flex items-center justify-end gap-2">
                          {editingExistingLink && (
                            <button
                              type="button"
                              onClick={removeInlineLink}
                              className="px-2.5 py-1 rounded-lg border border-rose-200 bg-white hover:bg-rose-50 text-rose-600 text-xs font-semibold cursor-pointer"
                            >
                              Unlink
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setLinkPopoverOpen(false);
                              setLinkError(null);
                            }}
                            className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={applyInlineLink}
                            className="px-3 py-1 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold cursor-pointer"
                          >
                            {editingExistingLink ? 'Update Link' : 'Apply Link'}
                          </button>
                        </div>
                      </div>
                    )}

                    {editorActiveTab === 'visual' ? (
                      <div className="relative">
                        {!formData.content?.replace(/<[^>]+>/g, '').trim() && (
                          <div className="pointer-events-none absolute top-5 left-6 text-xs sm:text-sm text-slate-400">
                            Write or paste formatted text, headings, lists, or links here...
                          </div>
                        )}
                        <div
                          ref={visualEditorRef}
                          contentEditable
                          spellCheck={false}
                          suppressContentEditableWarning
                          onInput={syncVisualToState}
                          onBlur={syncVisualToState}
                          onPaste={handleVisualPaste}
                          aria-label="Visual blog content editor"
                          className={`min-h-[420px] p-5 sm:p-6 focus:outline-none ${VISUAL_PROSE_CLASSES}`}
                        />
                      </div>
                    ) : (
                      <textarea
                        id="blog-content-textarea"
                        rows={18}
                        spellCheck={false}
                        value={formData.content}
                        onChange={(e) => setFormData((prev) => ({ ...prev, content: e.target.value }))}
                        placeholder="Edit semantic HTML (<h2>, <h3>, <p>, <ul>, <a href=...>) or Markdown..."
                        className="w-full p-5 font-mono text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none resize-y leading-relaxed"
                      />
                    )}
                  </div>

                  {/* Excerpt Meta Box */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
                    <label className="block text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center justify-between">
                      <span>Excerpt</span>
                      <span className="text-[11px] text-slate-400 font-normal">
                        Shown on catalog search and social shares ({formData.excerpt.length} chars)
                      </span>
                    </label>
                    <textarea
                      rows={2}
                      spellCheck={false}
                      value={formData.excerpt}
                      onChange={(e) => setFormData((prev) => ({ ...prev, excerpt: e.target.value }))}
                      placeholder="Write a concise excerpt (optional)..."
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#004b87]"
                    />
                  </div>

                  {/* SEO Meta Box */}
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                    <div className="bg-slate-50 border-b border-slate-200 p-4 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Search className="w-4 h-4 text-[#004b87]" />
                        <h2 className="text-sm font-bold text-slate-900">SEO Settings & Search Snippet</h2>
                      </div>
                      <div className="flex bg-slate-200 rounded-lg p-0.5 text-xs">
                        <button
                          type="button"
                          onClick={() => setEditorDevicePreview('desktop')}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            editorDevicePreview === 'desktop' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          Desktop SERP
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditorDevicePreview('mobile')}
                          className={`px-2.5 py-1 rounded-md font-semibold cursor-pointer ${
                            editorDevicePreview === 'mobile' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600'
                          }`}
                        >
                          Mobile SERP
                        </button>
                      </div>
                    </div>

                    <div className="p-5 space-y-5">
                      {/* Google Snippet Card */}
                      <div
                        className={`p-4 rounded-xl border border-slate-200 bg-white ${
                          editorDevicePreview === 'mobile' ? 'max-w-sm mx-auto' : 'w-full'
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <div className="w-4 h-4 rounded-full bg-[#004b87] flex items-center justify-center text-[9px] font-bold text-white">
                            OB
                          </div>
                          <div className="text-[11px] text-slate-600 truncate">
                            <span>www.officebazzar.com</span>
                            <span className="mx-1">›</span>
                            <span>blog</span>
                            <span className="mx-1">›</span>
                            <span>{formData.slug || 'article-slug'}</span>
                          </div>
                        </div>
                        <h3 className="text-[#1a0dab] hover:underline text-sm sm:text-base font-normal leading-snug cursor-pointer line-clamp-1">
                          {displaySeoTitle}
                        </h3>
                        <p className="text-slate-600 text-xs leading-relaxed mt-1 line-clamp-2">
                          {displaySeoDesc || 'Search engines will display this snippet in Google search results.'}
                        </p>
                      </div>

                      {/* SEO Fields */}
                      <div className="space-y-4 pt-2">
                        <div>
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                            <span>SEO Title</span>
                            <span
                              className={`text-[11px] font-mono ${
                                titleLen >= 40 && titleLen <= 60 ? 'text-[#16a34a] font-bold' : 'text-amber-600'
                              }`}
                            >
                              {titleLen} / 60 chars (Recommended: 40-60)
                            </span>
                          </label>
                          <input
                            type="text"
                            value={formData.seoTitle || ''}
                            onChange={(e) => setFormData((prev) => ({ ...prev, seoTitle: e.target.value }))}
                            placeholder={formData.title ? `${formData.title} | OfficeBazzar` : 'SEO Title'}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                          />
                        </div>

                        <div>
                          <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5 flex items-center justify-between">
                            <span>Meta Description</span>
                            <span
                              className={`text-[11px] font-mono ${
                                descLen >= 120 && descLen <= 160 ? 'text-[#16a34a] font-bold' : 'text-amber-600'
                              }`}
                            >
                              {descLen} / 155 chars (Recommended: 120-155)
                            </span>
                          </label>
                          <textarea
                            rows={3}
                            value={formData.seoDescription || ''}
                            onChange={(e) => setFormData((prev) => ({ ...prev, seoDescription: e.target.value }))}
                            placeholder={formData.excerpt || 'Enter meta description...'}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                          />
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <div>
                            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                              Focus Keyword
                            </label>
                            <input
                              type="text"
                              value={formData.focusKeyword || ''}
                              onChange={(e) => setFormData((prev) => ({ ...prev, focusKeyword: e.target.value }))}
                              placeholder="e.g. housekeeping products chennai"
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                              Secondary Keywords
                            </label>
                            <input
                              type="text"
                              value={formData.secondaryKeywords || ''}
                              onChange={(e) =>
                                setFormData((prev) => ({ ...prev, secondaryKeywords: e.target.value }))
                              }
                              placeholder="comma-separated"
                              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:outline-none focus:border-[#004b87]"
                            />
                          </div>
                        </div>

                        {/* SEO Technical Checklist */}
                        <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                          <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                            Editorial Quality Checklist
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <div className="flex items-center gap-1.5">
                              {titleLen >= 35 && titleLen <= 65 ? (
                                <CheckCircle className="w-4 h-4 text-[#16a34a]" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-amber-500" />
                              )}
                              <span>Title length optimal (35–65 chars)</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {descLen >= 80 && descLen <= 165 ? (
                                <CheckCircle className="w-4 h-4 text-[#16a34a]" />
                              ) : (
                                <AlertTriangle className="w-4 h-4 text-amber-500" />
                              )}
                              <span>Meta Description length optimal</span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {formData.featuredImage ? (
                                formData.imageAlt?.trim() ? (
                                  <CheckCircle className="w-4 h-4 text-[#16a34a]" />
                                ) : (
                                  <AlertTriangle className="w-4 h-4 text-amber-500" />
                                )
                              ) : (
                                <HelpCircle className="w-4 h-4 text-slate-400" />
                              )}
                              <span>
                                {formData.featuredImage
                                  ? formData.imageAlt?.trim()
                                    ? 'Image has alt text'
                                    : 'Image missing alt text'
                                  : 'No image selected (optional)'}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {formData.focusKeyword &&
                              formData.title.toLowerCase().includes(formData.focusKeyword.toLowerCase()) ? (
                                <CheckCircle className="w-4 h-4 text-[#16a34a]" />
                              ) : (
                                <HelpCircle className="w-4 h-4 text-slate-400" />
                              )}
                              <span>Focus keyword in title</span>
                            </div>
                          </div>
                        </div>

                        {/* Read-Only Auto-Detected Schema Markup (@graph) Preview */}
                        <div className="p-4 bg-white rounded-xl border border-slate-200 space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div>
                              <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                                Auto-Detected Schema Markup (@graph)
                              </h4>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                Generated automatically from this post&apos;s content on save &amp; injected SSR on /blog/[slug].
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() => setShowSchemaJson((prev) => !prev)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] font-semibold text-[#004b87] transition-colors cursor-pointer"
                            >
                              {showSchemaJson ? 'Hide JSON-LD' : 'Preview JSON-LD'}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {autoSchemaPreview.detectedTypes.map((schemaType) => (
                              <span
                                key={schemaType}
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                  schemaType === 'FAQPage'
                                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    : schemaType === 'HowTo'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-blue-50 text-[#004b87] border-blue-200'
                                }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                <span>
                                  {schemaType}
                                  {schemaType === 'FAQPage' ? ` (${autoSchemaPreview.faqCount} Q&As)` : ''}
                                  {schemaType === 'HowTo' ? ` (${autoSchemaPreview.howToStepCount} steps)` : ''}
                                </span>
                              </span>
                            ))}
                          </div>

                          {(autoSchemaPreview.detectedCities.length > 0 ||
                            autoSchemaPreview.detectedTopics.length > 0 ||
                            autoSchemaPreview.detectedMentions.length > 0) && (
                            <div className="text-[11px] text-slate-600 space-y-1 pt-1 border-t border-slate-100">
                              {autoSchemaPreview.detectedCities.length > 0 && (
                                <div>
                                  <span className="font-semibold text-slate-700">Cities (spatialCoverage): </span>
                                  <span>{autoSchemaPreview.detectedCities.join(', ')}</span>
                                </div>
                              )}
                              {autoSchemaPreview.detectedTopics.length > 0 && (
                                <div>
                                  <span className="font-semibold text-slate-700">Topics (about): </span>
                                  <span>{autoSchemaPreview.detectedTopics.join(', ')}</span>
                                </div>
                              )}
                              {autoSchemaPreview.detectedMentions.length > 0 && (
                                <div>
                                  <span className="font-semibold text-slate-700">Mentions: </span>
                                  <span>{autoSchemaPreview.detectedMentions.join(', ')}</span>
                                </div>
                              )}
                            </div>
                          )}

                          {showSchemaJson && (
                            <pre className="mt-2 p-3 rounded-lg bg-slate-900 text-slate-100 text-[11px] leading-relaxed overflow-x-auto max-h-64 font-mono">
                              {JSON.stringify(autoSchemaPreview.jsonLd, null, 2)}
                            </pre>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Right Document Settings Sidebar */}
                <div className="space-y-5">
                  {/* Summary / Publish Box */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
                    <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                      Publish Settings
                    </h3>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-slate-500 font-semibold mb-1">Status:</label>
                        <select
                          value={formData.status}
                          onChange={(e) =>
                            setFormData((prev) => ({
                              ...prev,
                              status: e.target.value as 'published' | 'draft' | 'scheduled' | 'trash',
                            }))
                          }
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-800"
                        >
                          <option value="published">Published (Live)</option>
                          <option value="draft">Draft (Private)</option>
                          <option value="scheduled">Scheduled (Future)</option>
                          <option value="trash">Trash</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-slate-500 font-semibold mb-1">
                          Publish Date:
                        </label>
                        <input
                          type="date"
                          value={formData.publishedDate}
                          onChange={(e) => setFormData((prev) => ({ ...prev, publishedDate: e.target.value }))}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800"
                        />
                      </div>

                      <div>
                        <label className="block text-slate-500 font-semibold mb-1">Author:</label>
                        <input
                          type="text"
                          value={formData.author}
                          onChange={(e) => setFormData((prev) => ({ ...prev, author: e.target.value }))}
                          className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800"
                        />
                      </div>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => handleSave('trash')}
                        className="text-xs text-rose-600 hover:underline cursor-pointer"
                      >
                        Move to Trash
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSave()}
                        disabled={isSaving}
                        className="px-4 py-2 rounded-xl bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-bold cursor-pointer transition-colors"
                      >
                        {formData.status === 'published' ? 'Update' : formData.status === 'scheduled' ? 'Schedule' : 'Save'}
                      </button>
                    </div>
                  </div>

                  {/* Categories Box */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
                    <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                      Category
                    </h3>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 text-xs">
                      {categoriesList.map((c) => (
                        <label
                          key={c}
                          className="flex items-center gap-2 p-1 rounded hover:bg-slate-50 cursor-pointer text-slate-700"
                        >
                          <input
                            type="radio"
                            name="category-choice"
                            checked={formData.category === c}
                            onChange={() => setFormData((prev) => ({ ...prev, category: c }))}
                            className="accent-[#004b87]"
                          />
                          <span>{c}</span>
                        </label>
                      ))}
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5">
                      <input
                        type="text"
                        value={newCategoryName}
                        onChange={(e) => setNewCategoryName(e.target.value)}
                        placeholder="New category..."
                        className="flex-1 px-2.5 py-1 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (newCategoryName.trim()) {
                            setCategoriesList((prev) => [...prev, newCategoryName.trim()]);
                            setFormData((prev) => ({ ...prev, category: newCategoryName.trim() }));
                            setNewCategoryName('');
                          }
                        }}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                      >
                        + Add
                      </button>
                    </div>
                  </div>

                  {/* Tags Box */}
                  <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
                    <h3 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                      Tags
                    </h3>
                    <div>
                      <input
                        type="text"
                        value={tagInput}
                        onChange={(e) => setTagInput(e.target.value)}
                        placeholder="Separate with commas"
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                      />
                    </div>
                  </div>

                  {/* Featured Image Box (Supports Direct Upload, Drag-and-Drop, Ctrl+V Paste, and Media Library) */}
                  <div
                    tabIndex={0}
                    onPaste={handleFeaturedImagePaste}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={handleFeaturedImageDrop}
                    className="bg-white p-5 rounded-2xl border border-slate-200 focus:border-[#004b87] focus:ring-2 focus:ring-[#004b87]/15 outline-none shadow-2xs space-y-3"
                  >
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <h3 className="text-sm font-bold text-slate-900">
                        Featured Image
                      </h3>
                      <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                        Ctrl+V Paste Supported
                      </span>
                    </div>

                    {mediaUploadFeedback && (
                      <div
                        className={`px-3 py-2 rounded-xl text-[11px] font-semibold border ${
                          mediaUploadFeedback.type === 'error'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : mediaUploadFeedback.type === 'success'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-blue-50 text-[#004b87] border-blue-200'
                        }`}
                      >
                        {mediaUploadFeedback.message}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                        Direct Image URL (Cloudinary / HTTPS)
                      </label>
                      <input
                        type="url"
                        value={formData.featuredImage}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (/^(?:blob:|data:)/i.test(val.trim())) {
                            setMediaUploadFeedback({
                              type: 'error',
                              message: 'Temporary blob: or inline data: URIs are not allowed. Paste a live https://res.cloudinary.com/... URL.',
                            });
                            return;
                          }
                          setMediaUploadFeedback(null);
                          setFormData((prev) => ({ ...prev, featuredImage: val }));
                        }}
                        placeholder="https://res.cloudinary.com/.../image.webp"
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:outline-none focus:border-[#004b87] focus:bg-white"
                      />
                    </div>

                    {/^(?:https?:\/\/|\/)/i.test(formData.featuredImage.trim()) ? (
                      <div className="space-y-3">
                        <div className="relative aspect-video rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                          <Image
                            key={formData.featuredImage.trim()}
                            ref={(el) => {
                              if (el && el.complete && el.naturalWidth === 0) {
                                advanceImageFallbackOnElement(el, [formData.featuredImage.trim(), FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            src={formData.featuredImage.trim()}
                            alt={formData.imageAlt || 'Featured image'}
                            fill
                            className="object-cover"
                            onLoad={(e) => {
                              if (e.currentTarget.naturalWidth === 0) {
                                advanceImageFallbackOnElement(e.currentTarget, [formData.featuredImage.trim(), FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            onError={(e) => {
                              advanceImageFallbackOnElement(e.currentTarget, [formData.featuredImage.trim(), FALLBACK_PRODUCT_IMAGE]);
                            }}
                          />
                        </div>
                        <div>
                          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-[#004b87]/10 text-[#004b87] border border-[#004b87]/20 shadow-xs">
                            <span className="w-2 h-2 rounded-full bg-[#F97316] animate-pulse" />
                            <span>
                              {formData.featuredImage.includes('cloudinary.com')
                                ? 'Optimized WebP • Live on Cloudinary'
                                : 'Optimized WebP • Verified Image'}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="flex-1 py-1.5 px-3 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold text-center cursor-pointer">
                            <span>{uploadingMedia ? 'Uploading...' : 'Upload New'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingMedia}
                              onChange={(e) => void handleFileUpload(e, 'featured')}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setMediaPickerTarget('featured');
                              setMediaPickerOpen(true);
                            }}
                            className="py-1.5 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold cursor-pointer"
                          >
                            Library
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setFormData((prev) => ({
                                ...prev,
                                featuredImage: '',
                                imageAlt: '',
                              }))
                            }
                            className="py-1.5 px-3 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-semibold cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 uppercase tracking-wider mb-1">
                            Image Alt Text
                          </label>
                          <input
                            type="text"
                            value={formData.imageAlt}
                            onChange={(e) => setFormData((prev) => ({ ...prev, imageAlt: e.target.value }))}
                            placeholder="Descriptive alt text for Google..."
                            className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs"
                          />
                          {!formData.imageAlt && (
                            <p className="text-[11px] text-amber-600 mt-1 font-medium">
                              ⚠️ Alt text recommended when image is set.
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <div className="border-2 border-dashed border-slate-200 hover:border-[#004b87]/40 rounded-xl p-5 text-center space-y-2 transition-colors">
                        <ImageIcon className="w-8 h-8 text-slate-300 mx-auto" />
                        <p className="text-xs text-slate-600 font-semibold">
                          {uploadingMedia ? 'Compressing & uploading to Cloudinary...' : 'Upload, drag & drop, or press Ctrl+V to paste image'}
                        </p>
                        <p className="text-[11px] text-slate-400">Auto-compressed to &lt;350 KB WebP on Cloudinary.</p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                          <label className="px-3 py-1.5 bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold rounded-lg cursor-pointer">
                            <span>{uploadingMedia ? 'Uploading...' : 'Upload Image'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              disabled={uploadingMedia}
                              onChange={(e) => void handleFileUpload(e, 'featured')}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setMediaPickerTarget('featured');
                              setMediaPickerOpen(true);
                            }}
                            className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-lg cursor-pointer"
                          >
                            Media Library
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 4: MEDIA LIBRARY ===================== */}
          {currentView === 'media' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h1 className="text-xl font-bold text-slate-900">Media Library</h1>
                  <label className="px-3 py-1 rounded-md bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Image</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={handleFileUpload}
                      className="hidden"
                    />
                  </label>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={mediaSearch}
                      onChange={(e) => setMediaSearch(e.target.value)}
                      placeholder="Search media..."
                      className="pl-8 pr-3 py-1.5 bg-white border border-slate-200 rounded-lg text-xs focus:outline-none"
                    />
                  </div>
                  <div className="flex bg-white border border-slate-200 rounded-lg p-0.5">
                    <button
                      onClick={() => setMediaViewMode('grid')}
                      className={`p-1.5 rounded-md ${mediaViewMode === 'grid' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'}`}
                    >
                      <Grid className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setMediaViewMode('list')}
                      className={`p-1.5 rounded-md ${mediaViewMode === 'list' ? 'bg-slate-100 text-slate-900' : 'text-slate-400'}`}
                    >
                      <ListFilter className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              {uploadingMedia && (
                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-800 flex items-center gap-2 shadow-xs">
                  <RefreshCw className="w-4 h-4 animate-spin text-[#004b87]" />
                  <span>Processing transparent background, compressing to &lt;=180KB WebP, and syncing to Cloudinary...</span>
                </div>
              )}

              {/* Grid / List View */}
              {mediaViewMode === 'grid' ? (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-4">
                  {mediaItems
                    .filter((m) => m.name.toLowerCase().includes(mediaSearch.toLowerCase()))
                    .map((item) => (
                      <div
                        key={item.id}
                        className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs hover:border-[#004b87] transition-all cursor-pointer group"
                      >
                        <div className="aspect-square relative bg-slate-50">
                          <Image
                            ref={(el) => {
                              if (el && el.complete && el.naturalWidth === 0) {
                                advanceImageFallbackOnElement(el, [item.url, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            src={item.url}
                            alt={item.name}
                            fill
                            className="object-cover"
                            onLoad={(e) => {
                              if (e.currentTarget.naturalWidth === 0) {
                                advanceImageFallbackOnElement(e.currentTarget, [item.url, FALLBACK_PRODUCT_IMAGE]);
                              }
                            }}
                            onError={(e) => {
                              advanceImageFallbackOnElement(e.currentTarget, [item.url, FALLBACK_PRODUCT_IMAGE]);
                            }}
                          />
                        </div>
                        <div className="p-2 text-[11px] truncate">
                          <p className="font-semibold text-slate-800 truncate">{item.name}</p>
                          <p className="text-slate-400 text-[10px]">{item.size}</p>
                        </div>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="py-3 px-4">File</th>
                        <th className="py-3 px-4">Name</th>
                        <th className="py-3 px-4">Folder</th>
                        <th className="py-3 px-4">Size</th>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {mediaItems.map((item) => (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-4 w-16">
                            <div className="w-12 h-12 relative rounded-lg overflow-hidden border border-slate-200">
                              <Image
                                ref={(el) => {
                                  if (el && el.complete && el.naturalWidth === 0) {
                                    advanceImageFallbackOnElement(el, [item.url, FALLBACK_PRODUCT_IMAGE]);
                                  }
                                }}
                                src={item.url}
                                alt={item.name}
                                fill
                                className="object-cover"
                                onLoad={(e) => {
                                  if (e.currentTarget.naturalWidth === 0) {
                                    advanceImageFallbackOnElement(e.currentTarget, [item.url, FALLBACK_PRODUCT_IMAGE]);
                                  }
                                }}
                                onError={(e) => {
                                  advanceImageFallbackOnElement(e.currentTarget, [item.url, FALLBACK_PRODUCT_IMAGE]);
                                }}
                              />
                            </div>
                          </td>
                          <td className="py-3 px-4 font-semibold text-slate-800">{item.name}</td>
                          <td className="py-3 px-4 text-slate-500">{item.folder}</td>
                          <td className="py-3 px-4 text-slate-500">{item.size}</td>
                          <td className="py-3 px-4 text-slate-500">{item.date}</td>
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => {
                                navigator.clipboard.writeText(item.url);
                                alert('URL copied: ' + item.url);
                              }}
                              className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md text-xs font-semibold cursor-pointer"
                            >
                              Copy URL
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* ===================== VIEW 5: CATEGORIES MANAGER ===================== */}
          {currentView === 'categories' && (
            <div className="space-y-5">
              <h1 className="text-xl font-bold text-slate-900">Categories</h1>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
                  <h2 className="text-sm font-bold text-slate-900">Add New Category</h2>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Name</label>
                    <input
                      type="text"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      placeholder="e.g. Corporate Facility Management"
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                    />
                  </div>
                  <button
                    onClick={() => {
                      if (newCategoryName.trim()) {
                        setCategoriesList((prev) => [...prev, newCategoryName.trim()]);
                        setNewCategoryName('');
                      }
                    }}
                    className="w-full py-2 bg-[#004b87] hover:bg-[#0a355c] text-white rounded-xl text-xs font-bold cursor-pointer transition-colors"
                  >
                    Add Category
                  </button>
                </div>

                <div className="md:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 uppercase text-[10px] font-bold">
                      <tr>
                        <th className="py-3 px-4">Name</th>
                        <th className="py-3 px-4">Slug</th>
                        <th className="py-3 px-4 text-right">Post Count</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {categoriesList.map((cat) => {
                        const count = posts.filter((p) => p.category === cat).length;
                        return (
                          <tr key={cat} className="hover:bg-slate-50">
                            <td className="py-3 px-4 font-semibold text-slate-900">{cat}</td>
                            <td className="py-3 px-4 text-slate-500 font-mono">
                              {cat.toLowerCase().replace(/[^a-z0-9]+/g, '-')}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-[#004b87]">
                              {count}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 6: TAGS MANAGER ===================== */}
          {currentView === 'tags' && (
            <div className="space-y-5">
              <h1 className="text-xl font-bold text-slate-900">Post Tags</h1>
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-4">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newTagName}
                    onChange={(e) => setNewTagName(e.target.value)}
                    placeholder="Add new tag..."
                    className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs w-64"
                  />
                  <button
                    onClick={() => {
                      if (newTagName.trim()) {
                        alert(`Tag "${newTagName}" ready for posts.`);
                        setNewTagName('');
                      }
                    }}
                    className="px-4 py-2 bg-[#004b87] hover:bg-[#0a355c] text-white rounded-xl text-xs font-bold cursor-pointer"
                  >
                    Add Tag
                  </button>
                </div>

                <div className="pt-4 border-t border-slate-100 flex flex-wrap gap-2">
                  {Array.from(new Set(posts.flatMap((p) => p.tags || []))).map((tag) => {
                    const count = posts.filter((p) => (p.tags || []).includes(tag)).length;
                    return (
                      <span
                        key={tag}
                        className="px-3 py-1.5 rounded-full bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                      >
                        <TagIcon className="w-3 h-3 text-[#004b87]" />
                        <span>{tag}</span>
                        <span className="text-[10px] text-slate-400 font-normal">({count})</span>
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 7: SEO AUDIT (FACTUAL CHECKLIST ONLY) ===================== */}
          {currentView === 'seo-manager' && (
            <div className="space-y-6">
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs">
                <h1 className="text-xl font-bold text-slate-900">Editorial SEO Audit</h1>
                <p className="text-xs text-slate-500 mt-1">
                  Technical audit of image alt text, meta descriptions, and title lengths across all posts.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-5">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-semibold text-slate-500">Missing Image Alt Tags</span>
                    <p className="text-2xl font-bold text-amber-600 mt-1">{auditData.missingAlt}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Images without alt descriptions</p>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-semibold text-slate-500">Short Meta Descriptions</span>
                    <p className="text-2xl font-bold text-blue-600 mt-1">{auditData.missingMeta}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Below 50 characters</p>
                  </div>
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-semibold text-slate-500">Title Length Warnings</span>
                    <p className="text-2xl font-bold text-purple-600 mt-1">{auditData.titleLengthIssues}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5">Outside 35–65 characters</p>
                  </div>
                </div>
              </div>

              {/* Items requiring attention */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="p-4 border-b border-slate-100">
                  <h2 className="text-sm font-bold text-slate-900">Articles Requiring Optimization</h2>
                </div>
                <div className="divide-y divide-slate-100">
                  {posts
                    .filter((p) => p.status !== 'trash')
                    .filter(
                      (p) =>
                        !p.imageAlt ||
                        (p.seoDescription || p.excerpt).length < 50 ||
                        (p.seoTitle || p.title).length > 65
                    )
                    .map((post) => (
                      <div
                        key={post.slug}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70"
                      >
                        <div className="space-y-1">
                          <h3 className="text-xs font-bold text-slate-900">{post.title}</h3>
                          <div className="flex items-center gap-3 text-[11px]">
                            {!post.imageAlt && (
                              <span className="text-amber-600 font-semibold">⚠️ Missing Image Alt</span>
                            )}
                            {(post.seoDescription || post.excerpt).length < 50 && (
                              <span className="text-blue-600 font-semibold">⚠️ Short Meta Description</span>
                            )}
                          </div>
                        </div>
                        <button
                          onClick={() => handleEditPost(post)}
                          className="px-3 py-1.5 rounded-lg bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold cursor-pointer self-start sm:self-auto"
                        >
                          Optimize in Editor
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}

          {/* ===================== VIEW 8: CMS SETTINGS ===================== */}
          {currentView === 'settings' && (
            <div className="space-y-5">
              <h1 className="text-xl font-bold text-slate-900">Settings</h1>
              <div className="bg-white p-6 rounded-2xl border border-slate-200 shadow-2xs space-y-4 max-w-2xl">
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Canonical Domain
                  </label>
                  <input
                    type="text"
                    disabled
                    value="https://www.officebazzar.com"
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono text-slate-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Default Author Name
                  </label>
                  <input
                    type="text"
                    defaultValue="Office Bazzar Team"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                    Storage Provider
                  </label>
                  <input
                    type="text"
                    disabled
                    value="GitHub Repository (Office-Bazzar-Website / main)"
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl text-xs font-mono text-slate-600"
                  />
                </div>
                <div className="pt-2">
                  <button
                    onClick={() => alert('Settings saved successfully.')}
                    className="px-4 py-2 bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-bold rounded-xl cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* ===================== MODAL: MEDIA LIBRARY PICKER ===================== */}
      {mediaPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white text-slate-900 rounded-2xl max-w-3xl w-full max-h-[85vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Choose Image from Media Library
              </span>
              <div className="flex items-center gap-2">
                <label className="px-3 py-1 rounded-md bg-[#004b87] hover:bg-[#0a355c] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shadow-xs">
                  <Upload className="w-3.5 h-3.5" />
                  <span>Upload &amp; Optimize</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                </label>
                <button
                  onClick={() => setMediaPickerOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="p-4 overflow-y-auto grid grid-cols-3 sm:grid-cols-4 gap-3">
              {mediaItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => {
                    if (mediaPickerTarget === 'featured') {
                      setFormData((prev) => ({ ...prev, featuredImage: item.url }));
                    } else {
                      insertImageInEditor(item.url, item.name);
                    }
                    setMediaPickerOpen(false);
                  }}
                  className="bg-white rounded-xl border border-slate-200 overflow-hidden hover:border-[#004b87] transition-all cursor-pointer group"
                >
                  <div className="aspect-square relative bg-slate-50">
                    <Image src={item.url} alt={item.name} fill className="object-cover" />
                  </div>
                  <p className="p-1.5 text-[10px] font-semibold text-slate-700 truncate">{item.name}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: ARTICLE PREVIEW ===================== */}
      {previewModalPost && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white text-slate-900 rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
            <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Article Preview
              </span>
              <button
                onClick={() => setPreviewModalPost(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4">
              <span className="text-xs font-bold text-[#004b87] uppercase tracking-wider">
                {previewModalPost.category}
              </span>
              <h1 className="text-2xl font-bold text-slate-900 leading-tight">
                {previewModalPost.title}
              </h1>
              <p className="text-xs text-slate-400">
                Published on {previewModalPost.publishedDate} by {previewModalPost.author}
              </p>
              <div className="p-4 bg-slate-50 border-l-4 border-[#004b87] rounded-r-xl text-xs text-slate-700 italic">
                {previewModalPost.excerpt}
              </div>
              <div
                className={`pt-3 border-t border-slate-100 ${VISUAL_PROSE_CLASSES}`}
                dangerouslySetInnerHTML={{
                  __html: contentToVisualHtml(previewModalPost.content || '') || '<p>(No content body)</p>',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: DELETE CONFIRMATION ===================== */}
      {deleteModalSlug && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white text-slate-900 rounded-2xl max-w-md w-full p-6 border border-slate-200 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="w-10 h-10 rounded-xl bg-rose-50 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">Delete Post Permanently</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Are you sure you want to permanently delete post{' '}
              <strong className="text-rose-600 font-mono">/{deleteModalSlug}</strong>? This action will remove the article from repository content.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                disabled={Boolean(deletingSlug)}
                onClick={() => setDeleteModalSlug(null)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                disabled={Boolean(deletingSlug)}
                onClick={handleDeleteConfirm}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {deletingSlug ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" /> Deleting...
                  </>
                ) : (
                  'Yes, Delete Permanently'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
