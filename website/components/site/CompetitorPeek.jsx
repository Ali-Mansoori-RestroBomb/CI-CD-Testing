import Link from 'next/link';
import { COMPETITORS, COMPARE_ROWS, REVIEW_DISCLAIMER } from '../../data/competitors';

/**
 * The homepage comparison.
 *
 * It has no column of assertions about anybody else, and that is deliberate
 * rather than timid. Comparative advertising is lawful in India where it is
 * honest and does not denigrate — but a feature matrix grading a rival's
 * product "basic" or "limited", or stating as fact that they crash, is
 * exactly the kind of thing that is neither substantiable nor defensible. The
 * previous version of this file did all three. See the note at the top of
 * data/competitors.js for what was removed and why.
 *
 * What is left is stronger anyway: what we do, and the question to ask them
 * about each one. A buyer gets something more useful than our opinion of a
 * rival, and every word is something we can stand behind.
 *
 * Published reviews still appear, verbatim, with their platform and year, and
 * with a disclaimer that they are individual opinions rather than a survey.
 * Quotes are only ever shown for a vendor where the platform and year are
 * real — an empty section beats an invented one.
 */
const VS = ['petpooja', 'dotpe', 'posist'];

export default function CompetitorPeek() {
  // Only vendors whose quotes carry a checkable platform and year.
  const quoted = VS.map((k) => COMPETITORS[k]).filter((c) => c.realComplaints.length > 0);
  const quotes = quoted.flatMap((c) =>
    // One per platform, so a pair does not read as one disgruntled reviewer on
    // one site — two of the four cited Petpooja reviews are SoftwareSuggest.
    c.realComplaints
      .filter((q, i, all) => all.findIndex((o) => o.source.split(' ')[0] === q.source.split(' ')[0]) === i)
      .slice(0, 2)
      .map((q) => ({ ...q, vendor: c.name })),
  );

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr className="border-b border-glassline">
              <th scope="col" className="w-[20%] py-2.5 pr-5 text-[11px] font-medium uppercase tracking-[.14em] text-low">
                What to compare
              </th>
              <th scope="col" className="w-[42%] py-2.5 pr-5 text-[11px] font-semibold uppercase tracking-[.14em] text-hi">
                RestroBomb
              </th>
              <th scope="col" className="py-2.5 text-[11px] font-medium uppercase tracking-[.14em] text-low">
                What to ask anyone else
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARE_ROWS.map((r) => (
              <tr key={r.feature} className="border-b border-glassline align-top">
                <th scope="row" className="py-3 pr-5 text-[13px] font-medium text-mid">{r.feature}</th>
                <td className="py-3 pr-5 text-[13px] leading-relaxed text-hi">{r.restrobomb}</td>
                <td className="py-3 text-[13px] italic leading-relaxed text-low">“{r.ask}”</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
        {VS.map((key) => (
          <Link
            key={key}
            href={`/vs/${COMPETITORS[key].slug}`}
            className="text-mid underline decoration-glassline underline-offset-4 transition-colors hover:text-hi hover:decoration-ember"
          >
            vs {COMPETITORS[key].name}
          </Link>
        ))}
      </div>

      {quotes.length > 0 && (
        <div className="mt-10 border-t border-glassline pt-7">
          <h3 className="text-[11px] font-medium uppercase tracking-[.14em] text-low">
            Published reviews, quoted verbatim
          </h3>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {quotes.map((q) => (
              /* Keyed by the quote, not the source: two of the four cited
                 Petpooja reviews are the same SoftwareSuggest issue. */
              <figure key={q.quote} className="border-l-2 border-glassline pl-5">
                <blockquote className="text-[13.5px] leading-relaxed text-mid">“{q.quote}”</blockquote>
                <figcaption className="mt-2 text-[11.5px] text-low">
                  {q.vendor} · {q.source}
                </figcaption>
              </figure>
            ))}
          </div>
          <p className="mt-5 max-w-[640px] text-[11.5px] leading-relaxed text-low">{REVIEW_DISCLAIMER}</p>
        </div>
      )}
    </div>
  );
}
