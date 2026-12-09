export default function Pill({ children }) {
  return (
    <span className="inline-flex items-center rounded-full glass px-4 py-2 text-sm font-bold text-[var(--color-ink)] transition-colors hover:border-[var(--color-lime)] hover:text-[var(--color-lime)]">
      {children}
    </span>
  );
}
