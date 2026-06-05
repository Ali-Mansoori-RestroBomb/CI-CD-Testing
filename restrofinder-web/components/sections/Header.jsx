"use client";
import { useState, useEffect } from "react";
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
      className="sticky top-0 z-40 w-full transition-shadow duration-200"
      style={{
        background: "rgba(250,250,249,0.92)",
        backdropFilter: "blur(8px)",
        WebkitBackdropFilter: "blur(8px)",
        boxShadow: scrolled ? "0 1px 0 0 var(--color-border)" : "none",
      }}
    >
      <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        {/* Logo lockup — two SIBLING links (never nest <a> inside <a>) */}
        <div className="flex items-baseline gap-2">
          <a
            href="/"
            className="text-xl font-semibold tracking-tight text-[var(--color-primary)] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)]"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            RestroFinder
          </a>
          <span className="hidden text-xs text-[var(--color-secondary)] sm:inline">
            by{" "}
            <a
              href={BRAND.parentUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[var(--color-secondary)] transition-colors hover:text-[var(--color-accent)]"
            >
              {BRAND.parent}
            </a>
          </span>
        </div>

        {/* Nav links — hidden on mobile, visible md+ */}
        <nav aria-label="Site navigation" className="hidden items-center gap-8 md:flex">
          <a
            href="#how"
            className="text-sm font-medium text-[var(--color-secondary)] transition-colors hover:text-[var(--color-accent)]"
          >
            How it works
          </a>
          <a
            href="#trust"
            className="text-sm font-medium text-[var(--color-secondary)] transition-colors hover:text-[var(--color-accent)]"
          >
            Our promise
          </a>
          <a
            href="#faq"
            className="text-sm font-medium text-[var(--color-secondary)] transition-colors hover:text-[var(--color-accent)]"
          >
            FAQ
          </a>
        </nav>

        <Button href={BRAND.appUrl} className="text-sm px-5 py-2.5 min-h-[44px]">
          Open app
        </Button>
      </div>
    </header>
  );
}
