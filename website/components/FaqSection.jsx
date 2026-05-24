'use client';

import { useId } from 'react';
import ScrollReveal from '@/components/ui/ScrollReveal';

function PlusMinusIcon() {
  return (
    <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
      {/* Horizontal bar (always visible) */}
      <span className="absolute h-0.5 w-3.5 rounded-full bg-current transition-transform" />
      {/* Vertical bar (rotates to 0 and fades when open) */}
      <span className="absolute h-0.5 w-3.5 rounded-full bg-current rotate-90 transition-all duration-200 group-open:rotate-0 group-open:opacity-0" />
    </span>
  );
}

export default function FaqSection({
  questions = [],
  title = 'Frequently Asked Questions',
  subtitle,
  light = true,
}) {
  const sectionId = useId();

  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: questions.map((item) => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: item.a,
      },
    })),
  };

  const bg = light ? 'bg-[#fafafa]' : 'bg-surface-base';
  const headingColor = light ? 'text-[#111]' : 'text-text-primary';
  const subtitleColor = light ? 'text-[#888]' : 'text-text-tertiary';
  const borderColor = light ? 'border-gray-200' : 'border-surface-border';
  const summaryColor = light ? 'text-[#111] hover:text-primary-600' : 'text-text-primary hover:text-amber-400';
  const answerColor = light ? 'text-[#888]' : 'text-text-secondary';
  const iconColor = light ? 'text-[#aaa]' : 'text-text-tertiary';

  return (
    <section className={`${bg} py-20 sm:py-24`}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />

      <div className="mx-auto max-w-3xl px-5 sm:px-6">
        <ScrollReveal>
          <div className="mb-12 text-center">
            <h2 className={`text-3xl font-bold ${headingColor} sm:text-4xl`}>{title}</h2>
            {subtitle && (
              <p className={`mt-4 text-lg ${subtitleColor}`}>{subtitle}</p>
            )}
          </div>
        </ScrollReveal>

        <div className="space-y-0">
          {questions.map((item, i) => (
            <ScrollReveal key={`${sectionId}-${i}`} delay={i * 0.04}>
              <details
                className={`group border-b ${borderColor} ${i === 0 ? `border-t` : ''}`}
              >
                <summary
                  className={`flex cursor-pointer items-center justify-between gap-4 py-5 text-left text-base font-medium ${summaryColor} transition-colors sm:text-lg [&::-webkit-details-marker]:hidden list-none`}
                >
                  <span>{item.q}</span>
                  <span className={`${iconColor} transition-transform duration-200 group-open:rotate-0`}>
                    <PlusMinusIcon />
                  </span>
                </summary>
                <div className={`pb-5 pr-8 text-sm leading-relaxed ${answerColor} sm:text-base`}>
                  {item.a}
                </div>
              </details>
            </ScrollReveal>
          ))}
        </div>
      </div>
    </section>
  );
}
