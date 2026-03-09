'use client';
import { useEffect, useRef } from 'react';
import { motion, useInView, useMotionValue, useSpring, useTransform } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';
import ParallaxSection from './ui/ParallaxSection';

function AnimatedCounter({ target, suffix = '', prefix = '' }) {
  const ref = useRef(null);
  const isInView = useInView(ref, { once: true });
  const motionVal = useMotionValue(0);
  const spring = useSpring(motionVal, { duration: 2000, bounce: 0 });
  const rounded = useTransform(spring, (v) => Math.floor(v));
  const displayRef = useRef(null);

  useEffect(() => {
    if (isInView) motionVal.set(target);
  }, [isInView, target, motionVal]);

  useEffect(() => {
    const unsubscribe = rounded.on('change', (v) => {
      if (displayRef.current) {
        displayRef.current.textContent = `${prefix}${v.toLocaleString()}${suffix}`;
      }
    });
    return unsubscribe;
  }, [rounded, suffix, prefix]);

  return (
    <span ref={ref}>
      <span ref={displayRef}>{prefix}0{suffix}</span>
    </span>
  );
}

const OUTCOMES = [
  {
    title: 'Zero queue lines',
    desc: 'Customers order from their phone. One staff can handle 50+ orders per hour at peak — no cashier bottleneck.',
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 13.5l10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
      </svg>
    ),
  },
  {
    title: 'Higher order value',
    desc: 'Smart upsell at checkout suggests add-ons and combos. 15–30% AOV increase without staff having to remember.',
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 18.75a60.07 60.07 0 0115.797 2.101c.727.198 1.453-.342 1.453-1.096V18.75M3.75 4.5v.75A.75.75 0 013 6h-.75m0 0v-.375c0-.621.504-1.125 1.125-1.125H20.25M2.25 6v9m18-10.5v.75c0 .414.336.75.75.75h.75m-1.5-1.5h.375c.621 0 1.125.504 1.125 1.125v9.75c0 .621-.504 1.125-1.125 1.125h-.375m1.5-1.5H21a.75.75 0 00-.75.75v.75m0 0H3.75m0 0h-.375a1.125 1.125 0 01-1.125-1.125V15m1.5 1.5v-.75A.75.75 0 003 15h-.75M15 10.5a3 3 0 11-6 0 3 3 0 016 0zm3 0h.008v.008H18V10.5zm-12 0h.008v.008H6V10.5z" />
      </svg>
    ),
  },
  {
    title: 'Orders straight to kitchen',
    desc: 'No relay errors. Orders go from customer phone to KDS in real time — fewer wrong orders, happier customers.',
    icon: (
      <svg className="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
      </svg>
    ),
  },
];

const STATS = [
  { value: 2, prefix: '< ', suffix: ' min', label: 'Setup time' },
  { value: 99.9, suffix: '%', label: 'Uptime' },
  { value: 0, suffix: '%', label: 'Commission' },
  { value: 1, suffix: ' flat fee', label: 'Monthly pricing' },
];

export default function Testimonials() {
  return (
    <section id="testimonials" className="relative bg-dark py-24 md:py-32 overflow-hidden">
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-primary-600/10 rounded-full blur-[120px] pointer-events-none" />

      <ParallaxSection speed={0.15} className="relative">
        <div className="relative mx-auto max-w-6xl px-5 sm:px-6">
          <ScrollReveal>
            <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-500">
              What you get
            </p>
            <h2 className="mb-4 text-center text-3xl font-bold text-white md:text-5xl">
              Outcomes you can expect
            </h2>
            <p className="mx-auto max-w-2xl text-center text-white/50">
              One platform. No commission. Your brand, your data, your customers.
            </p>
          </ScrollReveal>

          <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {OUTCOMES.map((outcome, i) => (
              <ScrollReveal key={i} delay={i * 0.1}>
                <div className="rounded-2xl bg-white/[0.04] border border-white/10 p-6 h-full flex flex-col">
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-primary-500/10 text-primary-400">
                    {outcome.icon}
                  </div>
                  <h3 className="text-lg font-semibold text-white">{outcome.title}</h3>
                  <p className="mt-2 text-white/60 leading-relaxed flex-1">{outcome.desc}</p>
                </div>
              </ScrollReveal>
            ))}
          </div>

          <div className="mt-20 grid grid-cols-2 gap-6 sm:gap-8 md:grid-cols-4">
            {STATS.map((stat, i) => (
              <ScrollReveal key={i} delay={i * 0.1}>
                <div className="text-center">
                  <div className="mb-1 sm:mb-2 text-2xl sm:text-4xl font-extrabold text-white md:text-5xl">
                    <AnimatedCounter
                      target={stat.value}
                      suffix={stat.suffix}
                      prefix={stat.prefix || ''}
                    />
                  </div>
                  <p className="text-[10px] sm:text-sm font-medium text-white/50 uppercase tracking-wider">
                    {stat.label}
                  </p>
                </div>
              </ScrollReveal>
            ))}
          </div>
        </div>
      </ParallaxSection>
    </section>
  );
}
