import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import DemoForm from '../../components/site/DemoForm';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import { IconCheck } from '../../components/site/icons';
import { SITE } from '../../data/site';
import { waLink } from '../../lib/lead';

export const metadata = {
  title: 'Book a Demo',
  description: 'Book a free 15-minute RestroBomb demo for your cafe or restaurant. We’ll take an order by voice while you watch. Same-day callback.',
  alternates: { canonical: '/book-demo' },
};

const REASSURANCE = [
  'A live voice order during the call',
  'An exact pricing quote on the spot',
  'No obligation, no card, no pressure',
];

export default function BookDemoPage() {
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);
  return (
    /* No `overflow-hidden` here — see app/page.js for why: any ancestor with a
       non-visible overflow becomes the sticky header's containing scroller and
       it stops pinning. MeshBackdrop clips its own orbs. */
    <main className="relative min-h-screen bg-void pt-16 text-hi">
      <MeshBackdrop />
      <SiteNav />
      <section className="relative z-10 mx-auto max-w-6xl px-6 py-16 md:py-24">
        <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
          <div>
            <h1 className="font-heading text-4xl md:text-5xl font-bold tracking-tight">{SITE.finale.title}</h1>
            <p className="mt-4 text-xl text-low">{SITE.finale.sub}</p>
            <ul className="mt-8 space-y-4">
              {REASSURANCE.map((r) => (
                <li key={r} className="flex items-start gap-3 text-mid">
                  <IconCheck width={22} height={22} className="mt-0.5 shrink-0 text-ember" />
                  <span className="text-lg">{r}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="glass rounded-2xl p-6 md:p-8">
            <DemoForm sourcePage="book_demo" />
            {wa && (
              <p className="mt-4 text-center text-sm text-low">
                Prefer chat?{' '}
                <a href={wa} target="_blank" rel="noopener noreferrer" className="font-semibold text-ember">
                  WhatsApp us instead
                </a>
              </p>
            )}
          </div>
        </div>
      </section>
      <SiteFooter />
    </main>
  );
}
