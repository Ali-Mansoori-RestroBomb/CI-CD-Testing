'use client';
import { useRef } from 'react';
import { motion, useScroll, useTransform } from 'framer-motion';
import Image from 'next/image';

const FEATURES = [
  {
    title: 'QR Table Ordering',
    subtitle: 'Scan. Browse. Order.',
    desc: 'Customers scan the QR code on their table and instantly access your full digital menu — no app download required. They browse, customize, and place orders directly from their phone.',
    image: '/screenshots/menu.svg',
    accent: '#ea580c',
  },
  {
    title: 'AI Menu Chat',
    subtitle: 'Ask anything about the menu.',
    desc: '"What\'s popular here?" "I want something spicy." Your AI menu assistant understands natural language and recommends dishes based on your actual menu, reviews, and preferences.',
    image: '/screenshots/chat.svg',
    accent: '#f97316',
  },
  {
    title: 'AI Waiter Widget',
    subtitle: 'Proactive, not pushy.',
    desc: 'A smart virtual waiter that appears at the right moment — suggests water when it\'s hot, recommends desserts after mains, or nudges indecisive customers with popular picks.',
    image: '/screenshots/waiter.svg',
    accent: '#fb923c',
  },
  {
    title: 'Kitchen Display System',
    subtitle: 'Real-time order flow.',
    desc: 'Orders land on the kitchen display the instant they\'re placed. Priority sorting, status updates, and timing — everything your kitchen needs to operate at peak efficiency.',
    image: '/screenshots/dashboard.svg',
    accent: '#ea580c',
  },
  {
    title: 'Owner Dashboard',
    subtitle: 'Your restaurant at a glance.',
    desc: 'Table map with live occupancy, menu management, analytics, staff roles, reviews, complaints — everything from one powerful dashboard.',
    image: '/screenshots/dashboard.svg',
    accent: '#c2410c',
  },
  {
    title: 'Smart Billing',
    subtitle: 'Automatic. Accurate. Instant.',
    desc: 'Customers see their bill update in real-time as they order. No surprise charges, no calculation errors. Order history and itemized bills, all on their phone.',
    image: '/screenshots/orders.svg',
    accent: '#9a3412',
  },
];

function FeatureCard({ feature, index }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 40 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '-50px' }}
      transition={{ duration: 0.6, delay: index * 0.1 }}
      className="flex flex-col md:flex-row items-center gap-8 md:gap-16 py-12"
    >
      <div className={`flex-1 ${index % 2 === 1 ? 'md:order-2' : ''}`}>
        <div
          className="mb-4 inline-flex rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-wider"
          style={{ background: `${feature.accent}15`, color: feature.accent }}
        >
          Feature {index + 1}
        </div>
        <h3 className="mb-2 text-2xl font-bold text-gray-900 md:text-3xl">
          {feature.title}
        </h3>
        <p className="mb-4 text-lg font-medium text-gray-600">{feature.subtitle}</p>
        <p className="text-gray-500 leading-relaxed max-w-lg">{feature.desc}</p>
      </div>

      <div className={`flex-shrink-0 ${index % 2 === 1 ? 'md:order-1' : ''}`}>
        <div className="relative mx-auto w-[260px] md:w-[300px]">
          <div className="phone-frame">
            <div className="phone-notch" />
            <div className="phone-screen relative">
              <Image
                src={feature.image}
                alt={feature.title}
                fill
                className="object-cover object-top"
                sizes="300px"
              />
            </div>
          </div>
          {/* Glow behind phone */}
          <div
            className="absolute -inset-8 -z-10 rounded-full blur-3xl opacity-20"
            style={{ background: feature.accent }}
          />
        </div>
      </div>
    </motion.div>
  );
}

/* Desktop: sticky scroll version */
function StickyFeatureShowcase() {
  const containerRef = useRef(null);
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ['start start', 'end end'],
  });

  return (
    <div ref={containerRef} className="relative hidden md:block" style={{ height: `${FEATURES.length * 100}vh` }}>
      <div className="sticky top-0 flex h-screen items-center">
        <div className="mx-auto flex w-full max-w-7xl items-center gap-16 px-6">
          {/* Left: text */}
          <div className="flex-1">
            {FEATURES.map((feature, i) => (
              <FeatureText key={i} feature={feature} index={i} progress={scrollYProgress} total={FEATURES.length} />
            ))}
          </div>
          {/* Right: phone */}
          <div className="flex-shrink-0">
            <div className="relative w-[300px]">
              <div className="phone-frame">
                <div className="phone-notch" />
                <div className="phone-screen relative">
                  {FEATURES.map((feature, i) => (
                    <FeatureImage key={i} feature={feature} index={i} progress={scrollYProgress} total={FEATURES.length} />
                  ))}
                </div>
              </div>
              <GlowEffect progress={scrollYProgress} features={FEATURES} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function FeatureText({ feature, index, progress, total }) {
  const start = index / total;
  const end = (index + 1) / total;
  const opacity = useTransform(progress, [start, start + 0.05, end - 0.05, end], [0, 1, 1, 0]);
  const y = useTransform(progress, [start, start + 0.05, end - 0.05, end], [30, 0, 0, -30]);

  return (
    <motion.div style={{ opacity, y }} className="absolute inset-0 flex flex-col justify-center pr-8">
      <div
        className="mb-4 inline-flex w-fit rounded-full px-4 py-1.5 text-xs font-semibold uppercase tracking-wider"
        style={{ background: `${feature.accent}15`, color: feature.accent }}
      >
        Feature {index + 1}
      </div>
      <h3 className="mb-2 text-3xl font-bold text-gray-900 lg:text-4xl">{feature.title}</h3>
      <p className="mb-4 text-lg font-medium text-gray-600">{feature.subtitle}</p>
      <p className="text-gray-500 leading-relaxed max-w-lg">{feature.desc}</p>
    </motion.div>
  );
}

function FeatureImage({ feature, index, progress, total }) {
  const start = index / total;
  const end = (index + 1) / total;
  const opacity = useTransform(progress, [start, start + 0.05, end - 0.05, end], [0, 1, 1, 0]);

  return (
    <motion.div style={{ opacity }} className="absolute inset-0">
      <Image src={feature.image} alt={feature.title} fill className="object-cover object-top" sizes="300px" />
    </motion.div>
  );
}

function GlowEffect({ progress, features }) {
  // Simple static glow - no per-frame color computation needed
  return (
    <div
      className="absolute -inset-8 -z-10 rounded-full blur-3xl opacity-20"
      style={{ background: '#ea580c' }}
    />
  );
}

/* Mobile: compact horizontal-scroll cards (no phone mockups — saves scroll depth) */
function MobileFeatureShowcase() {
  return (
    <div className="md:hidden">
      <div className="flex gap-4 overflow-x-auto px-5 pb-4 snap-x snap-mandatory scrollbar-hide -mx-1">
        {FEATURES.map((feature, i) => (
          <motion.div
            key={i}
            initial={{ opacity: 0, y: 30 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, margin: '-30px' }}
            transition={{ duration: 0.5, delay: i * 0.08 }}
            className="snap-center shrink-0 w-[80vw] max-w-[320px] rounded-2xl bg-gray-50 p-5"
          >
            <div
              className="mb-3 inline-flex rounded-full px-3 py-1 text-[10px] font-semibold uppercase tracking-wider"
              style={{ background: `${feature.accent}15`, color: feature.accent }}
            >
              Feature {i + 1}
            </div>
            <h3 className="mb-1 text-lg font-bold text-gray-900">{feature.title}</h3>
            <p className="mb-2 text-sm font-medium text-gray-500">{feature.subtitle}</p>
            <p className="text-xs text-gray-400 leading-relaxed line-clamp-3">{feature.desc}</p>
          </motion.div>
        ))}
      </div>
      <p className="text-center text-[10px] text-gray-400 mt-1">Swipe to explore</p>
    </div>
  );
}

export default function FeatureShowcase() {
  return (
    <section id="features" className="bg-white py-24 md:py-0">
      <div className="mx-auto max-w-7xl">
        <div className="px-6 pb-12 md:pb-0 md:pt-24">
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-600"
          >
            Features
          </motion.p>
          <motion.h2
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.1 }}
            className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl"
          >
            Everything Your Restaurant Needs
          </motion.h2>
          <motion.p
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ delay: 0.2 }}
            className="mx-auto mb-16 max-w-2xl text-center text-gray-500"
          >
            From the moment a customer sits down to when they leave — RestroBomb handles it all.
          </motion.p>
        </div>

        <StickyFeatureShowcase />
        <MobileFeatureShowcase />
      </div>
    </section>
  );
}
