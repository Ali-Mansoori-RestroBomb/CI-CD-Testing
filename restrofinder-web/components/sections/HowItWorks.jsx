import SectionHeading from "../ui/SectionHeading";
import { HOW } from "@/content/copy";

export default function HowItWorks() {
  return (
    <section
      id="how"
      className="py-20 md:py-28"
      style={{ background: "var(--color-primary)" }}
    >
      <div className="mx-auto max-w-6xl px-6">
        {/* Eyebrow */}
        <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-[var(--color-accent)]">
          How it works
        </p>
        <SectionHeading className="max-w-[28ch] text-white">
          {HOW.heading}
        </SectionHeading>

        <div className="mt-16 grid gap-8 md:grid-cols-3">
          {HOW.steps.map((step, i) => (
            <div key={i} className="relative">
              {/* Connector line between steps (not last) */}
              {i < HOW.steps.length - 1 && (
                <div
                  aria-hidden="true"
                  className="absolute right-0 top-6 hidden h-px w-8 md:block"
                  style={{
                    background:
                      "linear-gradient(to right, rgba(161,98,7,0.4), transparent)",
                    transform: "translateX(100%)",
                  }}
                />
              )}

              {/* Step number */}
              <div
                className="mb-6 flex h-12 w-12 items-center justify-center rounded-full border text-lg font-bold"
                style={{
                  borderColor: "var(--color-accent)",
                  color: "var(--color-accent)",
                  background: "rgba(161,98,7,0.1)",
                }}
                aria-hidden="true"
              >
                {step.n}
              </div>

              <h3
                className="text-xl font-semibold leading-snug text-white"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                {step.t}
              </h3>
              <p className="mt-3 text-base leading-[1.7] text-stone-400">
                {step.d}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
