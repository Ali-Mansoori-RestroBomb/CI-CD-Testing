export default function VegFilter({ value, onChange }) {
  const options = [
    { value: 'all', label: 'All' },
    { value: 'veg', label: 'Veg' },
    { value: 'non_veg', label: 'Non-veg' },
  ];
  return (
    <div className="border-b border-gray-100 bg-white px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-xs font-medium text-gray-500">Show:</span>
        {options.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium transition-all duration-200 ease-out active:scale-95 ${
              value === opt.value
                ? opt.value === 'veg'
                  ? 'bg-green-600 text-white'
                  : opt.value === 'non_veg'
                    ? 'bg-red-600 text-white'
                    : 'bg-primary-600 text-white'
                : 'bg-gray-100 text-gray-700'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}
