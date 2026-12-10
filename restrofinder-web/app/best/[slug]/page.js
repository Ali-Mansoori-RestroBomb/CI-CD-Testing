import { notFound } from "next/navigation";
import Link from "next/link";
import { parseBestSlug, makeBestSlug } from "@/lib/slug";
import { topPicks, SEED_COMBOS, closeDb } from "@/lib/catalog";
import { itemListLd } from "@/lib/schema";
import JsonLd from "@/components/seo/JsonLd";
import Header from "@/components/sections/Header";
import Footer from "@/components/sections/Footer";
import { BRAND } from "@/content/copy";

// Static export: only pre-built slugs are valid.
// Any unlisted slug returns a 404 static page.
export const dynamicParams = false;

export function generateStaticParams() {
  return SEED_COMBOS.map((c) => ({ slug: makeBestSlug(c.cuisine, c.area) }));
}

const cap = (s) => s.replace(/\b\w/g, (m) => m.toUpperCase());

export async function generateMetadata({ params }) {
  const p = parseBestSlug((await params).slug);
  if (!p) return {};
  const c = cap(p.cuisine);
  const a = cap(p.area);
  return {
    title: `Best ${c} in ${a}, Mumbai — ranked by real reviews | RestroFinder`,
    description: `The genuinely best ${c} restaurants in ${a} — ranked by real review intelligence, never paid placement. Honest picks + hidden gems from RestroFinder.`,
    alternates: { canonical: `/best/${makeBestSlug(c, a)}` },
    openGraph: {
      title: `Best ${c} in ${a}, Mumbai — RestroFinder`,
      description: `Honest picks for ${c} in ${a}. No paid rankings, just what people genuinely love.`,
    },
  };
}

export default async function BestPage({ params }) {
  const parsed = parseBestSlug((await params).slug);
  if (!parsed) notFound();

  const c = cap(parsed.cuisine);
  const a = cap(parsed.area);

  // Fetch from the live catalog; closeDb() is called after all pages are built
  // via process.on('exit') registered in catalog.js — the MongoClient stays open
  // across generateStaticParams + all page renders, then Node exits naturally.
  const picks = await topPicks(parsed.cuisine, parsed.area);

  // Emit ItemList JSON-LD only when we have real picks
  const ld = picks.length > 0 ? itemListLd(picks) : null;

  return (
    <>
      {ld && <JsonLd data={ld} />}
      <Header />
      <main className="mx-auto max-w-4xl px-6 py-16">
        {/* Breadcrumb */}
        <nav aria-label="Breadcrumb" className="mb-6 text-sm text-[var(--color-secondary)]">
          <Link href="/" className="hover:text-[var(--color-accent)] transition-colors">RestroFinder</Link>
          <span className="mx-2 text-[var(--color-border)]">/</span>
          <span>Best {c} in {a}</span>
        </nav>

        {/* Page header */}
        <p className="text-sm uppercase tracking-widest text-[var(--color-accent)]">
          RestroFinder · Mumbai
        </p>
        <h1 className="mt-3 text-4xl md:text-5xl leading-tight tracking-tight">
          Best {c} in {a}
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-[var(--color-secondary)] leading-relaxed">
          Ranked by how much people genuinely love it — from real review intelligence, never by who paid.
          No ads, no sponsored spots.
        </p>

        {/* Restaurant list */}
        {picks.length === 0 ? (
          <p className="mt-10 text-[var(--color-secondary)]">
            No picks found yet — check back soon, or{" "}
            <a href={BRAND.appUrl} className="text-[var(--color-accent)] underline underline-offset-4">
              search live on RestroFinder
            </a>
            .
          </p>
        ) : (
          <ol className="mt-10 space-y-4" aria-label={`Best ${c} in ${a}`}>
            {picks.map((r, i) => (
              <li
                key={r.slug ?? r.name}
                className="rounded-2xl glass p-6 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_44px_-14px_rgba(199,255,60,0.28)]"
              >
                <div className="flex items-baseline justify-between gap-4 flex-wrap">
                  <h2 className="text-xl font-medium leading-snug">
                    <span className="text-[var(--color-accent)] mr-2">{i + 1}.</span>
                    {r.name}
                  </h2>
                  <div className="flex items-center gap-3 shrink-0">
                    {r.rating && (
                      <span className="text-sm text-[var(--color-secondary)]">
                        {r.rating}★
                      </span>
                    )}
                    {r.area && r.area !== a && (
                      <span className="text-xs text-[var(--color-secondary)] border border-[var(--color-border)] rounded-full px-2 py-0.5">
                        {r.area}
                      </span>
                    )}
                  </div>
                </div>

                {r.dish && (
                  <p className="mt-2 text-[var(--color-secondary)]">
                    Must try:{" "}
                    <span className="font-medium text-[var(--color-primary)]">{r.dish}</span>
                  </p>
                )}

                {r.gem > 0.4 && (
                  <span className="mt-3 inline-block rounded-full bg-[var(--color-muted)] px-3 py-1 text-xs font-medium text-[var(--color-secondary)]">
                    Hidden gem
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}

        {/* CTA */}
        <div className="mt-12 border-t border-[var(--color-border)] pt-8">
          <p className="text-[var(--color-secondary)] mb-4">
            Want to search by craving, vibe, or in Hinglish?
          </p>
          <a
            href={BRAND.appUrl}
            className="inline-flex items-center gap-2 rounded-full bg-[var(--color-lime)] text-[#0A0712] px-7 py-3.5 text-base font-extrabold transition-all hover:-translate-y-0.5 hover:shadow-[0_14px_44px_-10px_rgba(199,255,60,0.6)]"
          >
            Open RestroFinder →
          </a>
        </div>
      </main>
      <Footer />
    </>
  );
}
