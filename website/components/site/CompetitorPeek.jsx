import Link from 'next/link';
import { COMPETITORS, COMPARE_ROWS } from '../../data/competitors';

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
 * There are no competitor reviews here either. Choosing which of a stranger's
 * reviews to reprint is a claim about that company made by the act of choosing,
 * however verbatim each quote is, and it is not one we can substantiate.
 */
const VS = ['petpooja', 'dotpe', 'posist'];

export default function CompetitorPeek() {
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

    </div>
  );
}
