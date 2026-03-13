'use client';
import { useState } from 'react';
import { motion } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import { useSegment } from '../context/SegmentContext';
import { FeatureIcon } from './ui/FeatureIcons';

const CATEGORIES = [
  {
    id: 'ordering',
    title: 'Ordering & Menu',
    features: [
      { title: 'QR scan-to-order', desc: 'No app, no download. Customers scan and order from their phone.', icon: 'phone' },
      { title: 'Counter mode + takeaway', desc: 'Dine here or take away on the same QR. Perfect for cafes.', icon: 'coffee' },
      { title: 'Delivery with own riders', desc: 'Assign orders to your fleet. No aggregator commission.', icon: 'truck' },
      { title: 'Group ordering', desc: 'Shared cart. Friends at one table add items; one person places the order.', icon: 'users' },
      { title: 'Combo deals & offers', desc: 'Bundle items with a fixed price. Visual combo progress in cart.', icon: 'ticket' },
      { title: 'Price variants', desc: 'AC/non-AC, Half/Full, size options. One item, multiple prices.', icon: 'tag' },
      { title: 'Modifiers & instructions', desc: 'Extra cheese, no onion — captured exactly. No miscommunication.', icon: 'pen' },
      { title: 'Room service', desc: 'Hotels: guest scans room QR, captain approves, kitchen prepares.', icon: 'bell' },
    ],
  },
  {
    id: 'kitchen',
    title: 'Kitchen & Operations',
    features: [
      { title: 'Kitchen Display System', desc: 'Orders in real time. Status updates, ETA, course-based waves.', icon: 'kitchen' },
      { title: 'Course-based wave cooking', desc: 'Starters, then mains, then desserts — each wave tracked.', icon: 'chart' },
      { title: 'Cafe mode', desc: 'Batch by item: "3 Cappuccinos needed." Mark done by count.', icon: 'coffee' },
      { title: 'Station-based routing', desc: 'Send items to the right station. Grill, cold, bar.', icon: 'router' },
      { title: 'Thermal receipt printing', desc: 'Auto-print order slips. Network or USB printers.', icon: 'printer' },
      { title: 'Table map with live status', desc: 'Occupancy, bill requested, active orders at a glance.', icon: 'map' },
      { title: 'Shift reports', desc: 'Close shift with payment breakdown: cash, card, UPI, online.', icon: 'document' },
    ],
  },
  {
    id: 'ai',
    title: 'AI & Intelligence',
    features: [
      { title: 'AI Menu Chat', desc: 'Natural language: "What\'s good for someone who doesn\'t eat spicy?"', icon: 'chat' },
      { title: 'Mood-based suggestions', desc: 'Celebratory, comfort food, quick bite — AI picks from your menu.', icon: 'theater' },
      { title: 'Smart upsell engine', desc: 'Co-occurrence + food graph. "People also add…" at the right moment.', icon: 'chartUp' },
      { title: 'Menu intelligence', desc: 'Food graph pairings, category detection. Day-one suggestions.', icon: 'brain' },
      { title: 'Weekly AI digest', desc: 'Actionable briefing: top dishes, low performers, recommended actions.', icon: 'newspaper' },
      { title: '"Your usual" customer memory', desc: 'Returning customers see past orders. One-tap reorder.', icon: 'refresh' },
    ],
  },
  {
    id: 'customer',
    title: 'Customer Experience',
    features: [
      { title: 'Push notifications', desc: 'Order ready — notify customer. No more "Is it ready yet?"', icon: 'bell' },
      { title: 'Live order tracking', desc: 'Received → Preparing → Ready → Served. Real-time on their phone.', icon: 'map' },
      { title: 'Smart waitlist with ETA', desc: 'Join from phone. Live position, estimated wait. Notify when seated.', icon: 'clock' },
      { title: 'Review & feedback', desc: 'Per-dish ratings, delivery ratings. Approve, reply, showcase.', icon: 'star' },
      { title: 'Complaint management', desc: 'Categories, photos, status lifecycle. Escalation to platform.', icon: 'document' },
      { title: 'Session recovery', desc: 'Rejoin table by phone if they close the browser.', icon: 'lock' },
    ],
  },
  {
    id: 'business',
    title: 'Business & Analytics',
    features: [
      { title: 'Revenue analytics', desc: 'Trends, date range, revenue and order counts.', icon: 'chart' },
      { title: 'Dish performance', desc: 'Top items by orders and revenue. What sells.', icon: 'dish' },
      { title: 'Customer segments', desc: 'Segment by order frequency, recency, value.', icon: 'user' },
      { title: 'Upsell ROI tracking', desc: 'Shown, accepted, dismissed. Measure add-on impact.', icon: 'currency' },
      { title: 'Menu matrix', desc: 'Performance vs. cost. Optimize your menu.', icon: 'ruler' },
      { title: 'Profitability analysis', desc: 'Recipe cost, margin by dish. Pro+ feature.', icon: 'chartUp' },
      { title: 'Inventory management', desc: 'Ingredients, recipes, purchase orders, waste logs.', icon: 'box' },
      { title: 'GST invoicing', desc: 'Compliant invoice PDF. Email or print.', icon: 'document' },
      { title: 'Push marketing', desc: 'Segment and send offers. Re-engage inactive customers.', icon: 'megaphone' },
    ],
  },
];

function FeatureCard({ feature, index }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: 20 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-30px' }}
      transition={{ duration: 0.4, delay: index * 0.03 }}
      onClick={() => setExpanded(!expanded)}
      className="w-full text-left rounded-xl bg-[var(--color-surface)] hover:bg-gray-100 border border-gray-200 p-4 sm:p-5 transition-all group"
    >
      <div className="flex items-start gap-3">
        <span className="shrink-0 text-gray-600 group-hover:text-primary-600 transition-colors">
          <FeatureIcon name={feature.icon} />
        </span>
        <div className="min-w-0 flex-1">
          <h4 className="font-semibold text-gray-900 group-hover:text-primary-600 transition-colors">{feature.title}</h4>
          <p className={`mt-0.5 text-sm text-gray-500 ${expanded ? '' : 'line-clamp-2'}`}>{feature.desc}</p>
        </div>
        <span className="shrink-0 text-gray-400 text-xs mt-1">{expanded ? '−' : '+'}</span>
      </div>
    </motion.button>
  );
}

const CAFE_HIGHLIGHT_FEATURES = [
  { title: 'Easy Ordering', desc: 'Customers can browse the menu and place orders instantly from their phone.', icon: 'phone' },
  { title: 'Smart Upselling', desc: 'Automatically suggest add-ons and combos to increase order value.', icon: 'chartUp' },
  { title: 'AI Smart Search', desc: 'Customers quickly find items using intelligent search.', icon: 'chat' },
  { title: 'Faster Kitchen Coordination', desc: 'Orders go directly to the kitchen, reducing confusion and delays.', icon: 'kitchen' },
  { title: 'Owner Dashboard', desc: 'Track orders, performance, and customer trends in one place.', icon: 'chart' },
];

export default function FeatureGrid() {
  const { isQSR } = useSegment();

  return (
    <section id="features" className="relative bg-white py-24 md:py-32 overflow-hidden">
      <div className="relative mx-auto max-w-6xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-500">
            {isQSR ? 'Key features' : 'Everything you need'}
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl">
            {isQSR ? <>Built to help <span className="text-primary-600">cafés grow</span></> : <>One Platform. <span className="text-primary-600">30+ Features.</span></>}
          </h2>
          <p className="mx-auto max-w-2xl text-center text-gray-500 text-sm sm:text-base">
            {isQSR ? 'Easy ordering, smart upsell, AI search, kitchen coordination, and owner insights — all in one place.' : 'From QR ordering and KDS to AI upsell and analytics — no piecemeal tools.'}
          </p>
        </ScrollReveal>

        {isQSR && (
          <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
            {CAFE_HIGHLIGHT_FEATURES.map((feature, i) => (
              <ScrollReveal key={feature.title} delay={i * 0.06}>
                <div className="rounded-xl bg-[var(--color-surface)] border border-gray-200 p-4 sm:p-5">
                  <span className="block mb-2 text-gray-600">
                    <FeatureIcon name={feature.icon} />
                  </span>
                  <h4 className="font-semibold text-gray-900">{feature.title}</h4>
                  <p className="mt-0.5 text-sm text-gray-500 line-clamp-3">{feature.desc}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        )}

        <div className="mt-16 space-y-16">
          {CATEGORIES.map((category, catIndex) => (
            <ScrollReveal key={category.id} delay={catIndex * 0.05}>
              <div>
                <h3 className="mb-6 text-lg font-bold text-gray-900 border-b border-gray-200 pb-2">
                  {category.title}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
                  {category.features.map((feature, i) => (
                    <FeatureCard key={feature.title} feature={feature} index={i} />
                  ))}
                </div>
              </div>
            </ScrollReveal>
          ))}
        </div>
      </div>
    </section>
  );
}
