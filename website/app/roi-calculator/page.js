import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import CostCompare from '../../components/site/CostCompare';
import StructuredData from '../../components/StructuredData';
import { breadcrumbSchema } from '../../lib/seo/schema';

/**
 * The route keeps its /roi-calculator URL — it is indexed and linked — but the
 * page no longer calculates a return on investment, because we cannot honestly
 * calculate one. See components/site/CostCompare.jsx for what was there and
 * why it went.
 */
export const metadata = {
  title: 'What It Costs — Compare Against What You Pay Now',
  description:
    'Put in your orders a day, what you pay your current software and any commission, and see the two annual costs side by side. Software cost only, on published prices.',
  alternates: { canonical: 'https://restrobomb.com/roi-calculator' },
  openGraph: {
    title: 'What RestroBomb costs, against what you pay now',
    description:
      'A cost comparison on your own numbers and our published prices. No estimated revenue uplift, because we have not measured one.',
    url: 'https://restrobomb.com/roi-calculator',
    type: 'website',
    siteName: 'RestroBomb',
    locale: 'en_IN',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'What RestroBomb costs, against what you pay now',
    description: 'A cost comparison on your own numbers and our published prices.',
  },
};

export default function CostComparePage() {
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'What it costs', url: '/roi-calculator' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro
              eyebrow="What it costs"
              title={<>Two annual numbers, <span className="text-mesh-ember">both of them real.</span></>}
              sub="Put in your orders a day, what you pay your current software, anything you paid up front, and any commission on your own ordering link. It works out both years side by side and tells you the difference — including when the difference goes the other way."
            />
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 pb-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal><GlassPanel className="p-6 md:p-8"><CostCompare /></GlassPanel></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(760px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              Why this is not an ROI calculator
            </h2>
            <div className="mt-5 space-y-4 text-[14px] leading-relaxed text-mid">
              <p>
                There was one here. It took your revenue, multiplied it by a fixed number for
                “loyalty uplift”, cut your order errors by ninety per cent and your order-taking
                staff cost by three quarters, added the three together and printed a rupee figure
                and a payback period.
              </p>
              <p>
                Every one of those coefficients was made up. Not exaggerated — made up. We do not
                know what installing this does to your revenue, and a figure that precise claims
                that we do. It also sat next to a table asserting that other systems run an eight
                to twelve per cent error rate and have poor support, which is a claim about named
                companies we could not have defended.
              </p>
              <p>
                So the page computes the one thing we do know. Every input above is yours, every
                price is one you can read on the pricing page, and the arithmetic is addition. If
                the software genuinely earns its money at your place, it will show up in your own
                numbers within a month — and you will not have needed us to guess at it.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">Run it against your real bill.</h2>
              <p className="mt-4 text-[15px] text-mid">
                Bring your current invoice to a fifteen-minute call and we will go through it line by line.
              </p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="cost_compare" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="cost_compare" />
    </main>
  );
}
