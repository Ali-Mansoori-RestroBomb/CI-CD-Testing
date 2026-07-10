// Soft, on-brand tints built from existing Tailwind palette hues.
export const TINTS = [
  { bg: 'bg-primary-100', fg: 'text-primary-700', ring: 'ring-primary-200' },
  { bg: 'bg-amber-100', fg: 'text-amber-700', ring: 'ring-amber-200' },
  { bg: 'bg-emerald-100', fg: 'text-emerald-700', ring: 'ring-emerald-200' },
  { bg: 'bg-sky-100', fg: 'text-sky-700', ring: 'ring-sky-200' },
  { bg: 'bg-violet-100', fg: 'text-violet-700', ring: 'ring-violet-200' },
  { bg: 'bg-rose-100', fg: 'text-rose-700', ring: 'ring-rose-200' },
  { bg: 'bg-teal-100', fg: 'text-teal-700', ring: 'ring-teal-200' },
  { bg: 'bg-indigo-100', fg: 'text-indigo-700', ring: 'ring-indigo-200' },
];

const NEUTRAL = { bg: 'bg-gray-100', fg: 'text-gray-600', ring: 'ring-gray-200' };

export function categoryTint(category) {
  const key = (category || '').trim();
  if (!key) return NEUTRAL;
  let hash = 0;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * 31 + key.charCodeAt(i)) & 0x7fffffff;
  }
  return TINTS[hash % TINTS.length];
}
