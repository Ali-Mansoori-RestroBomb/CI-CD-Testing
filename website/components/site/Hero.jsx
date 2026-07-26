import { SITE } from '../../data/site';
import Button from './Button';
import GradientWave from './GradientWave';
import HeroVisual from './HeroVisual';
import { IconArrowRight } from './icons';

export default function Hero() {
  const { hero } = SITE;
  return (
    <section className="relative overflow-hidden bg-paper pt-16 pb-24 md:pt-24 md:pb-32">
      {/* signature gradient ribbon — floats through the middle of the hero */}
      <GradientWave className="absolute inset-x-0 top-[38%] h-[46%] -z-0" />

      <div className="relative mx-auto max-w-7xl px-6 grid gap-16 lg:grid-cols-2 lg:items-center">
        <div>
          <h1 className="font-serif text-5xl md:text-6xl lg:text-7xl font-normal leading-[1.02] tracking-[-0.015em] text-ink whitespace-pre-line">
            {hero.headline}
          </h1>
          <p className="mt-6 max-w-lg text-lg text-ink-soft">{hero.sub}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button href="/book-demo" track="home_hero">
              {hero.ctaPrimary}
              <IconArrowRight width={18} height={18} />
            </Button>
            <Button href="#features" variant="secondary" track="home_hero_how">{hero.ctaSecondary}</Button>
          </div>
        </div>

        <div className="relative">
          <HeroVisual />
        </div>
      </div>
    </section>
  );
}
