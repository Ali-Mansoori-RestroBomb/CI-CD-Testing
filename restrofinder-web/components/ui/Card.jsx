export default function Card({ className = "", children }) {
  return <div className={`rounded-2xl border border-[var(--color-border)] bg-white p-7 shadow-sm transition-shadow duration-200 hover:shadow-md ${className}`}>{children}</div>;
}
