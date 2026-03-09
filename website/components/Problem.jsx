'use client';
import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import { useSegment } from '../context/SegmentContext';
import Link from 'next/link';

const PAIN_ITEMS_QSR = [
  { title: 'Customers waiting to place orders', desc: 'Long queues at peak mean lost sales and frustrated customers.' },
  { title: 'Staff missing upsell opportunities', desc: 'No time to suggest drinks or combos when the line is long.' },
  { title: 'Order mistakes between waiter and kitchen', desc: 'Misheard modifiers and wrong items hurt experience and waste food.' },
  { title: 'Slow service during peak hours', desc: "One person can't keep up. Tables wait. Revenue drops." },
  { title: 'Tables staying occupied longer than needed', desc: 'Slower ordering and clearing means fewer turns per day.' },
];

const PAIN_ITEMS_RESTAURANT = [
  { title: '40% of customers leave during peak', desc: "Because no one took their order in time." },
  { title: '1 in 5 orders are wrong', desc: 'When a waiter manually relays orders to the kitchen.' },
  { title: 'Peak-hour chaos', desc: 'No customer data ownership. Manual billing errors. Tables stuck.' },
  { title: '78% of diners prefer digital menus', desc: "And you're still handing them laminated cards." },
  { title: '~35% walk away from waitlists', desc: 'No estimated time. They leave and never return.' },
];

export default function Problem() {
  const { isQSR } = useSegment();
  const sectionRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start'],
  });
  const bgY = useTransform(scrollYProgress, [0, 0.5, 1], ['0%', '15%', '30%']);
  const opacity = useTransform(scrollYProgress, [0, 0.2], [0.6, 1]);
  const PAINS = isQSR ? PAIN_ITEMS_QSR : PAIN_ITEMS_RESTAURANT;
  const headline = isQSR
    ? "Running a busy café shouldn't feel chaotic"
    : 'Your restaurant is bleeding money every day';
  const intro = isQSR
    ? 'During rush hours most cafés struggle with the same problems.'
    : 'Every day without a digital system costs you customers, revenue, and reputation.';
  const closing = isQSR
    ? 'These small issues reduce customer experience and revenue every day.'
    : 'Sound familiar? There’s a better way.';

  return (
    <section id="problem" ref={sectionRef} className="relative bg-dark py-24 sm:py-28 md:py-36 overflow-hidden">
      {/* Ambient glow */}
      <motion.div
        style={{ y: bgY }}
        className="absolute top-1/4 -left-40 w-[500px] h-[500px] bg-red-600/[0.05] rounded-full blur-[150px] pointer-events-none"
      />
      <motion.div
        style={{ y: bgY }}
        className="absolute bottom-1/4 -right-40 w-[400px] h-[400px] bg-orange-600/[0.05] rounded-full blur-[120px] pointer-events-none"
      />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.02]"
        style={{ backgroundImage: 'url("data:image/svg+xml,%3Csvg viewBox=\'0 0 256 256\' xmlns=\'http://www.w3.org/2000/svg\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'0.9\' numOctaves=\'4\' stitchTiles=\'stitch\'/%3E%3C/filter%3E%3Crect width=\'100%25\' height=\'100%25\' filter=\'url(%23n)\'/%3E%3C/svg%3E")' }}
      />

      <motion.div style={{ opacity }} className="relative mx-auto max-w-3xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-4 text-xs font-semibold uppercase tracking-[0.2em] text-red-400/80">
            {isQSR ? 'The daily struggle' : 'The brutal truth'}
          </p>
          <h2 className="mb-6 text-3xl font-bold leading-tight text-white sm:text-4xl md:text-5xl md:leading-tight">
            {headline}
          </h2>
          <p className="mb-14 text-lg text-white/50 leading-relaxed">
            {intro}
          </p>
        </ScrollReveal>

        <ul className="space-y-8 sm:space-y-10">
          {PAINS.map((item, i) => (
            <ScrollReveal key={i} delay={i * 0.08}>
              <li className="group flex gap-6">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/20 bg-white/[0.03] text-sm font-semibold text-white/60 transition-colors group-hover:border-red-500/40 group-hover:bg-red-500/10 group-hover:text-red-400">
                  {i + 1}
                </span>
                <div>
                  <h3 className="text-lg font-semibold text-white sm:text-xl">
                    {item.title}
                  </h3>
                  <p className="mt-1 text-sm text-white/45 leading-relaxed sm:text-base">
                    {item.desc}
                  </p>
                </div>
              </li>
            </ScrollReveal>
          ))}
        </ul>

        <ScrollReveal delay={0.4}>
          <p className="mt-14 text-center text-base text-white/50 sm:text-lg">
            {closing}
          </p>
          <div className="mt-8 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
            <Link
              href="#solution"
              className="inline-flex items-center gap-2 rounded-full border border-primary-500/50 bg-primary-500/10 px-6 py-3.5 text-sm font-semibold text-primary-400 transition-colors hover:border-primary-500 hover:bg-primary-500/20"
            >
              See how RestroBomb solves this
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
              </svg>
            </Link>
          </div>
        </ScrollReveal>
      </motion.div>
    </section>
  );
}
