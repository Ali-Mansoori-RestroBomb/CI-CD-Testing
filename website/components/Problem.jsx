'use client';
import ScrollReveal from './ui/ScrollReveal';
import { useSegment } from '../context/SegmentContext';
import Link from 'next/link';
import { PAIN_POINTS_QSR, PAIN_POINTS_RESTAURANT, CLOSING_LINE } from '@/data/painPoints';

const PLATFORM_COLORS = {
  'Google Reviews': 'bg-gray-100 text-gray-500 border-gray-200',
  'Zomato': 'bg-gray-100 text-gray-500 border-gray-200',
  'TripAdvisor': 'bg-gray-100 text-gray-500 border-gray-200',
  'SoftwareSuggest 2025': 'bg-gray-100 text-gray-500 border-gray-200',
};

function StarRating({ count, max = 5 }) {
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: max }, (_, i) => (
        <svg
          key={i}
          className={`h-3.5 w-3.5 ${i < count ? 'text-yellow-500' : 'text-gray-200'}`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
        </svg>
      ))}
    </div>
  );
}

function ReviewCard({ quote, source, platform, stars, index }) {
  const platformClass = PLATFORM_COLORS[platform] || 'bg-gray-100 text-gray-500 border-gray-200';
  return (
    <ScrollReveal delay={index * 0.1}>
      <div className="group relative rounded-xl border border-gray-200 bg-white p-5 sm:p-6 transition-colors hover:border-gray-300">
        {/* Star rating */}
        <StarRating count={stars} />

        {/* Quote */}
        <p className="mt-3 text-base italic leading-relaxed text-gray-700 sm:text-lg">
          &ldquo;{quote}&rdquo;
        </p>

        {/* Source + Platform */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <span className="text-sm text-gray-500">{source}</span>
          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${platformClass}`}>
            {platform}
          </span>
        </div>
      </div>
    </ScrollReveal>
  );
}

export default function Problem() {
  const { isQSR } = useSegment();
  const PAINS = isQSR ? PAIN_POINTS_QSR : PAIN_POINTS_RESTAURANT;
  const headline = 'Sound familiar?';
  const intro = isQSR
    ? 'Real reviews from real customers at cafes just like yours.'
    : 'Real reviews from real customers and real restaurant software users.';

  return (
    <section id="problem" className="relative bg-[var(--color-surface)] py-24 sm:py-28 md:py-36 overflow-hidden">
      <div className="relative mx-auto max-w-3xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-red-500/80">
            {isQSR ? 'The daily struggle' : 'The brutal truth'}
          </p>
          <h2 className="mb-6 text-3xl font-bold leading-tight text-gray-900 sm:text-4xl md:text-5xl md:leading-tight">
            {headline}
          </h2>
          <p className="mb-14 text-lg text-gray-500 leading-relaxed">
            {intro}
          </p>
        </ScrollReveal>

        <div className="space-y-4 sm:space-y-5">
          {PAINS.map((item, i) => (
            <ReviewCard
              key={i}
              quote={item.quote}
              source={item.source}
              platform={item.platform}
              stars={item.stars}
              index={i}
            />
          ))}
        </div>

        <ScrollReveal delay={0.4}>
          <p className="mt-14 text-center text-lg font-bold text-gray-800 sm:text-xl">
            {CLOSING_LINE}
          </p>
          <div className="mt-8 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
            <Link
              href="#solution"
              className="inline-flex items-center gap-2 rounded-full border border-primary-500/50 bg-primary-50 px-6 py-3.5 text-sm font-semibold text-primary-600 transition-colors hover:border-primary-500 hover:bg-primary-100"
            >
              See how RestroBomb solves this
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
              </svg>
            </Link>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
