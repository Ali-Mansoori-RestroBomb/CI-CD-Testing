'use client';
import Link from 'next/link';
import { trackEvent } from '../../lib/lead';

const VARIANTS = {
  primary: 'bg-accent text-ink hover:bg-accent-strong hover:text-paper',
  ghost: 'border border-line text-ink hover:border-ink',
  inverse: 'bg-paper text-ink hover:bg-accent',
};
const SIZES = { lg: 'px-7 py-3.5 text-base', md: 'px-5 py-2.5 text-sm' };

export default function Button({ href, variant = 'primary', size = 'lg', track, className = '', children, ...rest }) {
  return (
    <Link
      href={href}
      onClick={track ? () => trackEvent('cta_click', { cta: track }) : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...rest}
    >
      {children}
    </Link>
  );
}
