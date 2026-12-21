import React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowRight, Calendar, Clock } from 'lucide-react';

interface HomeBlogSectionProps {
  posts?: Array<{
    id: string;
    slug: string;
    title: string;
    category: string;
    excerpt: string;
    publishedDate: string;
    readTime: string;
    imageUrl: string;
  }>;
}

export default function HomeBlogSection({ posts: incomingPosts }: HomeBlogSectionProps = {}) {
  const posts = incomingPosts && incomingPosts.length > 0 ? incomingPosts.slice(0, 3) : [];
  if (posts.length === 0) return null;

  return (
    <section className="w-full py-6 sm:py-12 lg:py-16 bg-white border-b border-slate-100 overflow-x-clip">
      <div className="w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 xl:px-10">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 sm:mb-8 gap-2 sm:gap-3 pb-3 border-b border-slate-100">
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">
              Latest Insights
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Tips, guides and insights to optimise your workplace.
            </p>
          </div>

          <Link
            href="/blog"
            className="inline-flex items-center gap-1 text-xs sm:text-sm font-semibold text-[#16a34a] hover:text-[#15803d] transition-colors group"
          >
            <span>View All Blogs</span>
            <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        {/* Horizontal snap-peek carousel on phones (< 640px), 2/3-column grid on tablet/desktop */}
        <div className="flex items-stretch overflow-x-auto snap-x snap-mandatory gap-3 -mx-4 px-4 pb-2 mobile-snap-rail sm:mx-0 sm:px-0 sm:pb-0 sm:grid sm:grid-cols-2 lg:grid-cols-3 sm:gap-5 mobile-reveal-once">
          {posts.map((post) => {
            const cleanSlug = (post.slug || '')
              .trim()
              .replace(/^\/+|\/+$/g, '')
              .replace(/^blogs?\//i, '');
            const canonicalHref = `/blog/${encodeURIComponent(cleanSlug)}`;
            return (
            <article
              key={post.id}
              className="w-[80vw] max-w-[295px] min-w-0 shrink-0 snap-start sm:w-auto sm:max-w-none group flex flex-col bg-white rounded-xl sm:rounded-2xl border border-slate-200/90 overflow-hidden hover:border-slate-300 transition-all duration-300 hover:shadow-lg hover:-translate-y-1 active:scale-[0.98] sm:active:scale-100 h-full"
            >
              {/* Scaled Image Container */}
              <Link
                href={canonicalHref}
                className="relative w-full h-36 sm:h-40 bg-slate-100 overflow-hidden block flex-shrink-0"
                aria-label={post.title}
              >
                <Image
                  src={post.imageUrl}
                  alt={post.title}
                  fill
                  loading="lazy"
                  className="object-cover object-center transition-transform duration-500 group-hover:scale-105"
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                />
                <div className="absolute top-2.5 left-2.5 bg-white/90 backdrop-blur-md px-2 py-0.5 rounded-md text-[10px] font-semibold text-slate-700 shadow-2xs">
                  {post.category}
                </div>
              </Link>

              {/* Card Body with strict flex alignment */}
              <div className="p-3.5 sm:p-4 flex-1 flex flex-col justify-between">
                <div>
                  {/* Date & Read Time */}
                  <div className="flex items-center gap-2 text-[11px] text-slate-400 mb-1.5 h-4">
                    <span className="flex items-center gap-1">
                      <Calendar className="w-3 h-3 text-slate-400" />
                      {post.publishedDate}
                    </span>
                    <span>•</span>
                    <span className="flex items-center gap-1">
                      <Clock className="w-3 h-3 text-slate-400" />
                      {post.readTime}
                    </span>
                  </div>

                  {/* Title */}
                  <h3 className="text-xs sm:text-sm font-bold text-slate-900 group-hover:text-[#004b87] transition-colors line-clamp-2 leading-snug min-h-[36px] flex items-start">
                    <Link href={canonicalHref}>
                      {post.title}
                    </Link>
                  </h3>

                  {/* Description Excerpt */}
                  <p className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed min-h-[32px]">
                    {post.excerpt}
                  </p>
                </div>

                {/* Navy Blue "Read More" Button */}
                <div className="mt-3.5 pt-3 border-t border-slate-100">
                  <Link
                    href={canonicalHref}
                    className="w-full min-h-[40px] py-2 px-3 rounded-lg sm:rounded-xl bg-[#004b87] hover:bg-[#003866] active:bg-[#002f57] border border-[#004b87] text-white flex items-center justify-center gap-2 text-xs sm:text-[13px] font-bold shadow-2xs transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#004b87] focus-visible:ring-offset-2"
                  >
                    <span>Read More</span>
                    <ArrowRight className="w-3.5 h-3.5 text-white transition-transform duration-200 group-hover:translate-x-1" />
                  </Link>
                </div>
              </div>
            </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
