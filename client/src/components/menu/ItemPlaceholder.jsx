import { categoryTint } from './categoryTint.js';

export default function ItemPlaceholder({ name = '', category = '', className = '' }) {
  const tint = categoryTint(category);
  const initial = (name || '').trim().charAt(0).toUpperCase() || '·';
  return (
    <div
      aria-hidden="true"
      className={`flex h-full w-full items-center justify-center ${tint.bg} ${className}`}
    >
      <span className={`text-3xl font-semibold ${tint.fg} opacity-80`}>{initial}</span>
    </div>
  );
}
