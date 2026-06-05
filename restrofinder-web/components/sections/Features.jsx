import Card from "../ui/Card";
import SectionHeading from "../ui/SectionHeading";
import { FEATURES } from "@/content/copy";
import {
  Sparkles,
  Gem,
  Users,
  Languages,
  MessageSquareQuote,
  Share2,
} from "lucide-react";

const ICONS = [Sparkles, Gem, Users, Languages, MessageSquareQuote, Share2];

export default function Features() {
  return (
    <section className="py-20 md:py-28">
      <div className="mx-auto max-w-6xl px-6">
        <div className="mb-12 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="mb-3 text-sm font-semibold uppercase tracking-widest text-[var(--color-accent)]">
              What makes it different
            </p>
            <SectionHeading className="max-w-[22ch]">
              Built for the way Mumbai actually eats.
            </SectionHeading>
          </div>
          <p className="max-w-[40ch] text-[var(--color-secondary)] md:text-right">
            Not a clone. Not an ad platform in disguise. A finder that actually finds.
          </p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((feat, i) => {
            const Icon = ICONS[i] || Sparkles;
            return (
              <Card key={i} className="flex flex-col gap-4">
                <div
                  className="flex h-11 w-11 items-center justify-center rounded-xl"
                  style={{ background: "rgba(161,98,7,0.08)" }}
                  aria-hidden="true"
                >
                  <Icon
                    className="h-5 w-5"
                    style={{ color: "var(--color-accent)" }}
                    aria-hidden="true"
                  />
                </div>
                <div>
                  <h3
                    className="text-lg font-semibold leading-snug text-[var(--color-primary)]"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    {feat.t}
                  </h3>
                  <p className="mt-2 text-sm leading-[1.7] text-[var(--color-secondary)]">
                    {feat.d}
                  </p>
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    </section>
  );
}
