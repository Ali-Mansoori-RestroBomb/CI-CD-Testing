import { SITE } from '../../data/site';

/** Infinite horizontal marquee of customer brand names. Duplicated once for a seamless loop. */
export default function Marquee() {
  const names = SITE.customers;
  return (
    <div className="w-full overflow-hidden">
      <p className="mb-8 text-center text-sm font-medium uppercase tracking-widest text-ink-faint">{SITE.trustLine}</p>
      <div className="relative">
        {/* edge fades */}
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-paper to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-paper to-transparent" />
        <div className="flex w-max marquee-track">
          {[0, 1].map((dup) => (
            <div key={dup} className="flex shrink-0 items-center" aria-hidden={dup === 1 ? true : undefined}>
              {names.map((name) => (
                <span key={name} className="mx-8 font-serif text-2xl md:text-3xl italic text-ink/60">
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
