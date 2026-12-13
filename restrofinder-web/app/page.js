import Header from "@/components/sections/Header";
import Hero from "@/components/sections/Hero";
import Marquee from "@/components/ui/Marquee";
import Problem from "@/components/sections/Problem";
import Exposed from "@/components/sections/Exposed";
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

export default function Home() { //
  return (
    <>
      <JsonLd data={organizationLd()} />
      <JsonLd data={websiteLd()} />
      <JsonLd data={faqPageLd(FAQ)} />
      <JsonLd data={howToLd(HOW.heading, HOW.steps)} />
      <Header />
      <main>
        <Hero />
        <Marquee
          tone="lime"
          items={[
            "No ads",
            "No sponsored spots",
            "No pay-to-park",
            "Just khaane ka shauk",
            "₹0 to rank",
            "Ranked by genuine love",
          ]}
        />
        <Problem />
        <Exposed />
        <HowItWorks />
        <Features />
        <Trust />
        <Proof />
        <Marquee
          tone="heat"
          reverse
          items={[
            "Chhupa rustam, found",
            "Sasta aur tadakta-fadakta",
            "Hidden gems over loud chains",
            "Bolo kya khaana hai",
            "Real reviews, distilled",
          ]}
        />
        <ComingSoon />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
