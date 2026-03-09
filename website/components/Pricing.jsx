'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import Button from './ui/Button';
import { useSegment } from '../context/SegmentContext';

const PLANS_RESTAURANT = [
  {
    tier: 'starter',
    name: 'Starter',
    emoji: '🌱',
    price: '₹999',
    usd: '$12',
    period: '/mo',
    tagline: 'Up to 15 tables · Go digital',
    features: [
      'QR code per table',
      'Customer PWA — no app download',
      'Kitchen Display (KDS) — real-time',
      'Auto-print thermal receipt',
      'Table map — live floor plan',
      'Menu management + images',
      'Returning customer detection',
      'Reviews & complaints system',
      'GST-compliant receipts',
      'Basic stats + 2 staff roles',
    ],
    excluded: ['AI features', 'Delivery', 'Waitlist', 'Full analytics'],
    cta: 'Start with Starter',
    highlight: false,
  },
  {
    tier: 'growth',
    name: 'Growth',
    emoji: '🚀',
    price: '₹2,499',
    usd: '$29',
    period: '/mo',
    tagline: 'Unlimited tables · AI-powered',
    badge: 'Most Popular',
    features: [
      'Everything in Starter, plus:',
      '🤖 AI Mood + Menu Chat + Digest',
      '🛵 COD Delivery — zero commission',
      '👥 Group ordering — shared cart',
      '📊 Full analytics + dish intelligence',
      '📋 Waitlist + merged tables',
      '🧾 Invoice PDF + Web Push',
      '📥 CSV import + 3 staff roles',
      'Unlimited tables',
    ],
    savings: 'Unlimited tables, full analytics',
    cta: 'Get Growth',
    highlight: true,
  },
  {
    tier: 'pro',
    name: 'Pro Chain',
    emoji: '🏢',
    price: '₹6,999',
    usd: '$79',
    period: '/mo',
    tagline: 'Up to 5 branches',
    features: [
      'Everything in Growth, plus:',
      'Multi-branch (up to 5)',
      'White-label customer PWA',
      'Custom domain',
      'Cross-branch analytics',
      'Priority WhatsApp support',
      'Early feature access',
    ],
    cta: 'Get Pro Chain',
    highlight: false,
  },
  {
    tier: 'enterprise',
    name: 'Enterprise',
    emoji: '🌍',
    price: 'Custom',
    period: '',
    tagline: '5+ branches · Full API',
    features: [
      'Everything in Pro, plus:',
      'Unlimited branches',
      'Custom API (POS/ERP)',
      'Dedicated infrastructure',
      '99.9% SLA + account manager',
      'Custom development',
    ],
    cta: 'Contact Sales',
    highlight: false,
  },
];

const PLANS_QSR = [
  {
    tier: 'cafe_starter',
    name: 'Cafe Starter',
    emoji: '☕',
    price: '₹699',
    usd: '$8',
    period: '/mo',
    tagline: 'Up to 10 tables/spots · Go digital',
    features: [
      'QR code per counter/table',
      'Customer PWA — no app download',
      'Kitchen Display (KDS)',
      'Cafe mode — batch by item',
      'Combo deals & offers',
      'Menu + daily stock limits',
      'Reviews & complaints',
      'Basic stats',
    ],
    cta: 'Start with Cafe Starter',
    highlight: false,
  },
  {
    tier: 'cafe_growth',
    name: 'Cafe Growth',
    emoji: '🚀',
    price: '₹1,499',
    usd: '$17',
    period: '/mo',
    tagline: 'Unlimited · AI + combos + analytics',
    badge: 'Most Popular',
    features: [
      'Everything in Cafe Starter, plus:',
      '🤖 AI Mood + Menu Chat',
      '📊 Full analytics + upsell ROI',
      '🧾 Invoice PDF + Web Push',
      '📋 Shift reports',
      'Unlimited tables/spots',
    ],
    savings: 'Zero queue. Higher AOV.',
    cta: 'Get Cafe Growth',
    highlight: true,
  },
  {
    tier: 'pro',
    name: 'Pro Chain',
    emoji: '🏢',
    price: '₹4,999',
    usd: '$59',
    period: '/mo',
    tagline: 'Up to 5 branches',
    features: [
      'Everything in Cafe Growth, plus:',
      'Multi-branch (up to 5)',
      'White-label PWA',
      'Custom domain',
      'Cross-branch analytics',
    ],
    cta: 'Get Pro Chain',
    highlight: false,
  },
];

/* ── Mobile: tab-based pricing ── */
function MobilePricing({ plans }) {
  const defaultIdx = plans.findIndex((p) => p.highlight) >= 0 ? plans.findIndex((p) => p.highlight) : 0;
  const [activeIdx, setActiveIdx] = useState(defaultIdx);
  const safeIdx = Math.min(activeIdx, plans.length - 1);
  const plan = plans[safeIdx];
  useEffect(() => {
    const idx = plans.findIndex((p) => p.highlight) >= 0 ? plans.findIndex((p) => p.highlight) : 0;
    setActiveIdx(idx);
  }, [plans]);

  return (
    <div className="md:hidden">
      {/* Tab pills */}
      <div className="flex gap-1.5 mb-6 overflow-x-auto pb-1 -mx-1 px-1 scrollbar-hide">
        {plans.map((p, i) => (
          <button
            key={p.tier}
            onClick={() => setActiveIdx(i)}
            className={`shrink-0 rounded-full px-4 py-2 text-xs font-semibold transition-all ${
              i === activeIdx
                ? 'bg-primary-600 text-white shadow-lg shadow-primary-600/20'
                : 'bg-gray-100 text-gray-500'
            }`}
          >
            {p.emoji} {p.name}
          </button>
        ))}
      </div>

      {/* Active card */}
      <AnimatePresence mode="wait">
        <motion.div
          key={plan.tier}
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0, x: -20 }}
          transition={{ duration: 0.25 }}
          className={`rounded-2xl p-6 ${
            plan.highlight
              ? 'bg-white shadow-lg shadow-primary-600/10 ring-1 ring-primary-600/30'
              : 'bg-gray-50/80'
          }`}
        >
          {plan.badge && (
            <span className="inline-block mb-3 rounded-full bg-primary-600 px-3 py-0.5 text-[10px] font-semibold text-white">
              {plan.badge}
            </span>
          )}

          <div className="flex items-baseline gap-2 mb-1">
            <span className="text-3xl font-extrabold text-gray-900">{plan.price}</span>
            {plan.period && <span className="text-sm text-gray-400">{plan.period}</span>}
          </div>
          {plan.usd && <p className="text-xs text-gray-400 mb-1">{plan.usd}/mo</p>}
          <p className="text-xs text-gray-400 mb-4">{plan.tagline}</p>

          {plan.savings && (
            <div className="mb-4 rounded-lg bg-green-50 px-3 py-2">
              <p className="text-xs font-semibold text-green-700">{plan.savings}</p>
            </div>
          )}

          <ul className="space-y-2.5 mb-6">
            {plan.features.map((f, i) => (
              <li key={i} className="flex items-start gap-2.5 text-sm text-gray-600">
                {i === 0 && f.startsWith('Everything') ? (
                  <span className="text-xs font-semibold text-primary-600">{f}</span>
                ) : (
                  <>
                    <svg className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                    <span className="leading-5">{f}</span>
                  </>
                )}
              </li>
            ))}
          </ul>

          {plan.excluded && (
            <div className="mb-5 border-t border-gray-100 pt-3">
              <p className="text-[10px] font-medium text-gray-400 mb-1.5">Not included:</p>
              <div className="flex flex-wrap gap-1.5">
                {plan.excluded.map((f) => (
                  <span key={f} className="rounded-full bg-gray-50 px-2.5 py-1 text-[10px] text-gray-400">
                    {f}
                  </span>
                ))}
              </div>
            </div>
          )}

          <Button href="#lead-form" variant={plan.highlight ? 'primary' : 'outline'} className="w-full text-center text-sm">
            {plan.cta}
          </Button>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ── Desktop: grid layout ── */
function DesktopPricing({ plans }) {
  return (
    <div className={`hidden md:grid gap-6 ${plans.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2 xl:grid-cols-4'}`}>
      {plans.map((plan, idx) => (
        <motion.div
          key={plan.tier}
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: idx * 0.1 }}
          className={`relative flex flex-col rounded-2xl p-6 lg:p-7 ${
            plan.highlight
              ? 'bg-white shadow-xl shadow-primary-600/10 ring-1 ring-primary-600/30 md:scale-[1.03] z-10'
              : 'bg-gray-50/80'
          }`}
        >
          {plan.badge && (
            <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-primary-600 px-4 py-1 text-xs font-semibold text-white whitespace-nowrap">
              {plan.badge}
            </div>
          )}

          <div className="mb-5">
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xl">{plan.emoji}</span>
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

          {plan.savings && (
            <div className="mb-5 rounded-lg bg-green-50 px-3 py-2">
              <p className="text-xs font-semibold text-green-700">{plan.savings}</p>
            </div>
          )}

          <ul className="mb-6 space-y-2.5 flex-1">
            {plan.features.map((f, i) => (
              <li key={i} className="flex items-start gap-2.5 text-sm text-gray-600">
                {i === 0 && f.startsWith('Everything') ? (
                  <span className="text-xs font-semibold text-primary-600 leading-5">{f}</span>
                ) : (
                  <>
                    <svg className="mt-0.5 h-4 w-4 shrink-0 text-primary-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                    </svg>
                    <span className="leading-5">{f}</span>
                  </>
                )}
              </li>
            ))}
          </ul>

          {plan.excluded && (
            <div className="mb-6 border-t border-gray-100 pt-4">
              <p className="text-xs font-medium text-gray-400 mb-2">Not included:</p>
              <ul className="space-y-1.5">
                {plan.excluded.map((f) => (
                  <li key={f} className="flex items-center gap-2 text-xs text-gray-400">
                    <svg className="h-3 w-3 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                    </svg>
                    {f}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <Button href="#lead-form" variant={plan.highlight ? 'primary' : 'outline'} className="w-full text-center text-sm">
            {plan.cta}
          </Button>
        </motion.div>
      ))}
    </div>
  );
}

export default function Pricing() {
  const { isQSR } = useSegment();
  const plans = isQSR ? PLANS_QSR : PLANS_RESTAURANT;

  return (
    <section id="pricing" className="bg-white py-20 sm:py-24 md:py-32">
      <div className="mx-auto max-w-7xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-600">
            Pricing
          </p>
          <h2 className="mb-3 text-center text-2xl sm:text-3xl font-bold text-gray-900 md:text-5xl">
            Transparent Pricing. No Surprises.
          </h2>
          <p className="mx-auto mb-3 max-w-xl text-center text-sm sm:text-base text-gray-500">
            Monthly. Cancel anytime. No annual lock-in.
          </p>
          <p className="mx-auto mb-12 sm:mb-16 max-w-xl text-center text-xs sm:text-sm text-primary-600 font-medium">
            {isQSR
              ? 'Cafe Growth includes AI, analytics, and shift reports — no queue, higher AOV.'
              : 'One flat fee. No per-order commission.'}
          </p>
        </ScrollReveal>

        <MobilePricing plans={plans} />
        <DesktopPricing plans={plans} />

        <ScrollReveal>
          <p className="mt-10 sm:mt-12 text-center text-xs text-gray-400">
            No payment gateway. Pay via UPI / bank transfer. Plan activated by Super Admin.
          </p>
        </ScrollReveal>
      </div>
    </section>
  );
}
