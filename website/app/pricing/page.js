'use client';

import { useSegment } from '@/context/SegmentContext';
import { CAFE_PLANS, RESTAURANT_PLANS, CLOUD_KITCHEN_PLANS } from '@/data/pricing';
import InnerPageLayout from '@/components/InnerPageLayout';
import StructuredData from '@/components/StructuredData';
import QuickAnswer from '@/components/QuickAnswer';
import ScrollReveal from '@/components/ui/ScrollReveal';
import Button from '@/components/ui/Button';
import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import { breadcrumbSchema, productSchema, faqPageSchema } from '@/lib/seo/schema';
import { PAGE_FAQS } from '@/data/page-faqs';

const ALL_FEATURES = [
  { name: 'QR code ordering (PWA)', description: 'Customers scan table QR, order on PWA — no app download.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Customer PWA — no app download', description: 'Web app works like native — installable, offline-ready.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Kitchen Display System (KDS)', description: 'Real-time order display for kitchen. Basic, Wave, or Cafe mode.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Cafe mode — batch by item', description: 'Group identical items across orders. Make Next queue for counters.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Combo deals & offers', description: 'Create combos and promotional banners on customer menu.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Menu management + images', description: 'Categories, items, variants, images. AC/Non-AC pricing.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Reviews & complaints system', description: 'Post-order reviews, dish ratings, complaint tracking.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Basic stats', description: 'Order count, revenue by date. Starter limits.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'GST-compliant receipts', description: 'Tax breakup, invoice number on thermal and digital receipts.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Thermal receipt printing', description: 'Auto-print to network or local thermal printer on order.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Table map — live floor plan', description: 'Drag-and-drop table layout. Live occupancy and order status.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'Returning customer detection', description: 'Recognize repeat customers by phone. Quick reorder.', starter: true, growth: true, pro: true, enterprise: true },
  { name: 'AI Mood + Menu Chat', description: 'Mood suggests dishes. AI chat answers menu questions and recommends items.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'AI Smart Upselling', description: 'AI and rules suggest add-ons at cart and checkout to boost AOV.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Weekly AI Digest', description: 'Monday briefing: observations, analysis, and recommended actions.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Full analytics + dish intelligence', description: 'Revenue, volume, dish performance, trends, bestsellers.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Upsell ROI tracking', description: 'Track which suggestions convert and revenue impact.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'COD Delivery — zero commission', description: 'Delivery orders, rider assignment, Fleet PWA. No per-order cut.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Group ordering — shared cart', description: 'Multiple customers add to one order via join code or link.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Waitlist + merged tables', description: 'Queue management, table assignment, merge tables for large groups.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Invoice PDF + Web Push', description: 'GST invoice PDF, email. Web push for order status and marketing.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'CSV import', description: 'Bulk import menu from CSV. Sync from Zomato catalog.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Shift reports', description: 'Z-Report for shift close. Daily reconciliation.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Inventory management', description: 'Ingredients, recipes, suppliers, POs, waste logs. Cost visibility.', starter: false, growth: true, pro: true, enterprise: true },
  { name: 'Menu Engineering Matrix', description: 'Star / Plow Horse / Puzzle / Dog. Optimize menu mix.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'Multi-branch (up to 5)', description: 'Manage up to 5 outlets from one dashboard.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'White-label PWA', description: 'Your logo, your brand on customer ordering experience.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'Custom domain', description: 'order.yourrestaurant.com for customer PWA.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'Cross-branch analytics', description: 'Consolidated analytics across all branches.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'Priority WhatsApp support', description: 'Direct WhatsApp channel for faster support.', starter: false, growth: false, pro: true, enterprise: true },
  { name: 'Unlimited branches', description: 'No branch limit. Enterprise scale.', starter: false, growth: false, pro: false, enterprise: true },
  { name: 'Custom API (POS/ERP)', description: 'Integrate with your POS or ERP via API.', starter: false, growth: false, pro: false, enterprise: true },
  { name: 'Dedicated infrastructure', description: 'Isolated deployment for security and compliance.', starter: false, growth: false, pro: false, enterprise: true },
  { name: '99.9% SLA + account manager', description: 'Uptime guarantee and dedicated contact.', starter: false, growth: false, pro: false, enterprise: true },
];

function CheckIcon() {
  return (
    <svg className="h-5 w-5 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg className="h-4 w-4 text-gray-300" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  );
}

export default function PricingPage() {
  const { isQSR, isCloudKitchen } = useSegment();
  const plans = isCloudKitchen ? CLOUD_KITCHEN_PLANS : isQSR ? CAFE_PLANS : RESTAURANT_PLANS;

  const pricingSchema = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: 'RestroBomb',
    applicationCategory: 'BusinessApplication',
    operatingSystem: 'Web',
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '999',
      highPrice: '9599',
      offerCount: plans.length,
    },
  };

  const breadcrumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Pricing', url: '/pricing' },
  ]);

  const cafeProduct = productSchema({
    name: 'RestroBomb for Cafés',
    description:
      'Café management software with QR scan-to-order, cafe-mode KDS, AI menu chat and analytics. Plans for Indian cafés and QSRs.',
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '999',
      highPrice: '4999',
      offerCount: CAFE_PLANS.length,
      url: 'https://restrobomb.com/pricing',
    },
  });

  const restaurantProduct = productSchema({
    name: 'RestroBomb for Full-Service Restaurants',
    description:
      'Restaurant POS with QR ordering, Wave & Rail KDS modes, inventory, AI upsell and weekly digests. Built for dine-in restaurants in India.',
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '1799',
      highPrice: '9599',
      offerCount: RESTAURANT_PLANS.length,
      url: 'https://restrobomb.com/pricing',
    },
  });

  const cloudKitchenProduct = productSchema({
    name: 'RestroBomb for Cloud Kitchens',
    description:
      'Cloud kitchen software with Swiggy / Zomato sync via Dyno, ingredient and recipe tracking, dispatch flow and analytics.',
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'INR',
      lowPrice: '1499',
      highPrice: '6999',
      offerCount: CLOUD_KITCHEN_PLANS.length,
      url: 'https://restrobomb.com/pricing',
    },
  });

  const pricingFaqs = (PAGE_FAQS['/pricing'] || []).map((f) => ({
    question: f.question,
    answer: f.answer,
  }));
  const faqSchema = faqPageSchema(pricingFaqs);

  return (
    <InnerPageLayout breadcrumbs={[{ label: 'Pricing' }]}>
      <StructuredData data={pricingSchema} />
      <StructuredData data={breadcrumbs} />
      <StructuredData data={cafeProduct} />
      <StructuredData data={restaurantProduct} />
      <StructuredData data={cloudKitchenProduct} />
      <StructuredData data={faqSchema} />

      <div className="bg-[var(--color-surface)] pt-8">
        <QuickAnswer
          question="How much does RestroBomb cost?"
          answer="RestroBomb uses flat monthly pricing — no per-order commission, no annual lock-in. Café plans start at ₹999/month, full-service restaurant plans at ₹1,799/month, and cloud kitchen plans at ₹1,499/month. Higher tiers add AI features, inventory, multi-branch and white-label. Cancel anytime from your dashboard."
        />
      </div>

      {/* Hero */}
      <section className="bg-[var(--color-surface)] py-20 sm:py-28">
        <div className="mx-auto max-w-4xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-primary-500">
              Pricing
            </p>
            <h1 className="mb-4 text-3xl sm:text-5xl md:text-6xl font-semibold text-gray-900">
              Transparent Pricing. No Surprises.
            </h1>
            <p className="text-lg sm:text-xl text-gray-500 max-w-2xl mx-auto">
              Monthly. Cancel anytime. No annual lock-in. No per-order commission.
            </p>
          </ScrollReveal>
        </div>
      </section>

      {/* Plan Cards */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-7xl px-5 sm:px-6">
          <div className={`grid gap-6 ${plans.length === 3 ? 'sm:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-4'}`}>
            {plans.map((plan, idx) => (
              <motion.div
                key={plan.tier}
                initial={{ opacity: 0, y: 30 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: idx * 0.1 }}
                className={`relative flex flex-col rounded-2xl p-6 lg:p-7 ${
                  plan.highlight
                    ? 'bg-white shadow-lg ring-2 ring-primary-600/30 sm:scale-[1.03] z-10'
                    : 'bg-gray-50/80 border border-gray-200'
                }`}
              >
                {plan.badge && (
                  <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary-600 px-4 py-1 text-xs font-semibold text-white whitespace-nowrap">
                    {plan.badge}
                  </div>
                )}
                <div className="mb-5">
                  <div className="flex items-center gap-2 mb-1">
                    <h3 className="text-lg font-bold text-gray-900">{plan.name}</h3>
                  </div>
                  <p className="text-xs text-gray-400">{plan.tagline}</p>
                </div>
                <div className="mb-5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-extrabold text-gray-900">{plan.price}</span>
                    {plan.period && <span className="text-sm text-gray-400">{plan.period}</span>}
                  </div>
                  {plan.usd && <p className="text-xs text-gray-400 mt-0.5">{plan.usd}/mo</p>}
                </div>
                <ul className="mb-6 space-y-2.5 flex-1">
                  {plan.features.map((f, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm text-gray-600">
                      {i === 0 && f.startsWith('Everything') ? (
                        <span className="text-xs font-semibold text-primary-600 leading-5">{f}</span>
                      ) : (
                        <>
                          <CheckIcon />
                          <span className="leading-5">{f}</span>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
                <Button href="/#lead-form" variant={plan.highlight ? 'primary' : 'outline'} className="w-full text-center text-sm">
                  {plan.cta}
                </Button>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Full Feature Comparison Table */}
      <section className="bg-gray-50 py-16 sm:py-24">
        <div className="mx-auto max-w-5xl px-5 sm:px-6">
          <ScrollReveal>
            <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
              Full Feature Comparison
            </h2>
            <p className="mb-6 text-center text-gray-500">
              Every feature across every plan — see exactly what you get.
            </p>
            {isQSR && !isCloudKitchen && (
              <p className="mb-8 text-center text-sm text-amber-700 bg-amber-50 max-w-2xl mx-auto rounded-lg px-4 py-3">
                Cafe plans: Growth tier does not include AI (Mood, Menu Chat, Digest), Delivery, Waitlist, Invoice PDF, or Group orders. See plan cards above for exact inclusions.
              </p>
            )}
          </ScrollReveal>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="overflow-x-auto rounded-2xl border border-gray-200 bg-white"
          >
            <table className="w-full min-w-[600px] text-sm">
              <thead>
                <tr className="border-b border-gray-200">
                  <th className="p-4 text-left font-semibold text-gray-900">Feature</th>
                  <th className="p-4 text-center font-semibold text-gray-600">Starter</th>
                  <th className="p-4 text-center font-semibold text-primary-700 bg-primary-50">Growth</th>
                  <th className="p-4 text-center font-semibold text-gray-600">Pro</th>
                  <th className="p-4 text-center font-semibold text-gray-600">Enterprise</th>
                </tr>
              </thead>
              <tbody>
                {ALL_FEATURES.map((feature, i) => (
                  <tr key={i} className={i % 2 === 0 ? 'bg-white' : 'bg-gray-50/50'}>
                    <td className="p-4 text-gray-700 cursor-help" title={feature.description}>{feature.name}</td>
                    <td className="p-4 text-center">{feature.starter ? <CheckIcon /> : <XIcon />}</td>
                    <td className="p-4 text-center bg-primary-50/30">{feature.growth ? <CheckIcon /> : <XIcon />}</td>
                    <td className="p-4 text-center">{feature.pro ? <CheckIcon /> : <XIcon />}</td>
                    <td className="p-4 text-center">{feature.enterprise ? <CheckIcon /> : <XIcon />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </motion.div>
        </div>
      </section>

      {/* ROI Calculator Teaser */}
      <section className="bg-white py-16 sm:py-24">
        <div className="mx-auto max-w-3xl px-5 sm:px-6 text-center">
          <ScrollReveal>
            <h2 className="mb-4 text-2xl sm:text-3xl font-bold text-gray-900">
              Not Sure Which Plan?
            </h2>
            <p className="mb-8 text-gray-500">
              Use our ROI Calculator to see exactly how much you can save with RestroBomb.
            </p>
            <Button href="/roi-calculator" variant="primary" className="text-base px-8 py-3.5">
              Calculate Your ROI
            </Button>
          </ScrollReveal>
        </div>
      </section>

      {/* Pricing FAQ — tail */}
      {pricingFaqs.length > 0 && (
        <section className="bg-white py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-5 sm:px-6">
            <ScrollReveal>
              <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900">
                Pricing FAQ
              </h2>
              <p className="mb-10 text-center text-gray-500">
                Common questions about RestroBomb pricing and billing.
              </p>
            </ScrollReveal>
            <dl className="space-y-6">
              {pricingFaqs.map((f, i) => (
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
              Start Your Free Trial Today
            </h2>
            <p className="mb-8 text-text-tertiary">
              Free trial. No credit card. Setup in 2 minutes.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button href="/#lead-form" variant="primary" className="text-base px-8 py-3.5">
                Get Started Free
              </Button>
              <Button href="/roi-calculator" variant="ghost" className="text-base px-8 py-3.5 border border-surface-border">
                Calculate ROI
              </Button>
            </div>
          </ScrollReveal>
        </div>
      </section>
    </InnerPageLayout>
  );
}
