'use client';

import { motion } from 'framer-motion';
import ScrollReveal from '@/components/ui/ScrollReveal';
import Button from '@/components/ui/Button';
import InnerPageLayout from '@/components/InnerPageLayout';
import FaqSection from '@/components/FaqSection';
import StructuredData from '@/components/StructuredData';
import QuickAnswer from '@/components/QuickAnswer';
import { breadcrumbSchema, faqPageSchema, productSchema } from '@/lib/seo/schema';
import { PAGE_FAQS } from '@/data/page-faqs';

export default function FeatureDeepDivePage({ feature, slug: slugProp }) {
  const {
    title, heroHeadline, heroTagline, description, metaTitle, metaDescription,
    keyBenefits, howItWorks, relatedFeatures, availableOn, faqs,
  } = feature;

  const slug = slugProp || feature.slug;
  const featureUrl = `/features/${slug}`;
  const labelFromMeta = metaTitle ? metaTitle.split('|')[0].trim() : heroHeadline;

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
    { name: 'Features', url: '/features' },
    { name: labelFromMeta, url: featureUrl },
  ]);

  const featureProduct = productSchema({
    name: `RestroBomb ${heroHeadline}`,
    description: metaDescription || description,
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '999',
      highPrice: '9599',
      url: `https://restrobomb.com${featureUrl}`,
    },
  });

  const tailFaqs = PAGE_FAQS[featureUrl] || [];
  const faqSchema = tailFaqs.length > 0 ? faqPageSchema(tailFaqs) : null;

  return (
    <InnerPageLayout breadcrumbs={[{ label: 'Features', href: '/#features' }, { label: heroHeadline }]}>
      <StructuredData data={orgSchema} />
      <StructuredData data={breadcrumbs} />
      <StructuredData data={featureProduct} />
      {faqSchema && <StructuredData data={faqSchema} />}

      <div className="bg-[var(--color-surface)] pt-8">
        <QuickAnswer
          question={heroHeadline}
          answer={metaDescription || description}
        />
      </div>

      {/* Hero */}
      <section className="bg-[var(--color-surface)] py-20 sm:py-28">
        <div className="mx-auto max-w-4xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-primary-500">
              Feature
            </p>
            <h1 className="mb-4 text-3xl sm:text-5xl md:text-6xl font-semibold text-gray-900">
              {heroHeadline}
            </h1>
            <p className="text-lg sm:text-xl text-primary-600 font-semibold mb-6">
              {heroTagline}
            </p>
            <p className="text-base sm:text-lg text-gray-500 max-w-2xl mx-auto leading-relaxed">
              {description}
            </p>
          </ScrollReveal>
        </div>
      </section>

      {/* Key Benefits */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-12 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Key Benefits
            </h2>
          </ScrollReveal>

          <div className="grid gap-6 sm:grid-cols-2">
            {keyBenefits.map((benefit, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="rounded-xl border border-gray-200 p-6"
              >
                <h3 className="mb-2 text-lg font-bold text-gray-900">{benefit.title}</h3>
                <p className="text-sm text-gray-600 leading-relaxed">{benefit.description}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section className="bg-gray-50 py-16 sm:py-24">
        <div className="mx-auto max-w-4xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-12 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              How It Works
            </h2>
          </ScrollReveal>

          <div className="space-y-4">
            {howItWorks.map((step, i) => (
              <ScrollReveal key={i} delay={i * 0.08}>
                <div className="flex items-start gap-4 rounded-xl bg-white border border-gray-200 p-5 sm:p-6">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-600 text-sm font-bold text-white">
                    {step.step}
                  </span>
                  <div>
                    <h3 className="font-bold text-gray-900">{step.title}</h3>
                    <p className="mt-1 text-sm text-gray-600 leading-relaxed">{step.description}</p>
                  </div>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </section>

      {/* Related Features + Available On */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-4xl px-5 sm:px-6">
          <div className="grid gap-8 sm:grid-cols-2">
            <ScrollReveal>
              <div className="rounded-xl border border-gray-200 p-6">
                <h3 className="mb-4 text-lg font-bold text-gray-900">Related Features</h3>
                <ul className="space-y-2">
                  {relatedFeatures.map((f, i) => (
                    <li key={i} className="flex items-center gap-2.5 text-sm text-gray-600">
                      <svg className="h-4 w-4 shrink-0 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                      </svg>
                      {f}
                    </li>
                  ))}
                </ul>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.1}>
              <div className="rounded-xl border border-primary-200 bg-primary-50 p-6">
                <h3 className="mb-4 text-lg font-bold text-gray-900">Available On</h3>
                <ul className="space-y-2">
                  {availableOn.map((plan, i) => (
                    <li key={i} className="flex items-center gap-2.5 text-sm text-gray-700 font-medium">
                      <span className="text-primary-600">●</span>
                      {plan}
                    </li>
                  ))}
                </ul>
                <Button href="/pricing" variant="outline" className="mt-4 w-full text-center text-sm">
                  See All Plans
                </Button>
              </div>
            </ScrollReveal>
          </div>
        </div>
      </section>

      {/* FAQ */}
      {faqs && faqs.length > 0 && (
        <section className="bg-gray-50 py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-5 sm:px-6">
            <FaqSection
              questions={faqs}
              title={`${heroHeadline} — FAQ`}
              subtitle="Common questions about this feature"
            />
          </div>
        </section>
      )}

      {/* Tail FAQ (from PAGE_FAQS) */}
      {tailFaqs.length > 0 && (
        <section className="bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-5 sm:px-6">
            <ScrollReveal>
              <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
                {heroHeadline} — Questions Owners Ask
              </h2>
              <p className="mb-10 text-center text-gray-500">
                Quick answers about this feature.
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
              Ready to try {heroHeadline}?
            </h2>
            <p className="mb-8 text-text-tertiary">
              Free trial. No credit card. Setup in 2 minutes.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button href="/#lead-form" variant="primary" className="text-base px-8 py-3.5">
                Start Free Trial
              </Button>
              <Button href="/pricing" variant="ghost" className="text-base px-8 py-3.5 border border-surface-border">
                See Pricing
              </Button>
            </div>
          </ScrollReveal>
        </div>
      </section>
    </InnerPageLayout>
  );
}
