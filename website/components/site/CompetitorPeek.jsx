import Link from 'next/link';
import { COMPETITORS } from '../../data/competitors';

/**
 * The homepage's doorway to the three comparison pages.
 *
 * Every competitor claim on this page is one already written and sourced in
 * data/competitors.js — the rows are quoted from there by feature name rather
 * than restated, and the reviews are verbatim with their source attached. A
 * comparison is the easiest place on a marketing site to invent something,
 * so this component cannot say anything that file does not.
 */
const ROWS = ['Pricing model', 'Commission per order', 'AI menu chat', 'Weekly AI digest', 'Reliability at peak'];
const OTHERS = ['dotpe', 'posist'];

export default function CompetitorPeek() {
  const p = COMPETITORS.petpooja;
  const rows = ROWS.map((feature) => p.comparisonRows.find((r) => r.feature === feature)).filter(Boolean);
  // One per source, so the pair does not read as one disgruntled reviewer on
  // one site — two of the four cited Petpooja reviews are SoftwareSuggest.
  const seen = new Set();
  const quotes = p.realComplaints
    .filter((q) => {
      const site = q.source.split(' ')[0];
      if (seen.has(site)) return false;
      seen.add(site);
      return true;
    })
    .slice(0, 2);

  return (
    <div className="grid gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-14">
      {/* `min-w-0` is load-bearing. A grid item's default min-width is auto,
          which is its content's min-content width — so the table's
          min-w-[520px] sized the track at 520 and pushed the whole document to
          536px on a 390px phone. The browser then shrink-to-fits, which is why
          it looked like a font-size problem rather than an overflow one. */}
      <div className="min-w-0">
        {/* Scrolls inside itself rather than pushing the page sideways. */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[520px] border-collapse text-left">
            <thead>
              <tr className="border-b border-glassline">
                <th scope="col" className="py-2.5 pr-4 text-[11px] font-medium uppercase tracking-[.14em] text-low" />
                <th scope="col" className="py-2.5 pr-4 text-[11px] font-semibold uppercase tracking-[.14em] text-hi">
                  RestroBomb
                </th>
                <th scope="col" className="py-2.5 text-[11px] font-medium uppercase tracking-[.14em] text-low">
                  {p.name}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.feature} className="border-b border-glassline align-top">
                  <th scope="row" className="py-3 pr-4 text-[13px] font-normal text-mid">{r.feature}</th>
                  <td className="py-3 pr-4 text-[13px] text-hi">{r.restrobomb}</td>
                  <td className="py-3 text-[13px] text-low">{r.competitor}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
          <Link href={`/vs/${p.slug}`} className="text-hi underline decoration-glassline underline-offset-4 hover:decoration-ember">
            The full {p.name} comparison
          </Link>
          {OTHERS.map((key) => (
            <Link
              key={key}
              href={`/vs/${COMPETITORS[key].slug}`}
              className="text-mid underline decoration-glassline underline-offset-4 hover:text-hi hover:decoration-ember"
            >
              vs {COMPETITORS[key].name}
            </Link>
          ))}
        </div>
      </div>

      <div className="min-w-0 space-y-5">
        {quotes.map((q) => (
          /* Keyed by the quote, not the source: two of the four cited reviews
             are the same SoftwareSuggest issue, and React dropped one. */
          <figure key={q.quote} className="border-l-2 border-glassline pl-5">
            <blockquote className="text-[14px] leading-relaxed text-mid">“{q.quote}”</blockquote>
            <figcaption className="mt-2 text-[11.5px] text-low">{q.source}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
