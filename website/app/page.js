import Navbar from '../components/Navbar';
import Hero from '../components/Hero';
import Problem from '../components/Problem';
import Solution from '../components/Solution';
import FeatureShowcase from '../components/FeatureShowcase';
import WaitlistSection from '../components/WaitlistSection';
import HowItWorks from '../components/HowItWorks';
import Stats from '../components/Stats';
import Pricing from '../components/Pricing';
import LeadForm from '../components/LeadForm';
import Footer from '../components/Footer';

export default function Home() {
  return (
    <main>
      <Navbar />
      <Hero />
      <Problem />
      <Solution />
      <FeatureShowcase />
      <WaitlistSection />
      <HowItWorks />
      <Stats />
      <Pricing />
      <LeadForm />
      <Footer />
    </main>
  );
}
