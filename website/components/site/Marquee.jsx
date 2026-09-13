import { SITE } from '../../data/site';

/**
 * Infinite horizontal marquee of customer brand names.
 *
 * The list is generated from production by `npm run stats`, so its length is
 * not a design decision — it is however many restaurants actually traded last
 * month. The track therefore repeats enough times to fill a wide screen
 * rather than a fixed twice: with four brands, two copies leave a visible gap
 * where the loop restarts. Copies after the first are aria-hidden, so a screen
 * reader hears the list once.
 */
export default function Marquee({ trustLine }) {
  const names = SITE.customers;
  if (names.length === 0) return null;

  const copies = names.length >= 8 ? 2 : names.length >= 4 ? 3 : 4;

  return (
    <div className="w-full overflow-hidden">
      <p className="mb-8 text-center text-sm font-medium uppercase tracking-widest text-low">{trustLine}</p>
      <div className="relative">
        {/* edge fades */}
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-void to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-void to-transparent" />
        {/* Both variables follow the list length: the shift is one copy's
            worth of the track, and the duration keeps the scroll at a
            constant speed whether there are four brands or forty. */}
        <div
          className="marquee-track flex w-max"
          style={{
            '--rb-marquee-shift': `-${(100 / copies).toFixed(4)}%`,
            '--rb-marquee-duration': `${Math.max(18, names.length * 3.75).toFixed(0)}s`,
          }}
        >
          {Array.from({ length: copies }, (_, dup) => (
            <div key={dup} className="flex shrink-0 items-center" aria-hidden={dup > 0 ? true : undefined}>
              {names.map((name) => (
                <span key={name} className="mx-8 text-2xl text-mid md:text-3xl">
                  {name}
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
