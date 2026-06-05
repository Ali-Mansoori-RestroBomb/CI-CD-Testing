export default function Pill({ children }) {
  return <span className="inline-flex items-center rounded-full border border-[var(--color-border)] bg-white px-4 py-2 text-sm font-medium text-[var(--color-secondary)]">{children}</span>;
}
