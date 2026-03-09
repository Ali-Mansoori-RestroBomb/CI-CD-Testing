'use client';
import { useSegment } from '../context/SegmentContext';
import ScrollReveal from './ui/ScrollReveal';
import { motion } from 'framer-motion';

const FLOW_STEPS = [
  { step: 1, label: 'Scan table QR', short: 'Scan' },
  { step: 2, label: 'Browse menu + AI chat', short: 'Browse' },
  { step: 3, label: 'Group order with friends', short: 'Group order' },
  { step: 4, label: 'Track wave progress', short: 'Track' },
  { step: 5, label: 'Request bill, pay, review', short: 'Bill & review' },
];

export default function RestaurantSpotlight() {
  const { isRestaurant } = useSegment();
  if (!isRestaurant) return null;

  return (
    <section className="relative bg-dark py-20 md:py-28 overflow-hidden">
      <div className="absolute inset-0 bg-gradient-to-b from-dark to-dark-alt pointer-events-none" />
      <div className="relative mx-auto max-w-6xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-500">
            Built for Restaurants & Hotels
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-white md:text-5xl">
            From Table to Bill — All on One Platform
          </h2>
          <p className="mx-auto max-w-2xl text-center text-white/50">
            Dine-in with course-based ordering, group carts, live tracking, and smart waitlist. Room service for hotels.
          </p>
        </ScrollReveal>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mt-14 flex flex-wrap justify-center gap-4 sm:gap-6"
        >
          {FLOW_STEPS.map((item, i) => (
            <div key={item.step} className="flex items-center gap-2 sm:gap-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-primary-600/20 text-primary-400 font-bold text-lg">
                {item.step}
              </div>
              <div>
                <p className="font-semibold text-white">{item.short}</p>
                <p className="text-xs sm:text-sm text-white/50 max-w-[140px] sm:max-w-none">{item.label}</p>
              </div>
              {i < FLOW_STEPS.length - 1 && (
                <span className="hidden sm:inline text-white/20">→</span>
              )}
            </div>
          ))}
        </motion.div>

        <ScrollReveal delay={0.2}>
          <div className="mt-16 grid sm:grid-cols-3 gap-6 text-center">
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-6">
              <p className="text-3xl font-black text-primary-400">30%</p>
              <p className="mt-1 text-sm font-medium text-white/80">more covers at peak</p>
              <p className="mt-0.5 text-xs text-white/40">with smart waitlist & ETA</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-6">
              <p className="text-3xl font-black text-primary-400">0</p>
              <p className="mt-1 text-sm font-medium text-white/80">order errors</p>
              <p className="mt-0.5 text-xs text-white/40">direct to kitchen, no relay</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-6">
              <p className="text-3xl font-black text-primary-400">Your brand</p>
              <p className="mt-1 text-sm font-medium text-white/80">your data</p>
              <p className="mt-0.5 text-xs text-white/40">Your rules.</p>
            </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
