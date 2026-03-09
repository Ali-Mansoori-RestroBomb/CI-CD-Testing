'use client';
import ScrollReveal from './ui/ScrollReveal';

const SEGMENTS = [
  'Cafés',
  'Quick service restaurants',
  'Coffee chains',
  'Dessert cafés',
  'Fast-growing food brands',
];

export default function WhoItsFor() {
  return (
    <section className="relative bg-white py-12 md:py-16 overflow-hidden border-t border-gray-100">
      <div className="mx-auto max-w-4xl px-6">
        <ScrollReveal>
          <h2 className="mb-6 text-center text-xl font-bold text-gray-900 sm:text-2xl">
            Perfect for
          </h2>
          <div className="flex flex-wrap justify-center gap-3 sm:gap-4">
            {SEGMENTS.map((label, i) => (
              <span
                key={i}
                className="rounded-full bg-gray-100 px-4 py-2 text-sm font-medium text-gray-700 sm:px-5 sm:py-2.5"
              >
                {label}
              </span>
            ))}
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
