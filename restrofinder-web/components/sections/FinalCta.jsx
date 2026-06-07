import Button from "../ui/Button";
import FoodBackground from "../ui/FoodBackground";
import { FINAL, BRAND } from "@/content/copy";

export default function FinalCta() {
  return (
    <section className="grain relative overflow-hidden py-24 md:py-32">
      {/* soft white ambient + colour whispers */}
      <div className="glow" style={{ top: "-12%", left: "22%", width: 760, height: 760, background: "#FFFFFF", opacity: 0.08 }} aria-hidden="true" />
      <div className="glow animate-glowpulse" style={{ top: "2%", left: "8%", width: 420, height: 420, background: "#FF2E93", opacity: 0.1 }} aria-hidden="true" />
      <div className="glow" style={{ bottom: "-12%", right: "6%", width: 460, height: 460, background: "#C7FF3C", opacity: 0.08 }} aria-hidden="true" />
      <FoodBackground variant="c" />

      <div className="relative z-10 mx-auto max-w-4xl px-5 text-center sm:px-6">
        <p className="mb-5 inline-flex items-center gap-2 rounded-full glass px-4 py-2 text-xs font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">
          <span className="h-2 w-2 rounded-full bg-[var(--color-lime)]" />
          The honest finder
        </p>

        <h2 className="font-extrabold uppercase leading-[0.9] tracking-tight text-[clamp(2.6rem,9vw,5.5rem)]">
          <span className="block text-[var(--color-ink)]">Find where Mumbai</span>
          <span className="block text-heat">actually eats.</span>
        </h2>

        <p className="mx-auto mt-6 max-w-[40ch] text-lg leading-[1.6] text-[var(--color-ink-dim)]">
          {FINAL.sub}
        </p>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-3.5">
          <Button href={BRAND.appUrl} className="px-8 py-4 text-lg">
            {FINAL.cta}
          </Button>
          <Button as="a" href="#cities" variant="glass" className="px-6 py-4">
            Get the app (soon) →
          </Button>
        </div>
      </div>
    </section>
  );
}
