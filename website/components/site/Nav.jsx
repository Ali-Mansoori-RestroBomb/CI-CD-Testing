'use client';
import Link from 'next/link';
import { useState } from 'react';
import { IconMenu, IconX } from './icons';

const PRODUCT_LINKS = [
  { href: '/#features', label: 'Features' },
  { href: '/features/qr-ordering', label: 'QR Ordering' },
  { href: '/features/kitchen-display', label: 'Kitchen Display' },
  { href: '/features/inventory', label: 'Inventory' },
  { href: '/features/ai-engine', label: 'AI Engine' },
  { href: '/features/analytics', label: 'Analytics' },
];
const TOP_LINKS = [
  { href: '/for/cafes', label: 'For Cafes' },
  { href: '/for/restaurants', label: 'For Restaurants' },
  { href: '/pricing', label: 'Pricing' },
];

export default function SiteNav({ sticky = true }) {
  const [open, setOpen] = useState(false);
  const pos = sticky ? 'sticky top-0' : 'relative';

  return (
    <>
      <header className={`${pos} z-50 w-full bg-paper/85 backdrop-blur border-b border-line`}>
        <nav className="mx-auto max-w-7xl h-16 px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-ink">
            <img src="/rb-mark-tile.svg" alt="" aria-hidden="true" className="h-8 w-auto" />
            <span className="font-serif text-2xl tracking-tight">RestroBomb</span>
          </Link>
          <ul className="hidden md:flex items-center gap-7 text-sm text-ink-soft">
            <li className="group relative">
              <button className="hover:text-ink transition-colors">Product</button>
              <div className="absolute top-full left-0 mt-2 w-56 rounded-xl border border-line bg-paper-raised py-1 shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                {PRODUCT_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} className="block px-4 py-2 hover:bg-paper-soft hover:text-ink">{l.label}</Link>
                ))}
              </div>
            </li>
            {TOP_LINKS.map((l) => (
              <li key={l.href}><Link href={l.href} className="hover:text-ink transition-colors">{l.label}</Link></li>
            ))}
          </ul>
          <Link href="/book-demo" className="hidden md:inline-flex items-center rounded-full bg-ink px-5 py-2.5 text-sm font-medium text-paper hover:bg-ink/85 transition-colors">
            Book a Demo
          </Link>
          <button onClick={() => setOpen(true)} className="md:hidden p-2 text-ink" aria-label="Open menu"><IconMenu /></button>
        </nav>
      </header>

      {open && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-0 bottom-0 w-[85%] max-w-sm bg-paper text-ink p-6 flex flex-col">
            <button onClick={() => setOpen(false)} className="self-end p-2" aria-label="Close menu"><IconX /></button>
            <div className="flex-1 mt-6 space-y-1">
              {[...TOP_LINKS, ...PRODUCT_LINKS].map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block px-3 py-3 rounded-lg hover:bg-paper-soft">{l.label}</Link>
              ))}
            </div>
            <Link href="/book-demo" onClick={() => setOpen(false)} className="block text-center rounded-full bg-ink px-4 py-3 font-medium text-paper">Book a Demo</Link>
          </div>
        </div>
      )}
    </>
  );
}
