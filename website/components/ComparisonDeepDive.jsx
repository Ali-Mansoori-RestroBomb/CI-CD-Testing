'use client';

import { motion } from 'framer-motion';
import ScrollReveal from '@/components/ui/ScrollReveal';
import Button from '@/components/ui/Button';
import InnerPageLayout from '@/components/InnerPageLayout';
import StructuredData from '@/components/StructuredData';
import QuickAnswer from '@/components/QuickAnswer';
import { breadcrumbSchema, faqPageSchema, articleSchema } from '@/lib/seo/schema';
import { PAGE_FAQS } from '@/data/page-faqs';

function StarRating({ filled = 1, total = 5 }) {
  return (
    <div className="flex gap-0.5">
      {Array.from({ length: total }, (_, i) => (
        <svg key={i} className={`h-3.5 w-3.5 ${i < filled ? 'text-yellow-400' : 'text-gray-300'}`} fill="currentColor" viewBox="0 0 20 20">
          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
        </svg>
      ))}
    </div>
  );
}

export default function ComparisonDeepDive({ competitor, slug: slugProp }) {
  const {
    name, heroHeadline, heroSubtitle, realComplaints, metaTitle, metaDescription,
    comparisonRows, whySwitch, migrationSteps, priceRange,
  } = competitor;

  const slug = slugProp || competitor.slug;
  const vsUrl = `/vs/${slug}`;

  const orgSchema = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: 'RestroBomb',
    url: 'https://restrobomb.com',
    description: 'Restaurant management software with QR ordering, kitchen display, and AI analytics',
    areaServed: 'IN',
  };

  const breadcrumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Compare', url: '/#comparison' },
    { name: `vs ${name}`, url: vsUrl },
  ]);

  const article = articleSchema({
    title: metaTitle || `RestroBomb vs ${name}`,
    description:
      metaDescription ||
      `Side-by-side comparison of RestroBomb and ${name}: pricing, features, reliability, and migration steps for Indian restaurants.`,
    url: vsUrl,
    datePublished: '2026-05-24',
  });

  const tailFaqs = PAGE_FAQS[vsUrl] || [];
  const faqSchema = tailFaqs.length > 0 ? faqPageSchema(tailFaqs) : null;

  // Build a concise QuickAnswer pulling from the first 1-2 whySwitch entries
  const quickAnswerText = (() => {
    const firstTwo = (whySwitch || []).slice(0, 2);
    if (firstTwo.length === 0) {
      return `RestroBomb is a flat-priced, cloud-native alternative to ${name} with QR ordering, KDS, AI Brain and inventory built in.`;
    }
    const parts = firstTwo
      .map((w) => `${w.title.replace(/[—–]/g, '-')}: ${w.description}`)
      .join(' ');
    return `${parts} Plans from ₹999/mo, no commission, no lock-in.`;
  })();

  return (
    <InnerPageLayout breadcrumbs={[{ label: 'Compare', href: '/#comparison' }, { label: `vs ${name}` }]}>
      <StructuredData data={orgSchema} />
      <StructuredData data={breadcrumbs} />
      <StructuredData data={article} />
      {faqSchema && <StructuredData data={faqSchema} />}

      <div className="bg-[var(--color-surface)] pt-8">
        <QuickAnswer
          question={`RestroBomb vs ${name}: which is better?`}
          answer={quickAnswerText}
        />
      </div>

      {/* Hero */}
      <section className="bg-[var(--color-surface)] py-20 sm:py-28">
        <div className="mx-auto max-w-4xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-primary-500">
              Comparison
            </p>
            <h1 className="mb-4 text-3xl sm:text-5xl md:text-6xl font-semibold text-gray-900">
              {heroHeadline}
            </h1>
            <p className="text-lg sm:text-xl text-gray-500 max-w-2xl mx-auto">
              {heroSubtitle}
            </p>
          </ScrollReveal>
        </div>
      </section>

      {/* Real complaints */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              What {name} Users Actually Say
            </h2>
            <p className="mb-12 text-center text-gray-500">
              Real reviews from Capterra, SoftwareSuggest, and TrustRadius (2024-2025)
            </p>
          </ScrollReveal>

          <div className="grid gap-6 sm:grid-cols-2">
            {realComplaints.map((complaint, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="rounded-xl border border-gray-200 bg-gray-50 p-5 sm:p-6"
              >
                <StarRating filled={1} />
                <p className="mt-3 text-sm sm:text-base text-gray-700 italic leading-relaxed">
                  &ldquo;{complaint.quote}&rdquo;
                </p>
                <p className="mt-3 text-xs text-gray-400">
                  — {complaint.source}
                </p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Comparison table */}
      <section className="bg-gray-50 py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Feature-by-Feature Comparison
            </h2>
            <p className="mb-12 text-center text-gray-500">
              RestroBomb vs {name} — see every difference
            </p>
          </ScrollReveal>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="overflow-x-auto rounded-2xl border border-gray-200 bg-white"
          >
            <div className="grid min-w-[540px] grid-cols-3 gap-px bg-gray-200">
              <div className="bg-white p-4 font-semibold text-gray-900">Feature</div>
              <div className="bg-primary-50 p-4 font-semibold text-primary-700 text-center">RestroBomb</div>
              <div className="bg-white p-4 font-semibold text-gray-600 text-center">{name}</div>

              {comparisonRows.map((row, i) => (
                <div key={i} className="contents">
                  <div className="bg-white p-4 text-sm text-gray-700">{row.feature}</div>
                  <div className="bg-primary-50/50 p-4 text-sm text-gray-800 text-center font-medium">{row.restrobomb}</div>
                  <div className="bg-white p-4 text-sm text-gray-500 text-center">{row.competitor}</div>
                </div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Why switch */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-12 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Why Restaurants Switch to RestroBomb
            </h2>
          </ScrollReveal>

          <div className="grid gap-6 sm:grid-cols-2">
            {whySwitch.map((reason, i) => (
              <ScrollReveal key={i} delay={i * 0.1}>
                <div className="rounded-xl border border-gray-200 p-6">
                  <h3 className="mb-2 text-lg font-bold text-gray-900">{reason.title}</h3>
                  <p className="text-sm text-gray-600 leading-relaxed">{reason.description}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* Migration steps */}
      <section className="bg-gray-50 py-16 sm:py-24">
        <div className="mx-auto max-w-3xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Switch in 5 Minutes
            </h2>
            <p className="mb-12 text-center text-gray-500">
              Migrating from {name} is simple
            </p>
          </ScrollReveal>

          <div className="space-y-4">
            {migrationSteps.map((step, i) => (
              <ScrollReveal key={i} delay={i * 0.08}>
                <div className="flex items-start gap-4 rounded-xl bg-white border border-gray-200 p-5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-600 text-sm font-bold text-white">
                    {i + 1}
                  </span>
                  <p className="text-sm sm:text-base text-gray-700 pt-1">{step}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* Tail FAQ (from PAGE_FAQS) */}
      {tailFaqs.length > 0 && (
        <section className="bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-5 sm:px-6">
            <ScrollReveal>
              <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
                RestroBomb vs {name} — FAQ
              </h2>
              <p className="mb-10 text-center text-gray-500">
                Common questions about switching from {name}.
              </p>
            </ScrollReveal>
            <dl className="space-y-6">
              {tailFaqs.map((f, i) => (
                <div
                  key={i}
                  className="rounded-xl border border-gray-200 bg-gray-50 p-5 sm:p-6"
                >
                  <dt className="text-base sm:text-lg font-semibold text-gray-900">
                    {f.question}
                  </dt>
                  <dd className="mt-2 text-sm sm:text-base text-gray-600 leading-relaxed">
                    {f.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      )}

      {/* CTA */}
      <section className="bg-surface-base py-16 sm:py-24">
        <div className="mx-auto max-w-3xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <h2 className="mb-4 text-2xl sm:text-4xl font-bold text-text-primary">
              Ready to switch from {name}?
            </h2>
            <p className="mb-8 text-text-tertiary">
              Free trial. No credit card. Setup in 2 minutes.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button href="/#lead-form" variant="primary" className="text-base px-8 py-3.5">
                Start Free Trial
              </Button>
              <Button href="/roi-calculator" variant="ghost" className="text-base px-8 py-3.5 border border-surface-border">
                Calculate Your ROI
              </Button>
            </div>
          </ScrollReveal>
        </div>
      </section>
    </InnerPageLayout>
  );
}
