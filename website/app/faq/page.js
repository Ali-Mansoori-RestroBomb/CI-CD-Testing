import Nav from '@/components/Nav';
import Breadcrumbs from '@/components/Breadcrumbs';
import FaqSection from '@/components/FaqSection';
import LeadForm from '@/components/LeadForm';
import Foot from '@/components/Foot';
import StructuredData from '@/components/StructuredData';
import { FAQ_CATEGORIES } from '@/data/faqs';

export const metadata = {
  title: 'FAQ — RestroBomb Restaurant Management Software | Common Questions',
  description:
    'Frequently asked questions about RestroBomb restaurant management software. QR ordering, pricing, setup, AI features, Petpooja comparison, and more.',
};

const allQuestions = FAQ_CATEGORIES.flatMap((c) => c.questions);

const organizationSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'RestroBomb',
  url: 'https://restrobomb.com',
  logo: 'https://restrobomb.com/logo-wordmark.svg',
  description:
    "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered upselling & analytics.",
};

const faqPageSchema = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: allQuestions.map((item) => ({
    '@type': 'Question',
    name: item.q,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.a,
    },
  })),
};

export default function FaqPage() {
  return (
    <main>
      <Nav variant="solid" />
      <StructuredData data={organizationSchema} />
      <StructuredData data={faqPageSchema} />

      {/* Breadcrumbs bar */}
      <div className="bg-white border-b border-gray-100">
        <Breadcrumbs items={[{ label: 'FAQ' }]} />
      </div>

      {/* Page header */}
      <section className="bg-white pt-12 pb-4 sm:pt-16 sm:pb-6">
        <div className="mx-auto max-w-3xl px-5 sm:px-6 text-center">
          <h1 className="text-4xl font-bold text-gray-900 sm:text-5xl">
            Frequently Asked Questions
          </h1>
          <p className="mt-4 text-lg text-gray-500">
            Everything you need to know about RestroBomb. Can&apos;t find an
            answer?{' '}
            <a
              href="#lead-form"
              className="text-primary-600 hover:text-primary-700 underline underline-offset-2"
            >
              Get in touch
            </a>
            .
          </p>
        </div>
      </section>

      {/* FAQ categories */}
      {FAQ_CATEGORIES.map((category) => (
        <FaqSection
          key={category.id}
          questions={category.questions}
          title={category.title}
          light
        />
      ))}

      <LeadForm />
      <Foot variant="full" />
    </main>
  );
}
