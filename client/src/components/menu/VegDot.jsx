export default function VegDot({ veg = true, className = '' }) {
  const color = veg ? 'text-success-600' : 'text-danger-600';
  return (
    <svg
      viewBox="0 0 20 20"
      className={`h-4 w-4 shrink-0 ${color} ${className}`}
      role="img"
      aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'}
    >
      <rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <circle cx="10" cy="10" r="4.2" fill="currentColor" />
    </svg>
  );
}
