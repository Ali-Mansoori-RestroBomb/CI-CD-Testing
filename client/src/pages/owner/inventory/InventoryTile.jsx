/**
 * InventoryTile — a touchable card tile for the Inventory Home screen.
 *
 * Props:
 *   title    {string}   — tile headline
 *   subtitle {string}   — secondary line beneath title
 *   icon     {ReactNode} — inline SVG node
 *   badge    {string|number} — small orange pill (e.g. count)
 *   alert    {boolean}  — if true, renders with orange-tint bg/border
 *   hero     {boolean}  — if true, stretches to full width (col-span-2)
 *   onClick  {function}
 */
export default function InventoryTile({
  title,
  subtitle,
  icon,
  badge,
  alert = false,
  hero = false,
  onClick,
}) {
  const base =
    'relative flex items-start gap-4 rounded-xl border p-5 cursor-pointer select-none transition-shadow duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500';

  const colorClass = alert
    ? 'bg-primary-50 border-primary-200 hover:shadow-md active:bg-primary-100'
    : 'bg-white border-gray-200 hover:shadow-md active:bg-gray-50';

  const heroClass = hero ? 'col-span-2' : '';

  return (
    <div
      role="button"
      tabIndex={0}
      data-tile
      className={`${base} ${colorClass} ${heroClass}`}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.();
        }
      }}
      style={{ minHeight: '56px' }}
    >
      {/* Icon container */}
      {icon && (
        <div
          className={`mt-0.5 shrink-0 ${
            alert ? 'text-primary-600' : 'text-gray-500'
          }`}
          aria-hidden="true"
        >
          {icon}
        </div>
      )}

      {/* Text */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={`text-sm font-semibold leading-snug ${
              alert ? 'text-primary-700' : 'text-gray-900'
            }`}
          >
            {title}
          </span>
          {badge !== undefined && badge !== null && (
            <span className="inline-flex items-center justify-center rounded-full bg-primary-600 px-2 py-0.5 text-xs font-bold text-white min-w-[20px]">
              {badge}
            </span>
          )}
        </div>
        {subtitle && (
          <p
            className={`mt-0.5 text-xs leading-relaxed ${
              alert ? 'text-primary-600' : 'text-gray-500'
            }`}
          >
            {subtitle}
          </p>
        )}
      </div>

      {/* Chevron */}
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 20 20"
        fill="currentColor"
        className={`mt-0.5 h-4 w-4 shrink-0 ${
          alert ? 'text-primary-400' : 'text-gray-300'
        }`}
        aria-hidden="true"
      >
        <path
          fillRule="evenodd"
          d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
          clipRule="evenodd"
        />
      </svg>
    </div>
  );
}
