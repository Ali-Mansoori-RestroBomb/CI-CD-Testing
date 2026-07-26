'use client';
import Link from 'next/link';
import { trackEvent } from '../../lib/lead';

const VARIANTS = {
  primary: 'bg-ink text-paper hover:bg-ink/85',            // black pill
  secondary: 'bg-paper-soft text-ink hover:bg-line',        // soft grey pill
  accent: 'bg-accent text-ink hover:bg-accent-strong hover:text-paper',
  outline: 'border border-ink/15 text-ink hover:border-ink/40',
};
const SIZES = { lg: 'px-6 py-3 text-base', md: 'px-5 py-2.5 text-sm' };

export default function Button({ href, variant = 'primary', size = 'lg', track, className = '', children, ...rest }) {
  return (
    <Link
      href={href}
      onClick={track ? () => trackEvent('cta_click', { cta: track }) : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-full font-medium transition-colors ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  );
}
