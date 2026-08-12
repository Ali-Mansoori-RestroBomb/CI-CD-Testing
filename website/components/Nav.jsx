"use client";

import Link from "next/link";
import { useState } from "react";
import { motion, useScroll, useMotionValueEvent } from "framer-motion";

const PRODUCT_LINKS = [
  { href: "/features/qr-ordering", label: "QR Ordering" },
  { href: "/features/kitchen-display", label: "Kitchen Display" },
  { href: "/features/ai-engine", label: "AI Engine" },
  { href: "/features/inventory", label: "Inventory" },
  { href: "/features/analytics", label: "Analytics" },
];

const COMPARE_LINKS = [
  { href: "/vs/petpooja", label: "vs Petpooja" },
  { href: "/vs/dotpe", label: "vs DotPe" },
  { href: "/vs/posist", label: "vs POSist" },
];

export default function Nav({ variant = "transparent" }) {
  const [scrolled, setScrolled] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { scrollY } = useScroll();

  useMotionValueEvent(scrollY, "change", (latest) => {
    if (typeof window !== "undefined") {
      setScrolled(latest > window.innerHeight * 0.8);
    }
  });

  const isSolid = variant === "solid" || scrolled;
  const ctaHref = variant === "transparent" ? "#finale" : "#";

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-50 h-16 transition-colors duration-300 ${
          isSolid ? "bg-surface-base/85 backdrop-blur border-b border-surface-border" : "bg-transparent"
        }`}
      >
        <nav className="mx-auto max-w-7xl h-full px-4 sm:px-6 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2 text-text-primary">
            <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-8 w-auto" />
            <span className="font-display tracking-wider text-lg hidden sm:inline">RESTROBOMB</span>
          </Link>

          <ul className="hidden md:flex items-center gap-8 text-sm text-text-secondary">
            <li className="group relative">
              <button className="hover:text-text-primary transition-colors">Features</button>
              <div className="absolute top-full left-0 mt-2 w-56 rounded-lg bg-surface-raised border border-surface-border opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                {PRODUCT_LINKS.map((link) => (
                  <Link key={link.href} href={link.href} className="block px-4 py-2 hover:bg-surface-elevated text-text-secondary hover:text-text-primary">
                    {link.label}
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="/pricing" className="hover:text-text-primary transition-colors">Pricing</Link></li>
            <li className="group relative">
              <button className="hover:text-text-primary transition-colors">Compare</button>
              <div className="absolute top-full left-0 mt-2 w-44 rounded-lg bg-surface-raised border border-surface-border opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all">
                {COMPARE_LINKS.map((link) => (
                  <Link key={link.href} href={link.href} className="block px-4 py-2 hover:bg-surface-elevated text-text-secondary hover:text-text-primary">
                    {link.label}
                  </Link>
                ))}
              </div>
            </li>
            <li><Link href="/blog" className="hover:text-text-primary transition-colors">Blog</Link></li>
          </ul>

          <Link
            href={ctaHref}
            className="hidden md:inline-flex items-center px-4 py-2 rounded-md bg-amber-500 text-surface-base font-medium text-sm hover:bg-amber-400 transition-colors"
          >
            Book Demo
          </Link>

          <button
            onClick={() => setDrawerOpen(true)}
            className="md:hidden p-2 text-text-primary"
            aria-label="Open menu"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <line x1="3" y1="6" x2="21" y2="6" />
              <line x1="3" y1="12" x2="21" y2="12" />
              <line x1="3" y1="18" x2="21" y2="18" />
            </svg>
          </button>
        </nav>
      </header>

      {drawerOpen && (
        <div className="fixed inset-0 z-[60] md:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setDrawerOpen(false)} />
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="absolute right-0 top-0 bottom-0 w-[85%] max-w-sm bg-surface-base p-6 flex flex-col"
          >
            <button onClick={() => setDrawerOpen(false)} className="self-end p-2 text-text-primary" aria-label="Close menu">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <line x1="6" y1="6" x2="18" y2="18" />
                <line x1="6" y1="18" x2="18" y2="6" />
              </svg>
            </button>
            <div className="flex-1 mt-8 space-y-1 text-text-secondary">
              {PRODUCT_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>{link.label}</Link>
              ))}
              <Link href="/pricing" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>Pricing</Link>
              {COMPARE_LINKS.map((link) => (
                <Link key={link.href} href={link.href} className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>{link.label}</Link>
              ))}
              <Link href="/blog" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>Blog</Link>
              <Link href="/faq" className="block px-3 py-3 hover:bg-surface-elevated rounded-md" onClick={() => setDrawerOpen(false)}>FAQ</Link>
            </div>
            <Link
              href={ctaHref}
              className="block text-center px-4 py-3 rounded-md bg-amber-500 text-surface-base font-medium"
              onClick={() => setDrawerOpen(false)}
            >
              Book Demo
            </Link>
          </motion.div>
        </div>
      )}
    </>
  );
}
