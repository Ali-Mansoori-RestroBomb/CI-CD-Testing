import Nav from "@/components/Nav";
import Foot from "@/components/Foot";
import SmashCutBreak from "@/components/scrollytelling/SmashCutBreak";
import FinaleCTA from "@/components/scrollytelling/FinaleCTA";
import Scene01Door from "./(home)/_scenes/Scene01Door";
import Scene02WrongOrder from "./(home)/_scenes/Scene02WrongOrder";
import Scene03PassFire from "./(home)/_scenes/Scene03PassFire";
import Scene04Ledger from "./(home)/_scenes/Scene04Ledger";
import Scene05Scan from "./(home)/_scenes/Scene05Scan";
import Scene06Kds from "./(home)/_scenes/Scene06Kds";
import Scene07Brain from "./(home)/_scenes/Scene07Brain";
import Scene08Chai from "./(home)/_scenes/Scene08Chai";

export const metadata = {
  title: "RestroBomb — Restaurant Management Software India | QR Ordering, KDS & AI Brain",
  description: "India's smartest restaurant management platform. QR scan-to-order, real-time kitchen display, AI-powered daily pulse & analytics. Cafe plans from ₹999/month. No app download needed.",
};

export default function Home() {
  return (
    <main className="bg-surface-base text-text-primary">
      <a href="#finale" className="sr-only focus:not-sr-only focus:absolute focus:top-4 focus:left-4 focus:z-[100] bg-amber-500 text-surface-base px-4 py-2 rounded">
        Skip to demo form
      </a>
      <Nav variant="transparent" />

      {/* Act I — Before */}
      <Scene01Door />
      <Scene02WrongOrder />
      <Scene03PassFire />
      <Scene04Ledger />

      {/* Act break */}
      <SmashCutBreak />

      {/* Act II — After */}
      <Scene05Scan />
      <Scene06Kds />
      <Scene07Brain />
      <Scene08Chai />

      {/* Finale */}
      <FinaleCTA />

      <Foot variant="minimal" />
    </main>
  );
}
