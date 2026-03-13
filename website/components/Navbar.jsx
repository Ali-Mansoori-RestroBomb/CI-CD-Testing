'use client';
import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Image from 'next/image';
import Button from './ui/Button';
import { useSegment, SEGMENTS } from '../context/SegmentContext';

const NAV_LINKS = [
  { label: 'Features', href: '/#features' },
  { label: 'Pricing', href: '/pricing' },
  { label: 'ROI Calculator', href: '/roi-calculator' },
  { label: 'Blog', href: '/blog' },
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
            ? 'bg-white/80 backdrop-blur-xl border-b border-gray-200/60'
            : 'bg-transparent'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <a href="#" className="flex items-center gap-3">
            <Image
              src="/logo-dark.png"
              alt="RestroBomb"
              width={40}
              height={40}
              className="h-10 w-10 object-contain"
              priority
            />
            <span className="text-xl font-bold text-gray-900">RestroBomb</span>
          </a>

          {/* Segment toggle pill — desktop */}
          <div className="hidden md:flex items-center rounded-full bg-gray-100 border border-gray-200 p-0.5">
            <button
              type="button"
              onClick={() => setSegment(SEGMENTS.QSR)}
              className={`rounded-full px-3 py-2 text-xs font-semibold transition-all ${
                segment === SEGMENTS.QSR ? 'bg-primary-600 text-white' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              QSR & Cafes
            </button>
            <button
              type="button"
              onClick={() => setSegment(SEGMENTS.CLOUD_KITCHEN)}
              className={`rounded-full px-3 py-2 text-xs font-semibold transition-all ${
                segment === SEGMENTS.CLOUD_KITCHEN ? 'bg-primary-600 text-white' : 'text-gray-600 hover:text-gray-900'
              }`}
            >
              Cloud Kitchen
            </button>
            <button
              type="button"
              onClick={() => setSegment(SEGMENTS.RESTAURANT)}
              className={`rounded-full px-3 py-2 text-xs font-semibold transition-all ${
                segment === SEGMENTS.RESTAURANT ? 'bg-primary-600 text-white' : 'text-gray-600 hover:text-gray-900'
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
                className="text-sm font-medium text-gray-600 transition-colors hover:text-gray-900"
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
              className="block h-0.5 w-6 bg-gray-900"
            />
            <motion.span
              animate={mobileOpen ? { opacity: 0 } : { opacity: 1 }}
              className="block h-0.5 w-6 bg-gray-900"
            />
            <motion.span
              animate={mobileOpen ? { rotate: -45, y: -6 } : { rotate: 0, y: 0 }}
              className="block h-0.5 w-6 bg-gray-900"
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
            className="fixed inset-0 z-40 bg-white backdrop-blur-xl pt-24 px-8 md:hidden"
          >
            <div className="flex flex-wrap gap-1.5 mb-6">
              <button
                type="button"
                onClick={() => setSegment(SEGMENTS.QSR)}
                className={`rounded-full px-4 py-2.5 text-sm font-semibold transition-all ${segment === SEGMENTS.QSR ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                QSR & Cafes
              </button>
              <button
                type="button"
                onClick={() => setSegment(SEGMENTS.CLOUD_KITCHEN)}
                className={`rounded-full px-4 py-2.5 text-sm font-semibold transition-all ${segment === SEGMENTS.CLOUD_KITCHEN ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                Cloud Kitchen
              </button>
              <button
                type="button"
                onClick={() => setSegment(SEGMENTS.RESTAURANT)}
                className={`rounded-full px-4 py-2.5 text-sm font-semibold transition-all ${segment === SEGMENTS.RESTAURANT ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600'}`}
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
                  className="text-2xl font-semibold text-gray-600 hover:text-gray-900"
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
