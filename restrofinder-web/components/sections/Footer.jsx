import { BRAND } from "@/content/copy";

export default function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer
      className="border-t border-[var(--color-border)] py-12"
      role="contentinfo"
    >
      <div className="mx-auto max-w-6xl px-6">
        <div className="flex flex-col gap-8 md:flex-row md:items-start md:justify-between">
          {/* Brand */}
          <div>
            <p
              className="text-lg font-semibold text-[var(--color-primary)]"
              style={{ fontFamily: "var(--font-serif)" }}
            >
              RestroFinder
            </p>
            <p className="mt-1 text-sm text-[var(--color-secondary)]">
              A{" "}
              <a
                href={BRAND.parentUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[var(--color-secondary)] underline-offset-2 transition-colors hover:text-[var(--color-accent)] hover:underline"
              >
                {BRAND.parent}
              </a>{" "}
              product.
            </p>
            <p className="mt-4 text-xs text-[var(--color-secondary)]">Made in Mumbai.</p>
          </div>

          {/* Links */}
          <nav aria-label="Footer navigation">
            <ul className="flex flex-wrap gap-x-8 gap-y-3">
              {[
                { label: "How it works", href: "#how" },
                { label: "FAQ", href: "#faq" },
                { label: "Privacy", href: "/privacy" },
                { label: "Contact", href: "mailto:hello@restrofinder.com" },
              ].map((link) => (
                <li key={link.label}>
                  <a
                    href={link.href}
                    className="text-sm text-[var(--color-secondary)] transition-colors hover:text-[var(--color-accent)]"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div
          className="mt-10 border-t border-[var(--color-border)] pt-6 text-xs text-[var(--color-secondary)]"
        >
          &copy; {year} RestroFinder by{" "}
          <a
            href={BRAND.parentUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[var(--color-accent)]"
          >
            {BRAND.parent}
          </a>
          . No paid placements, ever.
        </div>
      </div>
    </footer>
  );
}
