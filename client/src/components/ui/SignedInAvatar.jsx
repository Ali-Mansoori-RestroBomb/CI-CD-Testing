/**
 * Compact "who's signed in" indicator — a fixed-size circular avatar with
 * initials, not a name pill, so it never forces callers to guess how much
 * space to reserve for it. Full identity reaches everyone via the native
 * title tooltip (mouse) and the aria-label (screen readers). Falls back
 * through email/role: `name` is only on the token for staff who logged in
 * after this shipped and have a name set on their Staff record.
 */

/** "Jane Bhatt" -> "JB", "jane@x.com" -> "JA", "manager" -> "MA", nothing -> "?" */
export function initialsFor(source) {
  const trimmed = String(source || '').trim();
  if (!trimmed) return '?';
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length > 1) return (words[0][0] + words[1][0]).toUpperCase();
  return trimmed.slice(0, 2).toUpperCase();
}

export default function SignedInAvatar({ user, className = '' }) {
  const label = user?.name || user?.email || user?.role || 'Signed in';
  return (
    <div
      title={label}
      aria-label={`Signed in as ${label}`}
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[13px] font-bold text-white ${className}`}
    >
      {initialsFor(user?.name || user?.email || user?.role)}
    </div>
  );
}
