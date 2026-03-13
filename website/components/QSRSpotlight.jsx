'use client';
import { useSegment } from '../context/SegmentContext';
import ScrollReveal from './ui/ScrollReveal';
import { motion } from 'framer-motion';

const FLOW_STEPS = [
  { step: 1, label: 'Customer scans QR at counter', short: 'Scan' },
  { step: 2, label: 'Browse menu, add combos', short: 'Order' },
  { step: 3, label: 'Kitchen gets order in real time', short: 'Cook' },
  { step: 4, label: 'Mark ready — push notification', short: 'Ready' },
  { step: 5, label: 'Customer picks up at counter', short: 'Pick up' },
];

export default function QSRSpotlight() {
  const { isQSR } = useSegment();
  if (!isQSR) return null;

  return (
    <section className="relative bg-white py-20 md:py-28 overflow-hidden">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-600">
            Built for QSR & Cafes
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl">
            A Day in the Life of Your Counter
          </h2>
          <p className="mx-auto max-w-2xl text-center text-gray-500">
            One staff member. Rush hour. No queue. Every customer orders from their phone — you focus on making the food.
          </p>
        </ScrollReveal>

        {/* Simple flow demo */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mt-14 flex flex-wrap justify-center gap-4 sm:gap-6"
        >
          {FLOW_STEPS.map((item, i) => (
            <div key={item.step} className="flex items-center gap-2 sm:gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-100 text-primary-600 font-bold text-lg">
                {item.step}
              </div>
              <div>
                <p className="font-semibold text-gray-900">{item.short}</p>
                <p className="text-xs sm:text-sm text-gray-500 max-w-[140px] sm:max-w-none">{item.label}</p>
              </div>
              {i < FLOW_STEPS.length - 1 && (
                <span className="hidden sm:inline text-gray-300">→</span>
              )}
            </div>
          ))}
        </motion.div>

        <ScrollReveal delay={0.2}>
          <div className="mt-16 grid sm:grid-cols-3 gap-6 text-center">
            <div className="rounded-2xl bg-[var(--color-surface)] p-6">
              <p className="text-3xl font-black text-primary-600">50+</p>
              <p className="mt-1 text-sm font-medium text-gray-700">orders/hour</p>
              <p className="mt-0.5 text-xs text-gray-500">with 1 staff at counter</p>
            </div>
            <div className="rounded-2xl bg-[var(--color-surface)] p-6">
              <p className="text-3xl font-black text-primary-600">0</p>
              <p className="mt-1 text-sm font-medium text-gray-700">queue lines</p>
              <p className="mt-0.5 text-xs text-gray-500">every phone is a kiosk</p>
            </div>
            <div className="rounded-2xl bg-[var(--color-surface)] p-6">
              <p className="text-3xl font-black text-primary-600">15–30%</p>
              <p className="mt-1 text-sm font-medium text-gray-700">higher AOV</p>
              <p className="mt-0.5 text-xs text-gray-500">smart upsell at checkout</p>
            </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
