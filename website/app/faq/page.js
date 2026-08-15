import Nav from '@/components/Nav';
import Breadcrumbs from '@/components/Breadcrumbs';
import FaqSection from '@/components/FaqSection';
import LeadForm from '@/components/LeadForm';
import Foot from '@/components/Foot';
import StructuredData from '@/components/StructuredData';
import QuickAnswer from '@/components/QuickAnswer';
import { FAQ_CATEGORIES } from '@/data/faqs';
import { breadcrumbSchema } from '@/lib/seo/schema';

export const metadata = {
  title: 'RestroBomb FAQ — QR Ordering, KDS, Pricing & Setup',
  description:
    'Answers to common RestroBomb questions: QR scan-to-order, kitchen display, AI Brain, pricing from ₹999/mo, setup time, Swiggy/Zomato sync and Petpooja migration.',
  alternates: { canonical: 'https://restrobomb.com/faq' },
  openGraph: {
    title: 'RestroBomb FAQ — QR Ordering, KDS, Pricing & Setup',
    description:
      'Answers to common RestroBomb questions: QR ordering, KDS, AI Brain, pricing, setup, aggregator sync and migration.',
    url: 'https://restrobomb.com/faq',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'RestroBomb FAQ — QR Ordering, KDS, Pricing & Setup',
    description:
      'Answers to common RestroBomb questions: QR ordering, KDS, AI Brain, pricing, setup, aggregator sync.',
  },
};

const allQuestions = FAQ_CATEGORIES.flatMap((c) => c.questions);

const organizationSchema = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'RestroBomb',
  url: 'https://restrobomb.com',
  logo: 'https://restrobomb.com/og.png',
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

const breadcrumbs = breadcrumbSchema([
  { name: 'Home', url: '/' },
  { name: 'FAQ', url: '/faq' },
]);

export default function FaqPage() {
  return (
    <main className="rb-legacy relative bg-void text-hi">
      <Nav />
      <StructuredData data={organizationSchema} />
      <StructuredData data={faqPageSchema} />
      <StructuredData data={breadcrumbs} />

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

      <div className="bg-white">
        <QuickAnswer
          question="What are the most common questions about RestroBomb?"
          answer="Owners most often ask about pricing (cafés from ₹999/mo, restaurants from ₹1,799/mo), whether customers need an app (no — it's a QR-launched PWA), setup time (live the same day for most cafés), Swiggy/Zomato sync (yes, via Dyno on Growth+), and how RestroBomb compares to Petpooja, DotPe and POSist."
        />
      </div>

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
