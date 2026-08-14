import { SITE } from '../../data/site';
import Button from './Button';
import AdvisorEscalator from './AdvisorEscalator';
import { BrainChip } from './StatusChips';
import { IconArrowRight } from './icons';

export default function Hero() {
  const { hero, stats } = SITE;
  return (
    <section className="relative overflow-hidden pb-20 pt-10 md:pb-28">
      <div className="relative z-10 mx-auto grid w-[min(1240px,93%)] items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-[12px] uppercase tracking-[.17em] text-low">{hero.eyebrow}</p>

          <h1 className="mt-5 whitespace-pre-line text-[42px] font-semibold leading-[1.01] tracking-[-.042em] md:text-[66px]">
            <span className="bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent">
              {hero.headline}
            </span>{' '}
            <span className="inline-block whitespace-nowrap bg-[linear-gradient(110deg,#FBF4E2,#F0A64A_38%,#D35224)] bg-clip-text text-transparent">
              {hero.headlineAccent}
            </span>
          </h1>

          <p className="mt-6 max-w-[450px] text-base leading-[1.62] text-mid">{hero.sub}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <Button href="/book-demo" track="home_hero">
              {hero.ctaPrimary}
              <IconArrowRight width={17} height={17} />
            </Button>
            {/* #brain, not #features: the button says "watch the brain work",
                and the feature-slider section it used to point at is gone. */}
            <Button href="#brain" variant="ghost" track="home_hero_how">{hero.ctaSecondary}</Button>
          </div>

          {/* A <dl> group may contain only <dt> then <dd> — a trailing <p> is invalid
              markup, and a visible label beside an sr-only <dt> makes screen readers
              announce it twice. So the label IS the <dt>, and flex-col-reverse puts the
              number on top visually while keeping <dt> first in the DOM. */}
          <dl className="mt-11 flex flex-wrap gap-9">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="mt-1 text-[11.5px] text-low">{s.label}</dt>
                <dd className="text-[30px] font-semibold tracking-[-.03em] tabular-nums text-hi">
                  {s.value.toLocaleString('en-IN')}{s.suffix}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <div className="relative z-10 mb-8 flex items-baseline justify-between px-1">
            <h2 className="text-[15.5px] font-semibold tracking-[-.012em]">
              Aaj kya karna hai
              <span lang="hi" className="ml-2.5 font-deva text-[17px] font-normal text-mid">आज क्या करना है</span>
            </h2>
            <span className="text-[11.5px] text-low">Sample day · Sip &amp; Kush</span>
          </div>
          <AdvisorEscalator />
          <p className="mt-3 px-1 text-[11px] text-low">
            Illustrative advice in the brain&rsquo;s own words. Hover to pause, scroll to step through.
          </p>
        </div>
      </div>

      <div className="relative z-10 mx-auto mt-10 w-[min(1240px,93%)] lg:hidden">
        <BrainChip />
      </div>
    </section>
  );
}
