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

export default function Home() {
  return (
    <main>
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
      <LeadForm />
      <Footer />
    </main>
  );
}
