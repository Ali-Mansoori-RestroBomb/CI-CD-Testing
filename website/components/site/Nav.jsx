'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { BrainChip, ChotuChip } from './StatusChips';
import { IconMenu, IconX } from './icons';

const PLATFORM_LINKS = [
  { href: '/features/qr-ordering', label: 'QR ordering', desc: 'Guests scan and order, no app' },
  { href: '/features/kitchen-display', label: 'Kitchen display', desc: 'KOTs on a screen, station-sequenced' },
  { href: '/features/inventory', label: 'Live inventory', desc: 'Auto-86 when stock hits zero' },
  { href: '/features/analytics', label: 'Analytics', desc: 'The day, by channel and by hour' },
  { href: '/for/cafes', label: 'For cafes & QSR', desc: 'Counter billing in seconds' },
  { href: '/for/restaurants', label: 'For dine-in', desc: 'Tables, KOTs, room service' },
];

export default function SiteNav() {
  const [open, setOpen] = useState(false);
  const [tight, setTight] = useState(false);
  const [platformOpen, setPlatformOpen] = useState(false);
  const sheet = useRef(null);
  const toggle = useRef(null);
  const hasOpened = useRef(false);
  const platformTrigger = useRef(null);

  useEffect(() => {
    const onScroll = () => setTight(window.scrollY > 40);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  /* Sheet a11y (spec §4): Escape closes, Tab is trapped inside, focus returns
     to the toggle on close. `hasOpened` exists because this effect also runs on
     mount with open=false — without the guard, every page load below the lg
     breakpoint silently moves focus to the hamburger before the user has read
     anything, and a screen reader opens with "Open menu, button". */
  useEffect(() => {
    if (!open) {
      if (hasOpened.current) toggle.current?.focus();
      return;
    }
    hasOpened.current = true;
    const el = sheet.current;
    const focusables = el.querySelectorAll('a[href], button');
    focusables[0]?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { setOpen(false); return; }
      if (e.key !== 'Tab' || focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <>
      <header className="sticky top-0 z-50 pt-5">
        <nav
          className={`glass mx-auto flex w-[min(1240px,93%)] items-center justify-between rounded-full pl-5 pr-3 transition-all duration-200 ${tight ? 'py-2' : 'py-2.5'}`}
        >
          <Link href="/" className="flex items-center gap-2.5">
            <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-6 w-auto" />
            <span className="text-[17.5px] font-semibold tracking-[-.026em]">RestroBomb</span>
          </Link>

          <ul className="hidden items-center gap-7 text-[13px] text-mid lg:flex">
            <li><Link href="/features/ai-engine" className="text-hi transition-colors hover:text-hi">The Brain</Link></li>
            {/* A hover-only panel puts all six platform links out of reach of a
                keyboard at desktop widths, where the mobile sheet is hidden. So
                this is a real disclosure: hover opens it for pointer users, click
                and Enter/Space open it for everyone, Escape closes it, and moving
                focus out of the group closes it too. */}
            <li
              className="relative"
              onMouseEnter={() => setPlatformOpen(true)}
              onMouseLeave={() => setPlatformOpen(false)}
              onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setPlatformOpen(false); }}
              onKeyDown={(e) => {
                /* Refocus the trigger explicitly: closing the panel hides the
                   focused link's ancestor, and the browser drops focus to
                   <body> rather than anywhere useful. */
                if (e.key === 'Escape') { setPlatformOpen(false); platformTrigger.current?.focus(); }
              }}
            >
              <button
                ref={platformTrigger}
                type="button"
                aria-expanded={platformOpen}
                aria-controls="platform-menu"
                onClick={() => setPlatformOpen((v) => !v)}
                className="transition-colors hover:text-hi"
              >
                Platform
              </button>
              <div
                id="platform-menu"
                className={`rb-menu absolute left-1/2 top-full mt-3 w-[420px] -translate-x-1/2 rounded-3xl p-2 transition-all ${platformOpen ? 'visible opacity-100' : 'invisible opacity-0'}`}
              >
                {PLATFORM_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} className="block rounded-2xl px-3 py-2.5 hover:bg-glass">
                    <span className="block text-[13.5px] text-hi">{l.label}</span>
                    <span className="block text-[11.5px] text-low">{l.desc}</span>
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="/chotu" className="transition-colors hover:text-hi">Chotu</Link></li>
            <li><Link href="/pricing" className="transition-colors hover:text-hi">Pricing</Link></li>
          </ul>

          <div className="flex items-center gap-3">
            <span className="hidden xl:inline-flex"><BrainChip /></span>
            <span className="hidden xl:inline-flex"><ChotuChip /></span>
            <Link
              href="/book-demo"
              className="hidden rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-5 py-2.5 text-[13px] font-semibold text-[#170d2e] shadow-[0_8px_22px_-8px_rgba(255,255,255,.55)] md:inline-flex"
            >
              Book a demo
            </Link>
            <button ref={toggle} onClick={() => setOpen(true)} className="p-2 text-hi lg:hidden" aria-label="Open menu">
              <IconMenu />
            </button>
          </div>
        </nav>
      </header>

      {open && (
        <div className="fixed inset-0 z-[60] lg:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setOpen(false)} />
          {/* Same reason as the Platform panel: a sheet the page shows through
              is a sheet you cannot read. */}
          <div ref={sheet} role="dialog" aria-modal="true" aria-label="Menu" className="rb-menu absolute bottom-0 right-0 top-0 flex w-[86%] max-w-sm flex-col rounded-l-3xl p-6">
            <button onClick={() => setOpen(false)} className="self-end p-2 text-hi" aria-label="Close menu"><IconX /></button>
            {/* Mirrors the desktop bar: The Brain, Platform, Chotu, Pricing.
                Chotu was missing here entirely, and the six platform links ran
                flat with no heading — eight equal-looking rows where the
                desktop has four groups, so nothing told you Platform was a
                section rather than a page. */}
            <div className="mt-4 flex-1 overflow-y-auto">
              <Link href="/features/ai-engine" onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-3 text-hi hover:bg-glass">The Brain</Link>
              <Link href="/chotu" onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-3 text-hi hover:bg-glass">Chotu</Link>

              <p className="mt-4 px-3 text-[11px] font-semibold uppercase tracking-[.12em] text-low">Platform</p>
              <div className="mt-1 space-y-1">
                {PLATFORM_LINKS.map((l) => (
                  <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="block rounded-2xl px-3 py-2.5 text-mid hover:bg-glass">{l.label}</Link>
                ))}
              </div>

              <Link href="/pricing" onClick={() => setOpen(false)} className="mt-4 block rounded-2xl px-3 py-3 text-hi hover:bg-glass">Pricing</Link>
            </div>
            <div className="mb-4 flex gap-2"><BrainChip /><ChotuChip /></div>
            <Link href="/book-demo" onClick={() => setOpen(false)} className="block rounded-full bg-gradient-to-b from-white to-[#e8e2ff] py-3 text-center font-semibold text-[#170d2e]">
              Book a demo
            </Link>
          </div>
        </div>
      )}
    </>
  );
}
