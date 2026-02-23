'use client';
import { useEffect, useRef } from 'react';
import { motion, useInView, useMotionValue, useSpring, useTransform } from 'framer-motion';
import ScrollReveal from './ui/ScrollReveal';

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

const STATS = [
  { value: 500, suffix: '+', label: 'Orders Processed' },
  { value: 50, suffix: '+', label: 'Restaurants' },
  { value: 99.9, suffix: '%', label: 'Uptime' },
  { value: 2, prefix: '< ', suffix: ' min', label: 'Setup Time' },
];

export default function Stats() {
  return (
    <section id="stats" className="relative bg-dark py-24 md:py-32 overflow-hidden">
      {/* Gradient accent */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[600px] h-[300px] bg-primary-600/10 rounded-full blur-[120px] pointer-events-none" />

      <div className="relative mx-auto max-w-6xl px-6">
        <ScrollReveal>
          <h2 className="mb-16 text-center text-3xl font-bold text-white md:text-5xl">
            Trusted by Restaurants <span className="gradient-text">Everywhere</span>
          </h2>
        </ScrollReveal>

        <div className="grid grid-cols-2 gap-6 sm:gap-8 md:grid-cols-4">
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
    </section>
  );
}
