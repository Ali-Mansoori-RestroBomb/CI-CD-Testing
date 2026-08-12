'use client';
import Link from 'next/link';
import { trackEvent } from '../../lib/lead';

const VARIANTS = {
  solid: 'bg-gradient-to-b from-white to-[#e4ddff] text-[#170d2e] shadow-[0_16px_38px_-14px_rgba(255,255,255,.5)] hover:to-white',
  ghost: 'text-hi bg-glass border border-glassline hover:bg-glass-strong',
  secondary: 'text-hi bg-glass border border-glassline hover:bg-glass-strong', // legacy alias
  ember: 'bg-ember text-cream hover:brightness-110',
};
const SIZES = { lg: 'px-6 py-3.5 text-sm', md: 'px-5 py-2.5 text-sm' };

export default function Button({ href, variant = 'solid', size = 'lg', track, className = '', children, ...rest }) {
  return (
    <Link
      href={href}
      onClick={track ? () => trackEvent('cta_click', { cta: track }) : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-full font-semibold transition-all ${VARIANTS[variant] ?? VARIANTS.solid} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  );
}
