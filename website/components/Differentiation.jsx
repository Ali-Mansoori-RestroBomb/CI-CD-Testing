'use client';
import ScrollReveal from './ui/ScrollReveal';

const BULLETS = [
  'Faster ordering experience',
  'Higher average order value',
  'Better coordination between customers, staff, and kitchen',
  'Insights that help owners run smarter cafés',
];

export default function Differentiation() {
  return (
    <section className="relative bg-[var(--color-surface)] py-16 md:py-20 overflow-hidden">
      <div className="relative mx-auto max-w-4xl px-6">
        <ScrollReveal>
          <h2 className="mb-4 text-center text-2xl font-bold text-gray-900 sm:text-3xl md:text-4xl">
            Not just another QR menu
          </h2>
          <p className="mx-auto mb-10 max-w-2xl text-center text-gray-500 text-sm sm:text-base">
            Most QR menu systems only display the menu. RestroBomb helps cafés improve operations.
          </p>
          <ul className="mx-auto max-w-xl space-y-3 text-gray-700 text-sm sm:text-base">
            {BULLETS.map((item, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary-500" />
                {item}
              </li>
            ))}
          </ul>
        </ScrollReveal>
      </div>
    </section>
  );
}
