import SectionHeading from "../ui/SectionHeading";
import { TRUST } from "@/content/copy";
import { ShieldCheck } from "lucide-react";

export default function Trust() {
  return (
    <section className="relative overflow-hidden py-20 md:py-28">
      <div className="glow" style={{ bottom: "-10%", right: "10%", width: 460, height: 460, background: "#FF7A1A", opacity: 0.07 }} aria-hidden="true" />
      <div className="relative z-10 mx-auto max-w-6xl px-5 sm:px-6">
        <div className="mb-12 text-center">
          <div
            className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-2xl"
            style={{ background: "rgba(199,255,60,0.14)", boxShadow: "0 0 32px -6px rgba(199,255,60,0.5)" }}
            aria-hidden="true"
          >
            <ShieldCheck className="h-7 w-7" style={{ color: "var(--color-lime)" }} aria-hidden="true" />
          </div>
          <SectionHeading className="mx-auto max-w-[32ch] text-center uppercase">
            {TRUST.heading}
          </SectionHeading>
        </div>

        <div className="grid gap-6 md:grid-cols-3">
          {TRUST.pillars.map((pillar, i) => (
            <div key={i} className="rounded-3xl glass p-8">
              <div
                aria-hidden="true"
                className="mb-6 h-1 w-10 rounded-full"
                style={{ background: i === 0 ? "var(--color-lime)" : i === 1 ? "var(--color-magenta)" : "var(--color-amber)" }}
              />
              <h3 className="text-[1.2rem] font-extrabold leading-snug text-[var(--color-ink)]">{pillar.t}</h3>
              <p className="mt-3 text-sm leading-[1.75] text-[var(--color-ink-dim)]">{pillar.d}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
