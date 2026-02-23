'use client';
import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';

const PAIN_STATS = [
  {
    stat: '40%',
    label: 'customers leave',
    desc: 'during peak hours because no one took their order in time.',
    color: 'text-red-500',
  },
  {
    stat: '1 in 5',
    label: 'orders are wrong',
    desc: 'when a waiter manually relays orders to the kitchen.',
    color: 'text-orange-500',
  },
  {
    stat: '₹25K+',
    label: 'lost every month',
    desc: 'to Zomato/Swiggy commissions eating into your margins.',
    color: 'text-yellow-500',
  },
  {
    stat: '78%',
    label: 'diners prefer digital',
    desc: 'menus over paper — and you\'re still handing them laminated cards.',
    color: 'text-red-400',
  },
  {
    stat: '~35%',
    label: 'walkaway rate',
    desc: 'from waitlists with no estimated time. They leave and never return.',
    color: 'text-orange-400',
  },
];

function StatCard({ item, index }) {
  return (
    <ScrollReveal delay={index * 0.12}>
      <motion.div
        whileHover={{ scale: 1.02, y: -4 }}
        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
        className="group relative"
      >
        {/* Soft glow on hover */}
        <div className="absolute -inset-1 rounded-2xl bg-red-500/0 group-hover:bg-red-500/[0.04] transition-all duration-500 blur-xl" />

        <div className="relative rounded-2xl bg-white/[0.03] p-6 sm:p-8 overflow-hidden">
          {/* Background stat watermark */}
          <div className="absolute -right-4 -top-6 text-[100px] sm:text-[120px] font-black text-white/[0.03] leading-none select-none pointer-events-none">
            {item.stat}
          </div>

          {/* Red pulse dot */}
          <div className="flex items-center gap-2 mb-4">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-40" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
            </span>
            <span className="text-[10px] sm:text-xs font-semibold uppercase tracking-widest text-red-400/60">Pain point {index + 1}</span>
          </div>

          {/* The big stat */}
          <div className={`text-4xl sm:text-5xl md:text-6xl font-black ${item.color} mb-1 tracking-tight`}>
            {item.stat}
          </div>
          <div className="text-base sm:text-lg font-bold text-white/80 mb-2">
            {item.label}
          </div>
          <p className="text-sm text-white/40 leading-relaxed max-w-sm">
            {item.desc}
          </p>

          {/* Subtle bottom glow on hover */}
          <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-red-500/0 to-transparent group-hover:via-red-500/30 transition-all duration-500" />
        </div>
      </motion.div>
    </ScrollReveal>
  );
}

export default function Problem() {
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start'],
  });
  const bgY = useTransform(scrollYProgress, [0, 1], ['0%', '30%']);

  return (
    <section id="problem" ref={sectionRef} className="relative bg-dark py-20 sm:py-24 md:py-32 overflow-hidden">
      {/* Animated red glow that drifts */}
      <motion.div
        style={{ y: bgY }}
        className="absolute top-1/4 -left-40 w-[500px] h-[500px] bg-red-600/[0.04] rounded-full blur-[150px] pointer-events-none"
      />
      <motion.div
        style={{ y: bgY }}
        className="absolute bottom-1/4 -right-40 w-[400px] h-[400px] bg-orange-600/[0.04] rounded-full blur-[120px] pointer-events-none"
      />

      {/* Subtle noise texture overlay */}
      <div className="pointer-events-none absolute inset-0 opacity-[0.015]"
        style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 256 256\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'noise\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'4\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23noise)\'/%3E%3C/svg%3E")' }}
      />

      <div className="relative mx-auto max-w-6xl px-5 sm:px-6">
        <ScrollReveal>
          <div className="text-center mb-12 sm:mb-16">
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-red-400/70">
              The brutal truth
            </p>
            <h2 className="mb-4 text-2xl sm:text-3xl font-bold text-white md:text-5xl">
              Your Restaurant Is <span className="text-red-400">Bleeding Money</span>
            </h2>
            <p className="mx-auto max-w-2xl text-sm sm:text-base text-white/40">
              Every day without a digital system costs you customers, revenue, and reputation.
            </p>
          </div>
        </ScrollReveal>

        {/* Masonry-ish layout: 2 cols on mobile, 3 on desktop with varying sizes */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {/* First card spans 2 cols on lg */}
          <div className="lg:col-span-2">
            <StatCard item={PAIN_STATS[0]} index={0} />
          </div>
          <div>
            <StatCard item={PAIN_STATS[1]} index={1} />
          </div>
          <div>
            <StatCard item={PAIN_STATS[2]} index={2} />
          </div>
          <div className="lg:col-span-2">
            <StatCard item={PAIN_STATS[3]} index={3} />
          </div>
          {/* Last card full width on mobile, centered */}
          <div className="sm:col-span-2 lg:col-span-3 max-w-lg mx-auto w-full lg:max-w-xl">
            <StatCard item={PAIN_STATS[4]} index={4} />
          </div>
        </div>
      </div>
    </section>
  );
}
