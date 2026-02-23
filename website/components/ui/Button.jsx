'use client';
import { motion } from 'framer-motion';

export default function Button({
  children,
  href,
  variant = 'primary',
  className = '',
  ...props
}) {
  const base =
    'inline-flex items-center justify-center rounded-xl px-8 py-3.5 font-semibold text-base transition-all cursor-pointer';
  const variants = {
    primary:
      'bg-primary-600 text-white hover:bg-primary-700 shadow-lg shadow-primary-600/25',
    outline:
      'border-2 border-primary-600 text-primary-600 hover:bg-primary-600 hover:text-white',
    ghost: 'text-white/80 hover:text-white hover:bg-white/10',
    dark: 'bg-white text-dark font-semibold hover:bg-white/90',
  };

  const Component = href ? motion.a : motion.button;
  return (
    <Component
      href={href}
      whileHover={{ scale: 1.03 }}
      whileTap={{ scale: 0.97 }}
      className={`${base} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </Component>
  );
}
