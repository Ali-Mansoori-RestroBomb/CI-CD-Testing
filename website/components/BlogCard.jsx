'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';

const CATEGORY_COLORS = {
  Operations: 'bg-blue-50 text-blue-600 border-blue-200',
  Technology: 'bg-purple-50 text-purple-600 border-purple-200',
  Growth: 'bg-green-50 text-green-600 border-green-200',
  Industry: 'bg-primary-50 text-primary-600 border-primary-200',
};

export default function BlogCard({
  slug,
  title,
  description,
  date,
  category,
  readTime,
}) {
  const colorClass =
    CATEGORY_COLORS[category] ||
    'bg-gray-100 text-gray-600 border-gray-200';

  return (
    <Link href={`/blog/${slug}`} className="group block h-full">
      <motion.article
        whileHover={{ y: -2 }}
        transition={{ duration: 0.25, ease: 'easeOut' }}
        className="flex h-full flex-col rounded-2xl border border-gray-200 bg-white p-6 sm:p-8 transition-colors duration-300 group-hover:border-primary-600/40"
      >
        {/* Category + Read time */}
        <div className="mb-4 flex items-center gap-3">
          <span
            className={`inline-block rounded-full border px-3 py-0.5 text-xs font-medium ${colorClass}`}
          >
            {category}
          </span>
          <span className="text-xs text-gray-500">{readTime}</span>
        </div>

        {/* Title */}
        <h3 className="mb-3 text-lg font-semibold leading-snug text-gray-900 transition-colors duration-300 group-hover:text-primary-600 sm:text-xl">
          {title}
        </h3>

        {/* Description */}
        <p className="mb-6 flex-1 text-sm leading-relaxed text-gray-500">
          {description}
        </p>

        {/* Date + arrow */}
        <div className="flex items-center justify-between">
          <time className="text-xs text-gray-400">{date}</time>
          <span className="inline-flex items-center text-sm font-medium text-primary-600 transition-transform duration-300 group-hover:translate-x-1">
            Read&nbsp;&rarr;
          </span>
        </div>
      </motion.article>
    </Link>
  );
}
