'use client';
import ScrollReveal from './ui/ScrollReveal';
import Link from 'next/link';

const SEGMENTS = [
  'Cafés',
  'Quick service restaurants',
  'Coffee chains',
  'Dessert cafés',
  'Fast-growing food brands',
];

export default function DemoSection() {
  return (
    <section className="relative bg-white py-16 md:py-20 overflow-hidden border-t border-gray-100">
      <div className="mx-auto max-w-4xl px-6">
        <ScrollReveal>
          <div className="text-center mb-10">
            <h2 className="mb-4 text-2xl font-bold text-gray-900 sm:text-3xl md:text-4xl">
              See RestroBomb in Action
            </h2>
            <p className="mx-auto mb-8 max-w-xl text-gray-500 text-sm sm:text-base">
              Watch how customers can place orders instantly and how cafés can serve faster while increasing order value.
            </p>
            <Link
              href="#lead-form"
              className="inline-flex items-center justify-center rounded-xl bg-primary-600 px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-primary-600/25 transition-colors hover:bg-primary-700"
            >
              Watch Demo
            </Link>
          </div>
          <div className="text-center pt-10 border-t border-gray-200">
            <h3 className="mb-4 text-lg font-bold text-gray-900 sm:text-xl">
              Perfect for
            </h3>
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
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
