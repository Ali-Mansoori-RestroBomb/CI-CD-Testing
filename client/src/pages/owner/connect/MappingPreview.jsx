const CANONICAL_OPTIONS = [
  { value: '', label: '— skip —' },
  { value: 'order_id', label: 'Order ID' },
  { value: 'placed_at', label: 'Placed at (date/time)' },
  { value: 'total', label: 'Bill total' },
  { value: 'channel', label: 'Channel (dine-in / delivery)' },
  { value: 'phone', label: 'Customer phone' },
  { value: 'name', label: 'Customer name' },
  { value: 'external_item_id', label: 'Item ID' },
  { value: 'category', label: 'Category' },
  { value: 'price', label: 'Price' },
];

export default function MappingPreview({ preview, onConfirm, onChange }) {
  if (!preview?.files?.length) return null;

  const overrides = {};

  function handleSelect(srcCol, canonical) {
    overrides[srcCol] = canonical || null;
    onChange({ ...overrides });
  }

  return (
    <div className="mt-8">
      <h2 className="text-xl font-semibold">Review the mapping</h2>
      <p className="text-sm text-slate-600 mt-1">
        We detected your existing POS export format. Confirm the column mapping, or adjust as needed.
      </p>

      {preview.files.map((f) => (
        <div key={f.name} className="mt-6 border border-slate-200 rounded-xl overflow-hidden">
          <header className="px-4 py-3 bg-slate-50 border-b border-slate-200">
            <p className="font-medium text-slate-800">{f.name}</p>
            <p className="text-xs text-slate-500">{f.rowCount.toLocaleString()} rows · {f.entityType}</p>
          </header>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Your column</th>
                <th className="px-4 py-2">Maps to</th>
                <th className="px-4 py-2">Sample</th>
              </tr>
            </thead>
            <tbody>
              {f.columnMapping.map((cm) => (
                <tr key={cm.source} className="border-t border-slate-200">
                  <td className="px-4 py-2 font-mono text-xs">{cm.source}</td>
                  <td className="px-4 py-2">
                    <select
                      defaultValue={cm.canonical || ''}
                      onChange={(e) => handleSelect(cm.source, e.target.value)}
                      className="border border-slate-300 rounded px-2 py-1 text-sm"
                    >
                      {CANONICAL_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2 text-xs text-slate-500">
                    {f.samplePreview[0]?.[cm.canonical || cm.source] ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}

      <div className="mt-6 flex justify-end">
        <button
          type="button"
          onClick={onConfirm}
          className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
        >
          Confirm import
        </button>
      </div>
    </div>
  );
}
