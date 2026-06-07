import SectionHeading from "../ui/SectionHeading";
import Accordion from "../ui/Accordion";
import { FAQ } from "@/content/copy";

export default function Faq() {
  return (
    <section id="faq" className="py-20 md:py-28">
      <div className="mx-auto max-w-3xl px-5 sm:px-6">
        <div className="mb-10 text-center">
          <p className="mb-4 text-sm font-extrabold uppercase tracking-[0.2em] text-[var(--color-lime)]">
            Got questions?
          </p>
          <SectionHeading className="uppercase">Frequently asked.</SectionHeading>
        </div>
        <Accordion items={FAQ} />
      </div>
    </section>
  );
}
