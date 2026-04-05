import Image from 'next/image';
import ScrollReveal from './ui/ScrollReveal';

const FEATURES = [
  {
    img: '/screenshots/menu.png',
    alt: 'QR Menu',
    title: 'Scan. Order.\nDone.',
    desc: 'No app. No waiter. Customer scans QR, orders from their phone. Kitchen gets it instantly.',
    reverse: false,
  },
  {
    img: '/screenshots/kds.png',
    alt: 'Kitchen Display',
    title: "Kitchen knows what\u2019s first.",
    desc: 'Smart sequencing. AI priority. No shouting. Every dish in the right order, at the right time.',
    reverse: true,
  },
];

export default function FeatureRows() {
  return (
    <div id="features" className="bg-[#fafafa]">
      {FEATURES.map((feat) => (
        <div
          key={feat.alt}
          className={`max-w-[1100px] mx-auto px-6 py-24 lg:py-32 grid grid-cols-1 lg:grid-cols-2 gap-16 lg:gap-20 items-center ${
            feat.reverse ? 'lg:direction-rtl' : ''
          }`}
        >
          <ScrollReveal
            direction={feat.reverse ? 'right' : 'left'}
            className={feat.reverse ? 'lg:order-2' : ''}
          >
            <div className="rounded-2xl overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.08)] border border-black/5">
              <Image
                src={feat.img}
                alt={feat.alt}
                width={600}
                height={1300}
                className="w-full block"
              />
            </div>
          </ScrollReveal>

          <ScrollReveal
            direction={feat.reverse ? 'left' : 'right'}
            className={feat.reverse ? 'lg:order-1' : ''}
          >
            <h3 className="text-[clamp(28px,3.5vw,44px)] font-bold tracking-[-1.2px] leading-[1.1] text-[#111] mb-3.5 whitespace-pre-line">
              {feat.title}
            </h3>
            <p className="text-[15px] text-[#888] leading-relaxed">
              {feat.desc}
            </p>
          </ScrollReveal>
        </div>
      ))}
    </div>
  );
}
