/**
 * The compact heading a frame section uses.
 *
 * Deliberately smaller than SectionHeading: these sections carry a live
 * sequence, and the research this page is built on says everything past the
 * second screenful shares a quarter of the attention. Spending 44px type and
 * 16 units of margin on a heading, six times over, is how a page becomes a
 * scroll. The note sits on the heading's baseline — it labels the frames as
 * demo data without taking a line of its own.
 *
 * `titleAccent` is the title's closing words in the accent colour — what
 * pages used to write as a `<span className="text-mesh-ember">` inside a
 * JSX title, which a CMS field cannot hold.
 */
export default function SectionIntro({ eyebrow, title, titleAccent, sub, note }) {
  return (
    <>
      <p className="text-[11px] uppercase tracking-[.17em] text-low">{eyebrow}</p>
      <h2 className="mt-2.5 max-w-[620px] text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
        {title}
        {titleAccent && (
          <>
            {' '}
            <span className="text-mesh-ember">{titleAccent}</span>
          </>
        )}
      </h2>
      {sub && <p className="mt-2.5 max-w-[600px] text-[14.5px] leading-relaxed text-mid">{sub}</p>}
      {/* Under the copy rather than on the heading's baseline: in the narrow
          column beside a phone frame it was landing mid-air next to the
          title, reading as a stray label rather than as a caveat. */}
      {note && (
        <p className="mt-3.5 flex items-center gap-2 text-[10.5px] uppercase tracking-[.13em] text-low">
          <span className="h-1 w-1 rounded-full bg-low" aria-hidden="true" />
          {note}
        </p>
      )}
    </>
  );
}
