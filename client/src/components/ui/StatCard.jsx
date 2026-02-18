export default function StatCard({ label, value, subtitle, icon, className = '' }) {
  return (
    <div
      className={`rounded-2xl border border-gray-100 bg-white p-6 shadow-card transition-shadow duration-200 hover:shadow-card-hover ${className}`}
    >
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm font-medium text-gray-500">{label}</p>
          <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
          {subtitle && <p className="mt-0.5 text-xs text-gray-500">{subtitle}</p>}
        </div>
        {icon && <div className="rounded-lg bg-primary-50 p-2 text-primary-600">{icon}</div>}
      </div>
    </div>
  );
}
