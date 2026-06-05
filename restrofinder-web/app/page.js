import Header from "@/components/sections/Header";
import Hero from "@/components/sections/Hero";
import Problem from "@/components/sections/Problem";
import HowItWorks from "@/components/sections/HowItWorks";
import Features from "@/components/sections/Features";
import Trust from "@/components/sections/Trust";
import Proof from "@/components/sections/Proof";
import ComingSoon from "@/components/sections/ComingSoon";
import Faq from "@/components/sections/Faq";
import FinalCta from "@/components/sections/FinalCta";
import Footer from "@/components/sections/Footer";
import JsonLd from "@/components/seo/JsonLd";
import { organizationLd, websiteLd, faqPageLd, howToLd } from "@/lib/schema";
import { FAQ, HOW } from "@/content/copy";

export default function Home() {
  return (
    <>
      <JsonLd data={organizationLd()} />
      <JsonLd data={websiteLd()} />
      <JsonLd data={faqPageLd(FAQ)} />
      <JsonLd data={howToLd(HOW.heading, HOW.steps)} />
      <Header />
      <main>
        <Hero />
        <Problem />
        <HowItWorks />
        <Features />
        <Trust />
        <Proof />
        <ComingSoon />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
