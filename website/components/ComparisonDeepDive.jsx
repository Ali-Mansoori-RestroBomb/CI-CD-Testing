'use client';

import { motion } from 'framer-motion';
import ScrollReveal from '@/components/ui/ScrollReveal';
import Button from '@/components/ui/Button';
import InnerPageLayout from '@/components/InnerPageLayout';
import StructuredData from '@/components/StructuredData';
import QuickAnswer from '@/components/QuickAnswer';
import { breadcrumbSchema, faqPageSchema, articleSchema } from '@/lib/seo/schema';
import { PAGE_FAQS } from '@/data/page-faqs';
import { REVIEW_DISCLAIMER } from '@/data/competitors';

/* StarRating deleted along with its only caller. It hardcoded `filled={1}`
   beside every quote, which asserted a one-star rating for reviews whose
   rating we never recorded — and for several that were not reviews at all. */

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
      {/* Rendered only when there are quotes with a real platform and year
          behind them. This block used to caption every quote "Real reviews
          from Capterra, SoftwareSuggest, and TrustRadius" and draw a one-star
          rating beside it — including for quotes attributed to "Industry
          analysis" and "Multiple user reports", which are not reviews, are not
          from those platforms, and were never one star. */}
      <section className={`bg-white py-16 sm:py-24 ${realComplaints.length === 0 ? 'hidden' : ''}`}>
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Published reviews of {name}
            </h2>
            <p className="mx-auto mb-12 max-w-2xl text-center text-sm text-gray-500">
              {REVIEW_DISCLAIMER}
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
                <p className="text-sm sm:text-base text-gray-700 italic leading-relaxed">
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
              Compare the list, not the pitch
            </h2>
            <p className="mx-auto mb-12 max-w-2xl text-center text-gray-500">
              What we do, and the question worth asking {name} about each one. We have not
              filled in their column for them — take the questions and get the answers from
              the source.
            </p>
          </ScrollReveal>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="overflow-x-auto rounded-2xl border border-gray-200 bg-white"
          >
            <div className="grid min-w-[540px] grid-cols-3 gap-px bg-gray-200">
              <div className="bg-white p-4 font-semibold text-gray-900">What to compare</div>
              <div className="bg-primary-50 p-4 font-semibold text-primary-700">RestroBomb</div>
              <div className="bg-white p-4 font-semibold text-gray-600">Ask {name}</div>

              {/* The third column is a question, not a claim. We can
                  substantiate everything we say about ourselves; we cannot
                  substantiate a feature matrix about somebody else's product,
                  and the previous version of this table did not try — it just
                  asserted. See data/competitors.js. */}
              {comparisonRows.map((row, i) => (
                <div key={i} className="contents">
                  <div className="bg-white p-4 text-sm font-medium text-gray-700">{row.feature}</div>
                  <div className="bg-primary-50/50 p-4 text-sm text-gray-800">{row.restrobomb}</div>
                  <div className="bg-white p-4 text-sm italic text-gray-500">“{row.ask}”</div>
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
