'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import Button from './ui/Button';
import { useSegment, SEGMENTS } from '../context/SegmentContext';

const NAV_LINKS = [
  { label: 'Features', href: '#features' },
  { label: 'How It Works', href: '#how-it-works' },
  { label: 'Pricing', href: '#pricing' },
];

export default function Navbar() {
  const { segment, setSegment } = useSegment();
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 50);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Lock body scroll when mobile drawer is open
  useEffect(() => {
    if (mobileOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  return (
    <>
      <motion.nav
        initial={{ y: -100 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
        className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${
          scrolled
            ? 'bg-dark/90 backdrop-blur-md border-b border-white/5'
            : 'bg-transparent'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <a href="#" className="flex items-center gap-3">
            <Image
              src="/logo-light.png"
              alt="RestroBomb"
              width={40}
              height={40}
              className="h-10 w-10 object-contain"
              priority
            />
            <span className="text-xl font-bold text-white">RestroBomb</span>
          </a>

          {/* Segment toggle pill — desktop */}
          <div className="hidden md:flex items-center rounded-full bg-white/5 border border-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setSegment(SEGMENTS.QSR)}
              className={`rounded-full px-4 py-2 text-xs font-semibold transition-all ${
                segment === SEGMENTS.QSR ? 'bg-primary-600 text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              QSR & Cafes
            </button>
            <button
              type="button"
              onClick={() => setSegment(SEGMENTS.RESTAURANT)}
              className={`rounded-full px-4 py-2 text-xs font-semibold transition-all ${
                segment === SEGMENTS.RESTAURANT ? 'bg-primary-600 text-white' : 'text-white/60 hover:text-white'
              }`}
            >
              Restaurants & Hotels
            </button>
          </div>

          {/* Desktop links */}
          <div className="hidden items-center gap-8 lg:flex">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-white/70 transition-colors hover:text-white"
              >
                {link.label}
              </a>
            ))}
            <Button href="#lead-form" variant="primary" className="text-sm px-6 py-2.5">
              Get Started
            </Button>
          </div>

          {/* Mobile hamburger */}
          <button
            onClick={() => setMobileOpen(!mobileOpen)}
            className="flex flex-col gap-1.5 md:hidden"
            aria-label="Toggle menu"
          >
            <motion.span
              animate={mobileOpen ? { rotate: 45, y: 6 } : { rotate: 0, y: 0 }}
              className="block h-0.5 w-6 bg-white"
            />
            <motion.span
              animate={mobileOpen ? { opacity: 0 } : { opacity: 1 }}
              className="block h-0.5 w-6 bg-white"
            />
            <motion.span
              animate={mobileOpen ? { rotate: -45, y: -6 } : { rotate: 0, y: 0 }}
              className="block h-0.5 w-6 bg-white"
            />
          </button>
        </div>
      </motion.nav>

      {/* Mobile drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, x: '100%' }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: '100%' }}
            transition={{ type: 'spring', damping: 25, stiffness: 200 }}
            className="fixed inset-0 z-40 bg-dark/95 backdrop-blur-lg pt-24 px-8 md:hidden"
          >
            <div className="flex rounded-full bg-white/5 border border-white/10 p-0.5 mb-6 w-full max-w-xs">
              <button
                type="button"
                onClick={() => setSegment(SEGMENTS.QSR)}
                className={`flex-1 rounded-full py-2.5 text-sm font-semibold transition-all ${segment === SEGMENTS.QSR ? 'bg-primary-600 text-white' : 'text-white/60'}`}
              >
                QSR & Cafes
              </button>
              <button
                type="button"
                onClick={() => setSegment(SEGMENTS.RESTAURANT)}
                className={`flex-1 rounded-full py-2.5 text-sm font-semibold transition-all ${segment === SEGMENTS.RESTAURANT ? 'bg-primary-600 text-white' : 'text-white/60'}`}
              >
                Restaurants & Hotels
              </button>
            </div>
            <div className="flex flex-col gap-6">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={() => setMobileOpen(false)}
                  className="text-2xl font-semibold text-white/80 hover:text-white"
                >
                  {link.label}
                </a>
              ))}
              <Button
                href="#lead-form"
                variant="primary"
                className="mt-4 w-full text-center"
                onClick={() => setMobileOpen(false)}
              >
                Get Started
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
