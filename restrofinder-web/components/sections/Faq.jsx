import SectionHeading from "../ui/SectionHeading";
import Accordion from "../ui/Accordion";
import { FAQ } from "@/content/copy";

export default function Faq() {
  return (
    <section id="faq" className="py-20 md:py-28" style={{ background: "#F5F3F0" }}>
      <div className="mx-auto max-w-3xl px-6">
        <div className="mb-10 text-center">
          <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-[var(--color-accent)]">
            Got questions?
          </p>
          <SectionHeading>Frequently asked.</SectionHeading>
        </div>
        <Accordion items={FAQ} />
      </div>
    </section>
  );
}
