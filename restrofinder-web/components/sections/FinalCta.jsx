import Button from "../ui/Button";
import { FINAL, BRAND } from "@/content/copy";

export default function FinalCta() {
  return (
    <section
      className="py-24 md:py-32"
      style={{ background: "var(--color-primary)" }}
    >
      <div className="mx-auto max-w-3xl px-6 text-center">
        {/* Gold ornament */}
        <div
          aria-hidden="true"
          className="mx-auto mb-8 h-px w-16"
          style={{ background: "var(--color-accent)" }}
        />

        <h2
          className="text-[2.25rem] leading-[1.08] tracking-tight text-white sm:text-5xl"
          style={{ fontFamily: "var(--font-serif)" }}
        >
          {FINAL.heading}
        </h2>

        <p className="mt-5 text-lg leading-[1.65] text-stone-400">{FINAL.sub}</p>

        <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
          <Button
            href={BRAND.appUrl}
            className="bg-white text-[var(--color-primary)] hover:bg-[var(--color-accent)] hover:text-white"
          >
            {FINAL.cta}
          </Button>
          <Button
            as="a"
            href="#cities"
            variant="ghost"
            className="text-stone-400 hover:text-white"
          >
            Get the app (soon) →
          </Button>
        </div>
      </div>
    </section>
  );
}
