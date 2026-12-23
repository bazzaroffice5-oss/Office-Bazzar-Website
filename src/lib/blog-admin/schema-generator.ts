import { SITE_CONFIG, getCanonicalUrl } from '@/lib/seo/config';

export interface BlogSchemaInput {
  slug: string;
  title: string;
  excerpt?: string;
  category?: string;
  tags?: string[];
  author?: string;
  featuredImage?: string;
  imageUrl?: string;
  ogImage?: string;
  publishedDate?: string;
  publishedIsoDate?: string;
  modifiedIsoDate?: string;
  updatedAt?: string;
  seoDescription?: string;
  focusKeyword?: string;
  secondaryKeywords?: string;
  canonicalUrl?: string;
  content?: unknown; // Markdown string OR Keystatic AST array
  htmlContent?: string;
}

export interface BlogSchemaResult {
  jsonLd: Record<string, unknown>;
  detectedTypes: string[];
  detectedCities: string[];
  detectedTopics: string[];
  detectedMentions: string[];
  faqCount: number;
  howToStepCount: number;
}

interface FaqPair {
  question: string;
  answer: string;
}

interface HowToStepItem {
  name: string;
  text: string;
}

const TARGET_CITIES: Array<{ canonical: string; pattern: RegExp }> = [
  { canonical: 'Chennai', pattern: /\b(chennai|royapettah|guindy|ambattur|sriperumbudur|omr)\b/i },
  { canonical: 'Bangalore', pattern: /\b(bangalore|bengaluru)\b/i },
  { canonical: 'Mumbai', pattern: /\bmumbai\b/i },
  { canonical: 'Hyderabad', pattern: /\bhyderabad\b/i },
  { canonical: 'Kolkata', pattern: /\bkolkata\b/i },
  { canonical: 'Delhi', pattern: /\b(delhi|new delhi|ncr)\b/i },
  { canonical: 'Pune', pattern: /\bpune\b/i },
  { canonical: 'Coimbatore', pattern: /\bcoimbatore\b/i },
];

const TOPIC_CATALOG: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Office Stationery', pattern: /\b(office stationery|stationery|desk supplies|writing instruments|copy paper|files and folders)\b/i },
  { name: 'Housekeeping & Hygiene', pattern: /\b(housekeeping|hygiene|sanitation|cleaning chemicals|disinfectant|floor cleaner|washroom)\b/i },
  { name: 'Printers & Technology', pattern: /\b(printer|toner|cartridge|shredder|laminat|ink tank|imaging consumables)\b/i },
  { name: 'Packaging Supplies', pattern: /\b(packaging|corrugated box|bopp tape|stretch film|bubble wrap|shipping box)\b/i },
  { name: 'Corporate Procurement', pattern: /\b(corporate procurement|b2b procurement|bulk order|annual rate contract|wholesale supply|office supplies)\b/i },
  { name: 'GST Input Tax Credit', pattern: /\b(gst|input tax credit|hsn code|tax invoice)\b/i },
  { name: 'Waste Management', pattern: /\b(dustbin|waste bin|garbage bag|bio-medical waste|pedal bin)\b/i },
];

const BRAND_PRODUCT_MENTIONS: Array<{ name: string; pattern: RegExp }> = [
  { name: 'Hi-Clean', pattern: /\bhi[\s-]?clean\b/i },
  { name: 'JK Copier', pattern: /\bjk\s+copier\b/i },
  { name: 'Diversey Taski', pattern: /\b(diversey|taski)\b/i },
  { name: 'Hindustan Unilever', pattern: /\b(hindustan unilever|hul|vim liquid|domex|surf excel)\b/i },
  { name: 'Reckitt Benckiser', pattern: /\b(reckitt|lizol|harpic|dettol|colin)\b/i },
  { name: 'HP', pattern: /\bhp\s+(toner|cartridge|printer|laserjet)\b/i },
  { name: 'Canon', pattern: /\bcanon\s+(toner|cartridge|printer)\b/i },
  { name: 'Epson', pattern: /\bepson\b/i },
  { name: 'Best Print', pattern: /\bbest\s+print\b/i },
  { name: 'Roots Multiclean', pattern: /\broots\b/i },
  { name: 'Greenlime', pattern: /\bgreenlime\b/i },
  { name: 'Kimberly-Clark', pattern: /\bkimberly[\s-]?clark\b/i },
  { name: '3M', pattern: /\b3m\b/i },
  { name: 'Godrej', pattern: /\bgodrej\b/i },
  { name: 'Cello', pattern: /\bcello\b/i },
  { name: 'Rorito', pattern: /\brorito\b/i },
  { name: 'Nataraj', pattern: /\bnataraj\b/i },
  { name: 'Apsara', pattern: /\bapsara\b/i },
  { name: 'Faber-Castell', pattern: /\bfaber[\s-]?castell\b/i },
  { name: 'Camlin', pattern: /\bcamlin\b/i },
  { name: 'Kangaro', pattern: /\bkangaro\b/i },
  { name: 'A4 Copy Paper', pattern: /\ba4\s+(copy\s+)?paper\b/i },
  { name: 'Laser Toner Cartridges', pattern: /\b(laser\s+)?toner\s+cartridge/i },
  { name: 'Industrial Dustbins', pattern: /\bindustrial\s+dustbin/i },
  { name: 'Tissue Paper Napkins', pattern: /\btissue\s+paper/i },
  { name: 'BOPP Packing Tape', pattern: /\bbopp\s+(packing\s+)?tape/i },
  { name: 'Paper Shredders', pattern: /\bpaper\s+shredder/i },
  { name: 'Lamination Machines', pattern: /\blamination\s+machine/i },
];

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x2019;|&#8217;/gi, "'")
    .replace(/&#x2014;|&#8212;/gi, '—')
    .replace(/&#x2013;|&#8211;/gi, '–');
}

function stripTagsAndMarkdown(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~#>]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTextFromAst(node: unknown): string {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) {
    return node.map(extractTextFromAst).filter(Boolean).join('\n');
  }
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text;
    if (Array.isArray(obj.children)) {
      const inner = obj.children.map(extractTextFromAst).filter(Boolean).join(' ');
      if (obj.type === 'heading') {
        const level = typeof obj.level === 'number' ? Math.min(6, Math.max(1, obj.level)) : 2;
        return `${'#'.repeat(level)} ${inner}`;
      }
      if (obj.type === 'ordered-list') {
        return obj.children
          .map((child, idx) => `${idx + 1}. ${extractTextFromAst(child).trim()}`)
          .join('\n');
      }
      if (obj.type === 'unordered-list') {
        return obj.children
          .map((child) => `- ${extractTextFromAst(child).trim()}`)
          .join('\n');
      }
      return inner;
    }
  }
  return '';
}

function normalizeBodyToStructuredLines(input: BlogSchemaInput): { rawText: string; html: string } {
  let rawText = '';
  let html = typeof input.htmlContent === 'string' ? input.htmlContent : '';

  if (typeof input.content === 'string' && input.content.trim()) {
    rawText = input.content;
    if (!html && /<[a-z][\s\S]*>/i.test(input.content)) {
      html = input.content;
    }
  } else if (Array.isArray(input.content)) {
    rawText = extractTextFromAst(input.content);
  } else if (html) {
    rawText = html
      .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|blockquote)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<h([1-6])[^>]*>/gi, (_, lvl) => `\n${'#'.repeat(Number(lvl))} `)
      .replace(/<[^>]+>/g, '');
  }

  return { rawText: decodeHtmlEntities(rawText), html };
}

function extractFaqPairs(rawText: string, html: string): FaqPair[] {
  const pairs: FaqPair[] = [];
  const seenQuestions = new Set<string>();

  const pushPair = (rawQ: string, rawA: string) => {
    const q = stripTagsAndMarkdown(rawQ).replace(/^(q|question)\s*[:.-]\s*/i, '').trim();
    const a = stripTagsAndMarkdown(rawA).replace(/^(a|answer)\s*[:.-]\s*/i, '').trim();
    if (q.length < 10 || a.length < 20) return;
    if (!q.endsWith('?') && !/^(what|how|why|when|where|which|who|can|do|does|is|are|should|will)\b/i.test(q)) {
      return;
    }
    const finalQ = q.endsWith('?') ? q : `${q}?`;
    const key = finalQ.toLowerCase();
    if (seenQuestions.has(key)) return;
    seenQuestions.add(key);
    pairs.push({ question: finalQ, answer: a.slice(0, 600) });
  };

  // 1. HTML <details><summary>...</summary>...</details>
  if (html) {
    const detailsRegex = /<details[^>]*>[\s\S]*?<summary[^>]*>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/gi;
    let m: RegExpExecArray | null;
    while ((m = detailsRegex.exec(html)) !== null) {
      pushPair(m[1], m[2]);
    }

    // 2. HTML Headings ending in '?' followed by <p>...</p>
    const htmlHeadingFaqRegex = /<h[2-5][^>]*>([\s\S]*?\?)\s*<\/h[2-5]>\s*<p[^>]*>([\s\S]*?)<\/p>/gi;
    while ((m = htmlHeadingFaqRegex.exec(html)) !== null) {
      pushPair(m[1], m[2]);
    }
  }

  // 3. Markdown / Plain-text Q: ... / A: ... or Heading? followed by paragraph
  const lines = rawText.split(/\r?\n/).map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;

    // Explicit Q: ... followed by A: ...
    if (/^(?:\*\*)?(?:q|question)\s*\d*\s*[:.-]/i.test(line)) {
      const answerLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && lines[j] && !/^(?:\*\*)?(?:q|question)\s*\d*\s*[:.-]|^#{1,6}\s/i.test(lines[j])) {
        answerLines.push(lines[j]);
        j++;
      }
      if (answerLines.length > 0) {
        pushPair(line, answerLines.join(' '));
      }
      continue;
    }

    // Markdown heading or bold question ending in '?'
    const isHeadingQ = /^#{2,5}\s+.+\?\s*$/.test(line);
    const isBoldQ = /^\*\*[^*]+\?\*\*\s*$/.test(line);
    if (isHeadingQ || isBoldQ) {
      const answerLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !lines[j]) j++; // skip blank lines after heading
      while (
        j < lines.length &&
        lines[j] &&
        !/^#{1,6}\s/.test(lines[j]) &&
        !/^\*\*[^*]+\?\*\*\s*$/.test(lines[j])
      ) {
        answerLines.push(lines[j]);
        j++;
      }
      if (answerLines.length > 0) {
        pushPair(line, answerLines.join(' '));
      }
    }
  }

  // Require at least 2 real Q&As (or 1 if the post explicitly has an FAQ section heading)
  const hasExplicitFaqHeading = /\b(faq|frequently asked questions|common questions)\b/i.test(rawText);
  if (pairs.length >= 2 || (pairs.length === 1 && hasExplicitFaqHeading)) {
    return pairs.slice(0, 10);
  }
  return [];
}

function extractHowToSteps(title: string, rawText: string, html: string): HowToStepItem[] {
  const steps: HowToStepItem[] = [];
  const seen = new Set<string>();

  const pushStep = (rawStep: string) => {
    const cleaned = stripTagsAndMarkdown(rawStep)
      .replace(/^(?:step\s*\d+\s*[:.-]?\s*|\d+[.)]\s+)/i, '')
      .trim();
    if (cleaned.length < 15) return;
    const key = cleaned.toLowerCase().slice(0, 60);
    if (seen.has(key)) return;
    seen.add(key);

    // Split into concise step name + body if "Name: description" or "Name - description"
    const colonMatch = cleaned.match(/^([^:–—-]{4,80})\s*[:–—-]\s+(.{10,})$/);
    if (colonMatch) {
      steps.push({
        name: colonMatch[1].trim(),
        text: colonMatch[2].trim().slice(0, 400),
      });
    } else {
      const shortName = cleaned.length > 72 ? `${cleaned.slice(0, 69).trim()}...` : cleaned;
      steps.push({
        name: shortName,
        text: cleaned.slice(0, 400),
      });
    }
  };

  // 1. Explicit "Step 1: ..." / "Step 2: ..." lines
  const stepRegex = /(?:^|\n)\s*(?:#{2,4}\s*)?(?:\*\*)?step\s+(\d+)\s*[:.-]\s*([^\n]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = stepRegex.exec(rawText)) !== null) {
    pushStep(m[2]);
  }

  // 2. HTML <ol><li>...</li></ol> lists (only if post is instructional / how-to / guide / checklist)
  const isInstructionalPost =
    steps.length >= 3 ||
    /\b(how to|step[\s-]?by[\s-]?step|guide to|checklist|steps to|process)\b/i.test(`${title}\n${rawText.slice(0, 600)}`);

  if (steps.length < 3 && isInstructionalPost) {
    if (html) {
      const olMatch = html.match(/<ol[^>]*>([\s\S]*?)<\/ol>/i);
      if (olMatch) {
        const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
        while ((m = liRegex.exec(olMatch[1])) !== null) {
          pushStep(m[1]);
        }
      }
    }

    if (steps.length < 3) {
      const lines = rawText.split(/\r?\n/);
      let run: string[] = [];
      for (const line of lines) {
        const trimmed = line.trim();
        if (/^\d+[.)]\s+\S/.test(trimmed)) {
          run.push(trimmed);
        } else if (trimmed === '') {
          if (run.length >= 3) break;
        } else if (run.length > 0 && run.length < 3) {
          run = [];
        }
      }
      if (run.length >= 3) {
        for (const item of run) pushStep(item);
      }
    }
  }

  return steps.length >= 3 ? steps.slice(0, 12) : [];
}

function toSafeIsoDate(value?: string): string {
  if (!value) return new Date().toISOString();
  const parsed = new Date(value);
  return isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

const GENERIC_ICON_PATTERN = /(?:android-chrome|apple-icon|favicon|\/icon\.(?:png|svg))/i;
const DEFAULT_LANDSCAPE_BLOG_IMAGE = '/images/categories/office-supplies-stationery.jpg';

function toAbsoluteHttpsUrl(rawUrl?: string, fallbackPath: string = DEFAULT_LANDSCAPE_BLOG_IMAGE): string {
  const base = SITE_CONFIG.url.replace(/\/+$/, '');
  const fallback = `${base}${fallbackPath.startsWith('/') ? fallbackPath : `/${fallbackPath}`}`;
  if (!rawUrl || !rawUrl.trim()) return fallback;
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('http://')) return trimmed.replace(/^http:\/\//i, 'https://');
  return `${base}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`;
}

function isDisallowedImageUri(url: string): boolean {
  return /^(?:blob:|data:)/i.test(url.trim());
}

function extractFirstBodyImage(rawText: string, html: string): string | undefined {
  if (html) {
    const imgMatch = html.match(/<img[^>]+src=["']([^"']+)["']/i);
    if (imgMatch?.[1] && !GENERIC_ICON_PATTERN.test(imgMatch[1]) && !isDisallowedImageUri(imgMatch[1])) {
      return imgMatch[1].trim();
    }
  }
  const mdMatch = rawText.match(/!\[[^\]]*\]\(([^)\s]+)\)/);
  if (mdMatch?.[1] && !GENERIC_ICON_PATTERN.test(mdMatch[1]) && !isDisallowedImageUri(mdMatch[1])) {
    return mdMatch[1].trim();
  }
  return undefined;
}

function resolvePreferredFeaturedImage(input: BlogSchemaInput, rawText: string, html: string): string {
  const candidates = [
    input.featuredImage,
    input.imageUrl,
    input.ogImage,
    extractFirstBodyImage(rawText, html),
  ];

  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed && !GENERIC_ICON_PATTERN.test(trimmed) && !isDisallowedImageUri(trimmed)) {
      return toAbsoluteHttpsUrl(trimmed, DEFAULT_LANDSCAPE_BLOG_IMAGE);
    }
  }

  return toAbsoluteHttpsUrl(DEFAULT_LANDSCAPE_BLOG_IMAGE, DEFAULT_LANDSCAPE_BLOG_IMAGE);
}

/**
 * Generates a content-matched JSON-LD @graph strictly from an individual blog post's
 * real title, metadata, and body content — never inventing missing cities, FAQs, or steps.
 */
export function generateBlogSchemaGraph(input: BlogSchemaInput): BlogSchemaResult {
  const cleanSlug = (input.slug || '')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/^blogs?\//i, '');
  const canonicalUrl = input.canonicalUrl?.trim() || getCanonicalUrl(`/blog/${cleanSlug || 'article'}`);
  const title = (input.title || 'Office Bazzar Procurement Guide').trim();
  const cleanDescription =
    (input.seoDescription || input.excerpt || '')
      .replace(/\s*\[\.\.\.\]\s*$/, '')
      .trim() || `${title} — Office Bazzar.`;

  const { rawText, html } = normalizeBodyToStructuredLines(input);
  const imageUrl = resolvePreferredFeaturedImage(input, rawText, html);
  const datePublished = toSafeIsoDate(input.publishedIsoDate || input.publishedDate);
  const dateModified = toSafeIsoDate(input.modifiedIsoDate || input.updatedAt || datePublished);
  const fullAnalysisText = `${title}\n${cleanDescription}\n${(input.tags || []).join(' ')}\n${input.category || ''}\n${rawText}`;

  // 1. Detect real target cities mentioned in this specific post
  const detectedCities = TARGET_CITIES.filter((c) => c.pattern.test(fullAnalysisText)).map(
    (c) => c.canonical
  );

  // 2. Detect real topics, category, SKU codes & product/brand mentions strictly from this specific post
  const detectedTopics = Array.from(
    new Set([
      ...(input.category?.trim() ? [input.category.trim()] : []),
      ...TOPIC_CATALOG.filter((t) => t.pattern.test(fullAnalysisText)).map((t) => t.name),
    ])
  );
  const detectedSkus = Array.from(
    new Set((fullAnalysisText.match(/\bOB-[A-Z]{2,5}-\d{1,6}\b/g) || []).map((s) => s.toUpperCase()))
  );
  const detectedMentions = Array.from(
    new Set([
      ...BRAND_PRODUCT_MENTIONS.filter((m) => m.pattern.test(fullAnalysisText)).map((m) => m.name),
      ...detectedSkus,
    ])
  );

  // 3. Strictly case-insensitive deduplicated keywords (splits comma-separated strings too)
  const rawKeywordSources = [
    input.focusKeyword,
    input.secondaryKeywords,
    ...(Array.isArray(input.tags) ? input.tags : []),
    input.category,
  ];
  const dedupedKeywordsMap = new Map<string, string>();
  for (const source of rawKeywordSources) {
    if (typeof source !== 'string') continue;
    for (const part of source.split(',')) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (!cleaned) continue;
      const lower = cleaned.toLowerCase();
      if (!dedupedKeywordsMap.has(lower)) {
        dedupedKeywordsMap.set(lower, cleaned);
      }
    }
  }
  const uniqueKeywords = Array.from(dedupedKeywordsMap.values());

  // 4. Build BlogPosting node
  const normalizedOrgUrl = SITE_CONFIG.url.replace(/\/+$/, '');
  const orgId = `${normalizedOrgUrl}/#organization`;
  const logoId = `${normalizedOrgUrl}/#logo`;
  const authorName = (input.author || 'Office Bazzar').trim();
  const isOfficeBazzarAuthor = /office\s*bazzar/i.test(authorName);

  const blogPosting: Record<string, unknown> = {
    '@type': 'BlogPosting',
    '@id': `${canonicalUrl}#blogposting`,
    headline: title,
    description: cleanDescription,
    image: [imageUrl],
    datePublished,
    dateModified,
    inLanguage: 'en-IN',
    author: isOfficeBazzarAuthor
      ? {
          '@type': 'Organization',
          '@id': orgId,
          name: 'Office Bazzar',
          url: normalizedOrgUrl,
        }
      : {
          '@type': 'Person',
          name: authorName,
        },
    publisher: {
      '@type': 'Organization',
      '@id': orgId,
      name: 'Office Bazzar',
      url: normalizedOrgUrl,
      logo: {
        '@type': 'ImageObject',
        '@id': logoId,
        url: toAbsoluteHttpsUrl(SITE_CONFIG.logoUrl, SITE_CONFIG.logoUrl),
      },
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': canonicalUrl,
    },
  };

  if (input.category?.trim()) {
    blogPosting.articleSection = input.category.trim();
  }
  if (uniqueKeywords.length > 0) {
    blogPosting.keywords = uniqueKeywords.join(', ');
  }
  if (detectedCities.length > 0) {
    blogPosting.spatialCoverage = detectedCities.map((city) => ({
      '@type': 'City',
      name: city,
      containedInPlace: {
        '@type': 'Country',
        name: 'India',
      },
    }));
  }
  if (detectedTopics.length > 0) {
    blogPosting.about = detectedTopics.map((name) => ({
      '@type': 'Thing',
      name,
    }));
  }
  if (detectedMentions.length > 0) {
    blogPosting.mentions = detectedMentions.map((name) => ({
      '@type': 'Thing',
      name,
    }));
  }

  // 5. Build BreadcrumbList node
  const breadcrumbList: Record<string, unknown> = {
    '@type': 'BreadcrumbList',
    '@id': `${canonicalUrl}#breadcrumb`,
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Home',
        item: `${SITE_CONFIG.url}/`,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Blog',
        item: `${SITE_CONFIG.url}/blog`,
      },
      {
        '@type': 'ListItem',
        position: 3,
        name: title,
        item: canonicalUrl,
      },
    ],
  };

  const graph: Record<string, unknown>[] = [blogPosting, breadcrumbList];
  const detectedTypes: string[] = ['BlogPosting', 'BreadcrumbList'];

  // 6. Conditional FAQPage (ONLY when genuine Q&A blocks exist in the post body)
  const faqPairs = extractFaqPairs(rawText, html);
  if (faqPairs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      '@id': `${canonicalUrl}#faq`,
      inLanguage: 'en-IN',
      mainEntity: faqPairs.map((pair) => ({
        '@type': 'Question',
        name: pair.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: pair.answer,
        },
      })),
    });
    detectedTypes.push('FAQPage');
  }

  // 7. Conditional HowTo (ONLY when clear numbered step-by-step instructions exist)
  const howToSteps = extractHowToSteps(title, rawText, html);
  if (howToSteps.length > 0) {
    graph.push({
      '@type': 'HowTo',
      '@id': `${canonicalUrl}#howto`,
      name: title,
      description: cleanDescription,
      inLanguage: 'en-IN',
      step: howToSteps.map((s, idx) => ({
        '@type': 'HowToStep',
        position: idx + 1,
        name: s.name,
        text: s.text,
      })),
    });
    detectedTypes.push('HowTo');
  }

  return {
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': graph,
    },
    detectedTypes,
    detectedCities,
    detectedTopics,
    detectedMentions,
    faqCount: faqPairs.length,
    howToStepCount: howToSteps.length,
  };
}

export const generateBlogSchemaMarkup = generateBlogSchemaGraph;
