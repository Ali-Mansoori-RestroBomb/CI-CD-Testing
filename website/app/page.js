import Navbar from '../components/Navbar';
import Hero from '../components/Hero';
import Problem from '../components/Problem';
import Solution from '../components/Solution';
import Differentiation from '../components/Differentiation';
import FeatureGrid from '../components/FeatureGrid';
import DemoSection from '../components/DemoSection';
import QSRSpotlight from '../components/QSRSpotlight';
import RestaurantSpotlight from '../components/RestaurantSpotlight';
import WaitlistSection from '../components/WaitlistSection';
import Comparison from '../components/Comparison';
import HowItWorks from '../components/HowItWorks';
import Testimonials from '../components/Testimonials';
import Pricing from '../components/Pricing';
import LeadForm from '../components/LeadForm';
import Footer from '../components/Footer';
import FaqSection from '../components/FaqSection';
import StructuredData from '../components/StructuredData';

const HOME_FAQS = [
  { q: 'What is QR code ordering for restaurants?', a: 'QR code ordering lets your customers scan a code on their table, browse your digital menu on their phone, and place orders directly — no app download needed. Orders appear instantly on your Kitchen Display System, eliminating wrong orders and reducing wait times by up to 70%.' },
  { q: 'How much does restaurant management software cost in India?', a: 'RestroBomb starts at ₹999/month for cafes and ₹1,799/month for restaurants. There are no setup fees, no per-order commissions, and no annual lock-in. You can cancel anytime.' },
  { q: 'Do my customers need to download an app?', a: 'No. RestroBomb works as a Progressive Web App (PWA) that opens in any smartphone browser. Customers scan the QR code and the menu loads instantly — no app store, no download, no friction.' },
  { q: 'How is RestroBomb different from Petpooja?', a: 'RestroBomb offers flat monthly pricing (no custom enterprise quotes), AI-powered upselling and menu chat, three KDS modes (Wave, Rail, Cafe), and setup in minutes with no hardware required. Many restaurants switch from Petpooja for better reliability and transparent pricing.' },
  { q: 'Does RestroBomb work for cafes?', a: 'Yes. RestroBomb has a dedicated Cafe mode with batch-by-item KDS display, counter ordering flow, and QSR-optimized features. Plans start at ₹999/month for cafes.' },
  { q: 'Can I use RestroBomb without a POS terminal?', a: 'Yes. RestroBomb runs on any phone, tablet, or laptop with a browser. No special POS hardware or terminals needed. Your existing devices are all you need.' },
  { q: 'What happens if the internet goes down?', a: 'The Kitchen Display continues showing existing orders during brief outages and syncs automatically when connectivity returns. Staff can also take manual orders using the dashboard.' },
  { q: 'How long does it take to set up RestroBomb?', a: 'Most restaurants go live in under 5 minutes. Sign up, add your menu, print QR codes, and you\'re ready. No technician visits, no hardware installation, no training required.' },
];

const ORG_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'RestroBomb',
  url: 'https://restrobomb.com',
  logo: 'https://restrobomb.com/logo-light.png',
  description: 'Restaurant management software India with QR ordering, kitchen display system, AI analytics, and inventory management. Plans from ₹999/mo.',
  areaServed: 'IN',
  sameAs: [],
};

const APP_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'RestroBomb',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  description: 'QR code ordering system for restaurants India. No app download. Kitchen Display System with Wave, Rail, and Cafe modes. AI-powered upselling and analytics.',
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
      <Navbar />
      <Hero />
      <HowItWorks />
      <Problem />
      <Solution />
      <QSRSpotlight />
      <Differentiation />
      <FeatureGrid />
      <Testimonials />
      <DemoSection />
      <RestaurantSpotlight />
      <WaitlistSection />
      <Comparison />
      <Pricing />
      <FaqSection
        questions={HOME_FAQS}
        title="Frequently Asked Questions"
        subtitle="Everything you need to know about RestroBomb"
      />
      <LeadForm />
      <Footer />
    </main>
  );
}
