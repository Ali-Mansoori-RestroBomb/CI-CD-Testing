import SectionHeading from "../ui/SectionHeading";
import { TRUST } from "@/content/copy";
import { ShieldCheck } from "lucide-react";

export default function Trust() {
  return (
    <section
      id="trust"
      className="py-20 md:py-28"
      style={{ background: "#F5F3F0" }}
    >
      <div className="mx-auto max-w-6xl px-6">
        <div className="mb-12 text-center">
          <div
            className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-full"
            style={{ background: "rgba(161,98,7,0.1)" }}
            aria-hidden="true"
          >
            <ShieldCheck
              className="h-6 w-6"
              style={{ color: "var(--color-accent)" }}
              aria-hidden="true"
            />
          </div>
          <SectionHeading className="mx-auto max-w-[32ch] text-center">
            {TRUST.heading}
          </SectionHeading>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {TRUST.pillars.map((pillar, i) => (
            <div
              key={i}
              className="rounded-2xl bg-white p-8 shadow-sm"
            >
              {/* Gold rule top */}
              <div
                aria-hidden="true"
                className="mb-6 h-0.5 w-10 rounded-full"
                style={{ background: "var(--color-accent)" }}
              />
              <h3
                className="text-[1.125rem] font-semibold leading-snug text-[var(--color-primary)]"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                {pillar.t}
              </h3>
              <p className="mt-3 text-sm leading-[1.75] text-[var(--color-secondary)]">
                {pillar.d}
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
