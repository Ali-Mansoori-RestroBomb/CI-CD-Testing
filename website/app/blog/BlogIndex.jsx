'use client';

import { useState } from 'react';
import InnerPageLayout from '@/components/InnerPageLayout';
import BlogCard from '@/components/BlogCard';
import ScrollReveal from '@/components/ui/ScrollReveal';
import { motion } from 'framer-motion';

const CATEGORIES = ['All', 'Operations', 'Technology', 'Growth', 'Industry'];

export default function BlogIndex({ posts }) {
  const [activeCategory, setActiveCategory] = useState('All');

  const filtered =
    activeCategory === 'All'
      ? posts
      : posts.filter((p) => p.category === activeCategory);

  return (
    <InnerPageLayout breadcrumbs={[{ label: 'Blog' }]}>
      {/* Hero */}
      <section className="bg-[var(--color-surface)] py-20 sm:py-28">
        <div className="mx-auto max-w-4xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-primary-500">
              Blog
            </p>
            <h1 className="mb-4 text-3xl sm:text-5xl md:text-6xl font-semibold text-gray-900">
              Restaurant Technology Tips & Guides
            </h1>
            <p className="text-lg text-gray-500 max-w-2xl mx-auto">
              Actionable insights for Indian cafe and restaurant owners — QR ordering, KDS, AI, inventory, and growth strategies.
            </p>
          </ScrollReveal>
        </div>
      </section>

      {/* Category filter */}
      <section className="bg-[var(--color-surface)] border-b border-gray-200">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <div className="flex gap-2 overflow-x-auto pb-4 pt-2 scrollbar-hide">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                onClick={() => setActiveCategory(cat)}
                className={`shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-all ${
                  activeCategory === cat
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:text-gray-900 hover:bg-gray-200'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Blog grid */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-6xl px-5 sm:px-6">
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((post, i) => (
              <ScrollReveal key={post.slug} delay={i * 0.05}>
                <BlogCard
                  slug={post.slug}
                  title={post.title}
                  description={post.metaDescription}
                  date={post.date}
                  category={post.category}
                  readTime={post.readTime}
                />
              </ScrollReveal>
            ))}
          </div>

          {filtered.length === 0 && (
            <p className="text-center text-gray-500 py-12">
              No posts in this category yet.
            </p>
          )}
        </div>
      </section>
    </InnerPageLayout>
  );
}
