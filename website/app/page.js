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
  { q: 'Do my customers need to download an app?', a: 'No. RestroBomb works as a Progressive Web App that opens in any smartphone browser. Customers scan the QR code and the menu loads instantly — no app store, no download, no friction.' },
  { q: 'How long does it take to set up?', a: 'Most restaurants go live in under 5 minutes. Add your menu, print QR codes, and you\'re ready. No technician visits, no hardware needed.' },
  { q: 'What happens if the internet goes down?', a: 'The Kitchen Display continues showing existing orders during brief outages and syncs automatically when connectivity returns.' },
  { q: 'How much does it cost?', a: 'Plans start at \u20B9999/month for cafes. No setup fees, no per-order commissions, no annual lock-in. Cancel anytime.' },
  { q: 'What is the Daily Pulse?', a: 'Every morning at 6 AM, you get a WhatsApp message with 3 lines: yesterday\'s revenue, your best seller, and one alert. No app to open, no dashboard to check.' },
  { q: 'Can I use this with my existing POS?', a: 'RestroBomb is a complete platform — QR ordering, kitchen display, analytics, inventory, and AI brain. It replaces your existing tools, not adds on top of them.' },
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
