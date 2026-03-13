'use client';
import ScrollReveal from './ui/ScrollReveal';
import { motion } from 'framer-motion';

const ROWS = [
  { feature: 'Pricing model', restrobomb: 'Flat monthly (₹999–9,599)', petpooja: 'Custom / enterprise', dotpe: 'Per-transaction fee + custom', posist: 'Enterprise / custom' },
  { feature: 'QR ordering (no app)', restrobomb: 'Yes', petpooja: 'Yes', dotpe: 'Yes', posist: 'Yes' },
  { feature: 'Kitchen display (KDS)', restrobomb: 'Yes', petpooja: 'Yes', dotpe: 'Yes', posist: 'Yes' },
  { feature: 'AI menu chat / smart suggestions', restrobomb: 'Yes', petpooja: 'Not a stated focus', dotpe: 'Not a stated focus', posist: 'Not a stated focus' },
  { feature: 'Smart upsell (add-ons / combos)', restrobomb: 'Built-in engine', petpooja: 'Varies', dotpe: 'Varies', posist: 'Varies' },
  { feature: 'Cafe mode (batch by item)', restrobomb: 'Yes', petpooja: 'Varies', dotpe: 'Varies', posist: 'Varies' },
  { feature: 'Target segment', restrobomb: 'Cafés, QSR, restaurants', petpooja: 'All formats', dotpe: 'Merchants', posist: 'Restaurants / enterprise' },
  { feature: 'Setup / time to go live', restrobomb: 'Minutes, no hardware', petpooja: 'Often hardware or longer onboarding', dotpe: 'Often longer onboarding', posist: 'Often hardware or longer onboarding' },
];

const HEADERS = ['Feature', 'RestroBomb', 'Petpooja', 'DotPe', 'Posist'];

export default function Comparison() {
  return (
    <section id="comparison" className="relative bg-white py-20 md:py-28 overflow-hidden">
      <div className="mx-auto max-w-6xl px-5 sm:px-6">
        <ScrollReveal>
          <p className="mb-3 text-center text-sm font-semibold uppercase tracking-widest text-primary-600">
            How we compare
          </p>
          <h2 className="mb-4 text-center text-3xl font-bold text-gray-900 md:text-5xl">
            RestroBomb vs other restaurant tech
          </h2>
          <p className="mx-auto max-w-2xl text-center text-gray-500">
            Compare flat-fee ordering, KDS, and AI — built for cafés and QSRs first.
          </p>
        </ScrollReveal>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mt-14 overflow-x-auto overflow-hidden rounded-2xl border border-gray-200 bg-gray-50/50"
        >
          <div className="grid min-w-[640px] grid-cols-5 gap-px bg-gray-200">
            {HEADERS.map((h, i) => (
              <div
                key={h}
                className={`p-3 font-semibold text-sm sm:text-base sm:p-4 ${i === 0 ? 'bg-white text-gray-900' : i === 1 ? 'bg-primary-50 text-primary-700 text-center' : 'bg-white text-gray-600 text-center'}`}
              >
                {h}
              </div>
            ))}
            {ROWS.map((row, i) => (
              <div key={i} className="contents">
                <div className="bg-white p-3 sm:p-4 text-sm text-gray-700">{row.feature}</div>
                <div className="bg-primary-50/50 p-3 sm:p-4 text-sm text-gray-800 text-center font-medium">{row.restrobomb}</div>
                <div className="bg-white p-3 sm:p-4 text-sm text-gray-500 text-center">{row.petpooja}</div>
                <div className="bg-white p-3 sm:p-4 text-sm text-gray-500 text-center">{row.dotpe}</div>
                <div className="bg-white p-3 sm:p-4 text-sm text-gray-500 text-center">{row.posist}</div>
              </div>
            ))}
          </div>
        </motion.div>

        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a href="/vs/petpooja" className="text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors">
            RestroBomb vs Petpooja →
          </a>
          <a href="/vs/dotpe" className="text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors">
            RestroBomb vs DotPe →
          </a>
          <a href="/vs/posist" className="text-sm font-medium text-primary-600 hover:text-primary-700 transition-colors">
            RestroBomb vs POSist →
          </a>
        </div>
        <p className="mt-4 text-center text-sm text-gray-500">
          Flat monthly pricing. Built for cafés and QSRs first.
        </p>
      </div>
    </section>
  );
}
