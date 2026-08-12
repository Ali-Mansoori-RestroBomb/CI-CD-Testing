import Link from "next/link";

const LEGAL_LINKS = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "mailto:hello@restrobomb.com", label: "Contact" },
];

const PRODUCT_COLUMN = [
  { href: "/features/qr-ordering", label: "QR Ordering" },
  { href: "/features/kitchen-display", label: "Kitchen Display" },
  { href: "/features/ai-engine", label: "AI Engine" },
  { href: "/features/inventory", label: "Inventory" },
  { href: "/features/analytics", label: "Analytics" },
];

const COMPARE_COLUMN = [
  { href: "/vs/petpooja", label: "vs Petpooja" },
  { href: "/vs/dotpe", label: "vs DotPe" },
  { href: "/vs/posist", label: "vs POSist" },
];

const RESOURCES_COLUMN = [
  { href: "/blog", label: "Blog" },
  { href: "/faq", label: "FAQ" },
  { href: "/roi-calculator", label: "ROI Calculator" },
  { href: "/pricing", label: "Pricing" },
];

const COMPANY_COLUMN = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "mailto:hello@restrobomb.com", label: "Contact" },
];

export default function Foot({ variant = "full" }) {
  if (variant === "minimal") {
    return (
      <footer className="bg-surface-base border-t border-surface-border py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm text-text-tertiary">
          <div className="flex items-center gap-2">
            <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-6 w-auto" />
            <span className="font-medium text-text-secondary">RestroBomb</span>
          </div>
          <span>© 2026 RestroBomb · a product of Widski Technologies Pvt Ltd</span>
          <ul className="flex gap-6">
            {LEGAL_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="hover:text-text-primary transition-colors">{link.label}</Link>
              </li>
            ))}
          </ul>
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-surface-base border-t border-surface-border py-16">
      <div className="mx-auto max-w-7xl px-4 sm:px-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-8 mb-12 text-sm">
          <FooterColumn title="Product" links={PRODUCT_COLUMN} />
          <FooterColumn title="Compare" links={COMPARE_COLUMN} />
          <FooterColumn title="Resources" links={RESOURCES_COLUMN} />
          <FooterColumn title="Company" links={COMPANY_COLUMN} />
        </div>
        <div className="pt-8 border-t border-surface-border flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <img src="/rb-mark.svg" alt="" aria-hidden="true" className="h-7 w-auto" />
            <span className="font-medium text-text-primary">RestroBomb</span>
          </div>
          <span className="text-sm text-text-tertiary">
            © 2026 RestroBomb. Built for restaurants in India. · A product of Widski Technologies Pvt Ltd
          </span>
        </div>
      </div>
    </footer>
  );
}

function FooterColumn({ title, links }) {
  return (
    <div>
      <h3 className="font-medium text-text-primary mb-4">{title}</h3>
      <ul className="space-y-2 text-text-secondary">
        {links.map((link) => (
          <li key={link.href}>
            <Link href={link.href} className="hover:text-text-primary transition-colors">{link.label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
