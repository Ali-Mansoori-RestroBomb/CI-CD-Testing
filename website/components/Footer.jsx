import Image from 'next/image';

const LINKS = {
  Product: [
    { label: 'Features', href: '/#features' },
    { label: 'How It Works', href: '/#how-it-works' },
    { label: 'Pricing', href: '/pricing' },
    { label: 'ROI Calculator', href: '/roi-calculator' },
    { label: 'FAQ', href: '/faq' },
    { label: 'Blog', href: '/blog' },
  ],
  Features: [
    { label: 'QR Ordering', href: '/features/qr-ordering' },
    { label: 'Kitchen Display', href: '/features/kitchen-display' },
    { label: 'AI Engine', href: '/features/ai-engine' },
    { label: 'Inventory', href: '/features/inventory' },
    { label: 'Analytics', href: '/features/analytics' },
  ],
  Compare: [
    { label: 'vs Petpooja', href: '/vs/petpooja' },
    { label: 'vs DotPe', href: '/vs/dotpe' },
    { label: 'vs POSist', href: '/vs/posist' },
    { label: 'Contact', href: '/#lead-form' },
  ],
  Legal: [
    { label: 'Privacy Policy', href: '/privacy' },
    { label: 'Terms of Service', href: '/terms' },
  ],
};

export default function Footer() {
  return (
    <footer className="border-t border-gray-200 bg-[var(--color-surface)]">
      <div className="mx-auto max-w-6xl px-6 py-16">
        <div className="grid gap-8 sm:gap-12 md:grid-cols-5">
          {/* Brand */}
          <div className="md:col-span-1">
            <div className="mb-4 flex items-center gap-3">
              <Image
                src="/logo-dark.png"
                alt="RestroBomb"
                width={32}
                height={32}
                className="h-8 w-8 object-contain"
              />
              <span className="text-lg font-bold text-gray-900">RestroBomb</span>
            </div>
            <p className="text-sm text-gray-500 leading-relaxed">
              Your restaurant, digitally supercharged. QR ordering, AI waiter, real-time kitchen display.
            </p>
          </div>

          {/* Link columns */}
          {Object.entries(LINKS).map(([heading, links]) => (
            <div key={heading}>
              <h4 className="mb-4 text-sm font-semibold uppercase tracking-wider text-gray-500">
                {heading}
              </h4>
              <ul className="space-y-2.5">
                {links.map((link) => (
                  <li key={link.label}>
                    <a
                      href={link.href}
                      className="text-sm text-gray-500 transition-colors hover:text-gray-900"
                    >
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div className="mt-12 border-t border-gray-200 pt-8 text-center text-sm text-gray-400">
          &copy; {new Date().getFullYear()} RestroBomb. All rights reserved.
        </div>
      </div>
    </footer>
  );
}
