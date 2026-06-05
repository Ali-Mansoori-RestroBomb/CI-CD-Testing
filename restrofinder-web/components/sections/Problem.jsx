import SectionHeading from "../ui/SectionHeading";
import { PROBLEM } from "@/content/copy";

export default function Problem() {
  return (
    <section id="problem" className="py-20 md:py-28">
      <div className="mx-auto max-w-6xl px-6">
        {/* Thin gold rule */}
        <div
          aria-hidden="true"
          className="mb-8 h-px w-16"
          style={{ background: "var(--color-accent)" }}
        />

        <div className="grid gap-12 md:grid-cols-[1fr_1.6fr] md:items-start">
          <div>
            <SectionHeading className="max-w-[20ch]">
              {PROBLEM.heading}
            </SectionHeading>
          </div>

          <div>
            <p className="text-[1.1875rem] leading-[1.75] text-[var(--color-secondary)] max-w-[60ch]">
              {PROBLEM.body}
            </p>

            {/* Visual callout */}
            <div
              className="mt-10 flex items-start gap-4 rounded-2xl border-l-4 p-6"
              style={{
                borderLeftColor: "var(--color-accent)",
                background: "rgba(161,98,7,0.05)",
              }}
            >
              <svg
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-accent)]"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"
                />
              </svg>
              <p className="text-sm leading-relaxed text-[var(--color-secondary)]">
                <span className="font-semibold text-[var(--color-primary)]">
                  The chhupa rustam never paid to advertise.
                </span>{" "}
                That's exactly why it never showed up — until now.
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
