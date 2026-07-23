import Link from 'next/link';
import { SITE } from '../../data/site';

const COLUMNS = [
  {
    heading: 'Product',
    links: [
      { href: '/#voice', label: 'Voice POS' },
      { href: '/features/qr-ordering', label: 'QR Ordering' },
      { href: '/features/kitchen-display', label: 'Kitchen Display' },
      { href: '/features/inventory', label: 'Inventory' },
      { href: '/features/ai-engine', label: 'AI Engine' },
      { href: '/features/analytics', label: 'Analytics' },
    ],
  },
  {
    heading: 'Solutions',
    links: [
      { href: '/for/cafes', label: 'For Cafes & QSR' },
      { href: '/for/restaurants', label: 'For Restaurants' },
      { href: '/pricing', label: 'Pricing' },
      { href: '/book-demo', label: 'Book a Demo' },
    ],
  },
  {
    heading: 'Compare',
    links: [
      { href: '/vs/petpooja', label: 'vs Petpooja' },
      { href: '/vs/dotpe', label: 'vs DotPe' },
      { href: '/vs/posist', label: 'vs POSist' },
    ],
  },
  {
    heading: 'Resources',
    links: [
      { href: '/blog', label: 'Blog' },
      { href: '/faq', label: 'FAQ' },
      { href: '/glossary', label: 'Glossary' },
      { href: '/roi-calculator', label: 'ROI Calculator' },
      { href: '/privacy', label: 'Privacy' },
      { href: '/terms', label: 'Terms' },
    ],
  },
];

export default function SiteFooter() {
  return (
    <footer className="bg-ink text-paper">
      <div className="mx-auto max-w-7xl px-6 py-16">
        <div className="grid gap-10 md:grid-cols-5">
          <div className="md:col-span-1">
            <div className="flex items-center gap-2">
              <img src="/logo-mark.svg" alt="RestroBomb" className="h-8 w-8" />
              <span className="font-heading font-bold tracking-wide text-lg">RestroBomb</span>
            </div>
            <p className="mt-4 text-sm text-paper/60">{SITE.claim}</p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.heading}>
              <h3 className="text-sm font-semibold uppercase tracking-widest text-paper/50">{col.heading}</h3>
              <ul className="mt-4 space-y-2 text-sm">
                {col.links.map((l) => (
                  <li key={l.href}><Link href={l.href} className="text-paper/80 hover:text-accent transition-colors">{l.label}</Link></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-14 border-t border-white/10 pt-6 text-sm text-paper/50">
          © 2026 RestroBomb · Made in Mumbai
        </div>
      </div>
    </footer>
  );
}
