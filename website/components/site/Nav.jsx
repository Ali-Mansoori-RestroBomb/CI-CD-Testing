'use client';
import Link from 'next/link';
import { useState } from 'react';
import { IconMenu, IconX } from './icons';

const PRODUCT_LINKS = [
  { href: '/#voice', label: 'Voice' },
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

export default function SiteNav({ tone = 'light' }) {
  const [open, setOpen] = useState(false);
  const dark = tone === 'dark';
  const bar = dark ? 'bg-ink/90 text-paper border-white/10' : 'bg-paper/90 text-ink border-line';
  const drop = dark ? 'bg-ink border-white/10' : 'bg-paper-raised border-line';
  const linkHover = dark ? 'hover:text-accent' : 'hover:text-accent-strong';

  return (
    <>
      <header className={`fixed top-0 inset-x-0 z-50 h-16 backdrop-blur border-b ${bar}`}>
        <nav className="mx-auto max-w-7xl h-full px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <img src="/logo-mark.svg" alt="RestroBomb" className="h-8 w-8" />
            <span className="font-heading font-bold tracking-wide text-lg hidden sm:inline">RestroBomb</span>
          </Link>
          <ul className="hidden md:flex items-center gap-7 text-sm">
            <li className="group relative">
              <button className={linkHover}>Product</button>
              <div className={`absolute top-full left-0 mt-2 w-56 rounded-lg border py-1 opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all ${drop}`}>
                {PRODUCT_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} className={`block px-4 py-2 ${linkHover}`}>{l.label}</Link>
                ))}
              </div>
            </li>
            {TOP_LINKS.map((l) => (
              <li key={l.href}><Link href={l.href} className={linkHover}>{l.label}</Link></li>
            ))}
          </ul>
          <Link href="/book-demo" className="hidden md:inline-flex items-center px-4 py-2 rounded-lg bg-accent text-ink font-semibold text-sm hover:bg-accent-strong hover:text-paper transition-colors">
            Book a Demo
          </Link>
          <button onClick={() => setOpen(true)} className="md:hidden p-2" aria-label="Open menu"><IconMenu /></button>
        </nav>
      </header>

      {open && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-0 bottom-0 w-[85%] max-w-sm bg-paper text-ink p-6 flex flex-col">
            <button onClick={() => setOpen(false)} className="self-end p-2" aria-label="Close menu"><IconX /></button>
            <div className="flex-1 mt-6 space-y-1">
              {[...TOP_LINKS, ...PRODUCT_LINKS].map((l) => (
                <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block px-3 py-3 rounded-md hover:bg-line/50">{l.label}</Link>
              ))}
            </div>
            <Link href="/book-demo" onClick={() => setOpen(false)} className="block text-center px-4 py-3 rounded-lg bg-accent text-ink font-semibold">Book a Demo</Link>
          </div>
        </div>
      )}
    </>
  );
}
