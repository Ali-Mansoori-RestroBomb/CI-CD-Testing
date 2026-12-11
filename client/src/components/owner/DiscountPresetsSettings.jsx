import { useState } from 'react';

function newDiscount() {
  return { name: '', type: 'percent', value: 0, maxAmount: '', enabled: true };
}

export default function DiscountPresetsSettings({ settings = {}, onSave }) {
  const [discounts, setDiscounts] = useState(() => settings.discounts ?? []);
  const [saving, setSaving] = useState(false);

  const update = (idx, field, value) => {
    setDiscounts((prev) =>
      prev.map((d, i) => (i === idx ? { ...d, [field]: value } : d))
    );
  };

  const remove = (idx) => {
    setDiscounts((prev) => prev.filter((_, i) => i !== idx));
  };

  const add = () => {
    setDiscounts((prev) => [...prev, newDiscount()]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ discounts });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {discounts.length > 0 && (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                <th className="pb-2 pr-2 font-medium">Name</th>
                <th className="pb-2 pr-2 font-medium">Type</th>
                <th className="pb-2 pr-2 font-medium">Value</th>
                <th className="pb-2 pr-2 font-medium">Max (optional)</th>
                <th className="pb-2 pr-2 font-medium">Enabled</th>
                <th className="pb-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {discounts.map((d, idx) => (
                <tr key={idx} className="border-b border-gray-100">
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      value={d.name}
                      placeholder="Discount name"
                      onChange={(e) => update(idx, 'name', e.target.value)}
                      className="w-28 rounded border border-gray-200 px-2 py-1 text-sm text-gray-800"
                      aria-label="Discount name"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      value={d.type}
                      onChange={(e) => update(idx, 'type', e.target.value)}
                      className="rounded border border-gray-200 px-2 py-1 text-sm text-gray-800"
                      aria-label="Discount type"
                    >
                      <option value="percent">Percent (%)</option>
                      <option value="flat">Flat (₹)</option>
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      min={0}
                      value={d.value}
                      onChange={(e) => update(idx, 'value', Number(e.target.value))}
                      className="w-20 rounded border border-gray-200 px-2 py-1 text-sm text-gray-800"
                      aria-label="Discount value"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      min={0}
                      value={d.maxAmount ?? ''}
                      placeholder="—"
                      onChange={(e) =>
                        update(idx, 'maxAmount', e.target.value === '' ? '' : Number(e.target.value))
                      }
                      className="w-20 rounded border border-gray-200 px-2 py-1 text-sm text-gray-800"
                      aria-label="Max discount amount"
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <label className="flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={!!d.enabled}
                        onChange={(e) => update(idx, 'enabled', e.target.checked)}
                        className="h-4 w-4"
                        aria-label="Enable discount"
                      />
                      <span className="text-xs text-gray-600">{d.enabled ? 'On' : 'Off'}</span>
                    </label>
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() => remove(idx)}
                      aria-label="Remove discount"
                      className="flex h-8 w-8 items-center justify-center rounded text-gray-400 hover:text-red-500"
                    >
                      <svg
                        xmlns="http://www.w3.org/2000/svg"
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <line x1="18" y1="6" x2="6" y2="18" />
                        <line x1="6" y1="6" x2="18" y2="18" />
                      </svg>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <button
        type="button"
        onClick={add}
        aria-label="Add discount"
        className="flex min-h-[44px] items-center gap-1.5 rounded border border-dashed border-gray-300 px-3 py-2 text-sm text-gray-600 hover:border-gray-400 hover:text-gray-800"
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
        Add discount
      </button>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="min-h-[44px] rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
