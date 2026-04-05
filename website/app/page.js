export const metadata = {
  title: 'RestroBomb — Best Restaurant Billing Software India | QR Ordering, KDS & AI Brain',
  description: 'India\'s smartest restaurant management platform. QR code scan-to-order (no app download), kitchen display system, AI daily pulse on WhatsApp, customer memory & churn recovery. Plans from ₹999/month. Book a 15-min demo.',
  alternates: { canonical: '/' },
  openGraph: {
    title: 'RestroBomb — Best Restaurant Billing Software India',
    description: 'QR code ordering, kitchen display, AI brain for restaurants. Plans from ₹999/mo. No app download needed.',
  },
};

import NavbarV2 from '../components/NavbarV2';
import HeroV2 from '../components/HeroV2';
import PhoneShowcase from '../components/PhoneShowcase';
import PainSection from '../components/PainSection';
import BrainSection from '../components/BrainSection';
import FeatureRows from '../components/FeatureRows';
import StatsBar from '../components/StatsBar';
import PricingMinimal from '../components/PricingMinimal';
import FaqSection from '../components/FaqSection';
import CTAForm from '../components/CTAForm';
import FooterV2 from '../components/FooterV2';
import StructuredData from '../components/StructuredData';

const HOME_FAQS = [
  { q: 'Do my customers need to download an app?', a: 'No. RestroBomb works as a Progressive Web App that opens in any smartphone browser. Customers scan the QR code and the menu loads instantly — no app store, no download, no friction. Works on any Android or iPhone.' },
  { q: 'How long does it take to set up?', a: 'Most restaurants go live in under 5 minutes. Add your menu, print QR codes, and you\'re ready. No technician visits, no hardware needed. Just a phone or tablet for the kitchen display.' },
  { q: 'How much does restaurant billing software cost in India?', a: 'RestroBomb plans start at \u20B9999/month for cafes and small restaurants. Growth plan at \u20B92,499/month adds AI features like daily pulse and customer memory. No setup fees, no per-order commissions, no annual lock-in. Cancel anytime.' },
  { q: 'What is the Daily Pulse feature?', a: 'Every morning at 6 AM, restaurant owners get a WhatsApp message with 3 lines: yesterday\'s revenue, the best-selling item, and one actionable alert. No app to open, no dashboard to check. It\'s like having a manager who never sleeps.' },
  { q: 'How does QR code ordering work for restaurants?', a: 'Each table gets a unique QR code. Customers scan it with their phone camera, the digital menu opens in their browser instantly (no app download), they browse, customize, and place their order. The kitchen gets it on the Kitchen Display System in real-time. No waiter needed for order-taking.' },
  { q: 'What is a Kitchen Display System (KDS)?', a: 'A KDS replaces paper KOT slips in the kitchen. Orders appear on a screen in real-time with smart sequencing — the AI prioritizes what to cook first based on prep time and order urgency. No shouting, no lost orders, no confusion during rush hour.' },
  { q: 'Which is the best restaurant management software in India?', a: 'RestroBomb is India\'s first restaurant management platform with a built-in AI brain. Unlike Petpooja or DotPe which are traditional POS systems, RestroBomb thinks for your restaurant — detecting dead hours, remembering customer preferences, and recovering churned regulars automatically. Plans from \u20B9999/month.' },
  { q: 'Can I use this with my existing POS?', a: 'RestroBomb is a complete platform — QR ordering, kitchen display, analytics, inventory, and AI brain. It replaces your existing billing software and POS, not adds on top of them. Most owners switch completely within a day.' },
  { q: 'Does it work without internet?', a: 'The Kitchen Display continues showing existing orders during brief outages and syncs automatically when connectivity returns. For QR ordering, customers need internet on their phones, but WiFi at the restaurant is enough.' },
  { q: 'How can I reduce wrong orders in my restaurant?', a: 'With QR ordering, customers place orders directly from their phone — no miscommunication between waiter and kitchen. The order goes straight to the Kitchen Display System digitally. Restaurants using RestroBomb report near-zero wrong orders compared to paper KOT systems.' },
  { q: 'How do I increase revenue during dead hours?', a: 'RestroBomb\'s AI brain detects dead hours automatically (e.g., 3 PM when the cafe is empty). It generates a targeted offer and sends it via WhatsApp to nearby customers — all without you doing anything. Restaurant owners see 15-30% more footfall during previously dead hours.' },
  { q: 'Does RestroBomb support GST billing?', a: 'Yes. All invoices are GST-compliant with proper GSTIN, HSN codes, and tax breakdowns. PDF invoices can be emailed to customers automatically.' },
];

const ORG_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'RestroBomb',
  url: 'https://restrobomb.com',
  logo: 'https://restrobomb.com/logo-light.png',
  description: 'Restaurant management platform with QR ordering, kitchen display, and AI brain. Plans from \u20B9999/mo.',
  areaServed: 'IN',
};

const APP_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'RestroBomb',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  description: 'Restaurant management platform with QR ordering, kitchen display system, AI-powered daily pulse, customer memory, and churn recovery.',
  offers: {
    '@type': 'AggregateOffer',
    priceCurrency: 'INR',
    lowPrice: '999',
    highPrice: '9599',
    offerCount: '7',
  },
};

export default function Home() {
  return (
    <main>
      <StructuredData data={ORG_SCHEMA} />
      <StructuredData data={APP_SCHEMA} />
      <NavbarV2 />
      <HeroV2 />
      <PhoneShowcase />
      <PainSection />
      {/* Dark to light transition */}
      <div className="h-[200px] bg-gradient-to-b from-black to-[#fafafa]" />
      <BrainSection />
      <FeatureRows />
      <StatsBar />
      <PricingMinimal />
      <FaqSection
        questions={HOME_FAQS}
        title="Questions?"
        subtitle=""
      />
      <CTAForm />
      <FooterV2 />
    </main>
  );
}
