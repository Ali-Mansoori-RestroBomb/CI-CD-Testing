import { SITE } from '../../data/site';

export default function LogoBar() {
  return (
    <div className="text-center">
      <p className="text-sm font-semibold uppercase tracking-widest text-ink-faint">{SITE.trustLine}</p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-4">
        {SITE.customers.map((name) => (
          <span key={name} className="font-heading text-lg md:text-xl font-bold tracking-tight text-ink/70">
            {name}
          </span>
        ))}
      </div>
    </div>
  );
}
