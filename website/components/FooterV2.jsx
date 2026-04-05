export default function FooterV2() {
  return (
    <footer className="bg-black border-t border-white/[0.04] px-6 py-10">
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row justify-between items-center gap-4">
        <div>
          <div className="text-sm font-semibold text-white">RestroBomb</div>
          <div className="text-xs text-white/25 mt-0.5">Your restaurant&apos;s brain.</div>
        </div>
        <div className="flex gap-6">
          {[
            { label: 'Privacy', href: '/privacy' },
            { label: 'Terms', href: '/terms' },
            { label: 'Blog', href: '/blog' },
            { label: 'Pricing', href: '/pricing' },
          ].map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-xs text-white/25 hover:text-white/50 transition-colors"
            >
              {link.label}
            </a>
          ))}
        </div>
      </div>
    </footer>
  );
}
