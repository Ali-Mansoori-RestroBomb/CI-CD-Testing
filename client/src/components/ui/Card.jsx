export default function Card({ title, children, className = '', padding = 'default', hover }) {
  const paddingClass = padding === 'none' ? 'p-0' : 'p-6';
  return (
    <div
      className={`rounded-xl border border-gray-200 bg-white shadow-card transition-shadow duration-200 ${hover ? 'hover:shadow-card-hover' : ''} ${paddingClass} ${className}`}
    >
      {title && (
        <h2 className="mb-4 text-lg font-semibold text-gray-900">{title}</h2>
      )}
      {children}
    </div>
  );
}
