"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import Button from "../ui/Button";
import { BRAND } from "@/content/copy";

export default function Header() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header
      className="sticky top-0 z-50 w-full transition-all duration-200"
      style={{
        background: scrolled ? "rgba(10,7,18,0.72)" : "transparent",
        backdropFilter: scrolled ? "blur(12px)" : "none",
        WebkitBackdropFilter: scrolled ? "blur(12px)" : "none",
        borderBottom: scrolled ? "1px solid var(--color-border)" : "1px solid transparent",
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-6">
        {/* Logo lockup — two SIBLING links (never nest <a> inside <a>) */}
        <div className="flex items-baseline gap-2">
          <Link
            href="/"
            className="text-xl font-extrabold tracking-tight text-[var(--color-ink)] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-lime)]"
          >
            Restro<span className="text-lime-glow">Finder</span>
          </Link>
          <span className="hidden text-xs text-[var(--color-ink-dim)] sm:inline">
            by{" "}
            <a
              href={BRAND.parentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-[var(--color-ink-dim)] transition-colors hover:text-[var(--color-lime)]"
            >
              {BRAND.parent}
            </a>
          </span>
        </div>

        <nav aria-label="Site navigation" className="hidden items-center gap-8 md:flex">
          {[
            { href: "#how", label: "How it works" },
            { href: "#honest", label: "Our promise" },
            { href: "#faq", label: "FAQ" },
          ].map((l) => (
            <a
              key={l.href}
              href={l.href}
              className="text-sm font-semibold text-[var(--color-ink-dim)] transition-colors hover:text-[var(--color-lime)]"
            >
              {l.label}
            </a>
          ))}
        </nav>

        <Button href={BRAND.appUrl} className="text-sm px-5 py-2.5 min-h-[44px]">
          Open app
        </Button>
      </div>
    </header>
  );
}
