/**
 * The twelve brain skills, as a grid.
 *
 * Deliberately typographic rather than screenshotted. The rule this page runs
 * on is that every product visual is a real capture — and these panels only
 * fill with anything worth photographing when they are pointed at a real
 * restaurant's data and a live model key. A mocked-up dashboard here would be
 * an invented UI, which is the one thing the page is not allowed to show. So
 * the skills are named and described, and the frames above prove the product
 * they belong to is real.
 *
 * Every name matches a panel that ships in the owner dashboard today.
 */
export default function BrainSkills({ skills }) {
  return (
    /* Twelve rows in one column is the longest thing on the phone page, so the
       rhythm tightens below sm rather than the list getting shorter — cutting
       skills to save scroll would be trading the argument for the pixels. */
    <ul className="mt-7 grid gap-x-7 gap-y-px sm:grid-cols-2 lg:grid-cols-3">
      {skills.map((s) => (
        <li key={s.name} className="border-t border-glassline py-2.5 sm:py-3.5">
          <h3 className="text-[13.5px] font-semibold tracking-[-.01em] text-hi">{s.name}</h3>
          <p className="mt-0.5 text-[13px] leading-snug text-mid sm:mt-1 sm:leading-relaxed">{s.line}</p>
        </li>
      ))}
    </ul>
  );
}
