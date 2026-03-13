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
    'inline-flex items-center justify-center rounded-full px-8 py-3.5 font-semibold text-base transition-all cursor-pointer';
  const variants = {
    primary:
      'bg-primary-600 text-white hover:bg-primary-700',
    secondary: 'bg-gray-100 text-gray-900 hover:bg-gray-200',
    outline:
      'border-2 border-primary-600 text-primary-600 hover:bg-primary-600 hover:text-white',
    ghost: 'text-gray-600 hover:text-gray-900 hover:bg-gray-100',
    dark: 'bg-white text-dark font-semibold hover:bg-white/90',
  };

  const Component = href ? motion.a : motion.button;
  return (
    <Component
      href={href}
      whileHover={{ scale: 1.01 }}
      className={`${base} ${variants[variant]} ${className}`}
      {...props}
    >
      {children}
    </Component>
  );
}
