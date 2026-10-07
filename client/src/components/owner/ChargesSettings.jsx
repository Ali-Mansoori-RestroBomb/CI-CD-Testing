import { Fragment, useState } from 'react';

function newCharge() {
  return { name: '', type: 'flat', value: 0, autoApplyTo: 'none' };
}

export default function ChargesSettings({ settings = {}, onSave }) {
  const [charges, setCharges] = useState(() => settings.charges ?? []);
  // GST rate (%). Empty/0 = GST off → bills print directly with no CGST/SGST lines.
  const [gstRatePercent, setGstRatePercent] = useState(() =>
    settings.gstRatePercent != null && settings.gstRatePercent !== '' ? String(settings.gstRatePercent) : ''
  );
  const [saving, setSaving] = useState(false);

  const updateCharge = (idx, field, value) => {
    setCharges((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, [field]: value } : c))
    );
  };

  // A slab charge (type 'slab') is a fixed amount picked by the bill's item total —
  // "1–100 → ₹10, 101–150 → ₹15 …". Its rows live on the charge as `slabs`.
  const changeType = (idx, type) => {
    setCharges((prev) => prev.map((c, i) => (i === idx
      ? { ...c, type, ...(type === 'slab' ? { value: 0, slabs: c.slabs || [] } : {}) }
      : c)));
  };
  const updateSlab = (idx, row, field, value) => {
    setCharges((prev) => prev.map((c, i) => (i === idx
      ? { ...c, slabs: (c.slabs || []).map((sl, r) => (r === row ? { ...sl, [field]: Number(value) } : sl)) }
      : c)));
  };
  const addSlab = (idx) => {
    setCharges((prev) => prev.map((c, i) => {
      if (i !== idx) return c;
      const last = (c.slabs || [])[(c.slabs || []).length - 1];
      return { ...c, slabs: [...(c.slabs || []), { upTo: last ? last.upTo + 100 : 100, amount: 0 }] };
    }));
  };
  const removeSlab = (idx, row) => {
    setCharges((prev) => prev.map((c, i) => (i === idx ? { ...c, slabs: (c.slabs || []).filter((_, r) => r !== row) } : c)));
  };

  const removeCharge = (idx) => {
    setCharges((prev) => prev.filter((_, i) => i !== idx));
  };

  const addCharge = () => {
    setCharges((prev) => [...prev, newCharge()]);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ charges, gstRatePercent: gstRatePercent.trim() === '' ? 0 : Number(gstRatePercent) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Charges table */}
      <div>
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Preset charges</h3>
        {charges.length > 0 && (
          <div className="overflow-x-auto mb-3">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
                  <th className="pb-2 pr-2 font-medium">Name</th>
                  <th className="pb-2 pr-2 font-medium">Type</th>
                  <th className="pb-2 pr-2 font-medium">Value</th>
                  <th className="pb-2 pr-2 font-medium">Auto-apply to</th>
                  <th className="pb-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {charges.map((charge, idx) => (
                  <Fragment key={idx}>
                  <tr className="border-b border-gray-100">
                    <td className="py-2 pr-2">
                      <input
                        type="text"
                        value={charge.name}
                        placeholder="e.g. Container"
                        onChange={(e) => updateCharge(idx, 'name', e.target.value)}
                        className="w-28 rounded border border-gray-200 px-2 py-1 text-sm"
                      />
                    </td>
                    <td className="py-2 pr-2">
                      <select
                        value={charge.type}
                        onChange={(e) => changeType(idx, e.target.value)}
                        className="rounded border border-gray-200 px-2 py-1 text-sm"
                      >
                        <option value="flat">Flat</option>
                        <option value="percent">Percent</option>
                        <option value="slab">By bill amount</option>
                      </select>
                    </td>
                    <td className="py-2 pr-2">
                      {charge.type === 'slab' ? (
                        <span className="text-xs text-gray-500">Slabs below</span>
                      ) : (
                        <input
                          type="number"
                          min={0}
                          value={charge.value}
                          onChange={(e) => updateCharge(idx, 'value', Number(e.target.value))}
                          className="w-20 rounded border border-gray-200 px-2 py-1 text-sm"
                        />
                      )}
                    </td>
                    <td className="py-2 pr-2">
                      <select
                        value={charge.autoApplyTo}
                        onChange={(e) => updateCharge(idx, 'autoApplyTo', e.target.value)}
                        className="rounded border border-gray-200 px-2 py-1 text-sm"
                      >
                        <option value="none">None</option>
                        <option value="takeaway">Takeaway</option>
                        <option value="delivery">Delivery</option>
                        <option value="dine_in">Dine-in</option>
                        <option value="all">All</option>
                      </select>
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => removeCharge(idx)}
                        aria-label="Remove charge"
                        className="flex items-center justify-center rounded p-1 text-gray-400 hover:text-red-500"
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
                  {charge.type === 'slab' && (
                    <tr className="border-b border-gray-100">
                      <td colSpan={5} className="pb-3 pl-2">
                        <p className="mb-1.5 text-xs text-gray-500">
                          Item total (before GST) up to ₹X pays ₹Y. Above the last slab, the last amount applies.
                        </p>
                        <div className="space-y-1.5">
                          {(charge.slabs || []).map((sl, row) => (
                            <div key={row} className="flex items-center gap-2 text-sm">
                              <span className="text-gray-500">Up to ₹</span>
                              <input
                                type="number"
                                min={1}
                                aria-label={`Slab ${row + 1} up to`}
                                value={sl.upTo}
                                onChange={(e) => updateSlab(idx, row, 'upTo', e.target.value)}
                                className="w-20 rounded border border-gray-200 px-2 py-1"
                              />
                              <span className="text-gray-500">pays ₹</span>
                              <input
                                type="number"
                                min={0}
                                aria-label={`Slab ${row + 1} amount`}
                                value={sl.amount}
                                onChange={(e) => updateSlab(idx, row, 'amount', e.target.value)}
                                className="w-20 rounded border border-gray-200 px-2 py-1"
                              />
                              <button
                                type="button"
                                onClick={() => removeSlab(idx, row)}
                                aria-label={`Remove slab ${row + 1}`}
                                className="rounded p-1 text-gray-400 hover:text-red-500"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                  <line x1="18" y1="6" x2="6" y2="18" />
                                  <line x1="6" y1="6" x2="18" y2="18" />
                                </svg>
                              </button>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => addSlab(idx)}
                          className="mt-1.5 rounded border border-dashed border-gray-300 px-2 py-1 text-xs text-gray-600 hover:border-gray-400"
                        >
                          Add slab
                        </button>
                      </td>
                    </tr>
                  )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <button
          type="button"
          onClick={addCharge}
          className="flex items-center gap-1.5 rounded border border-dashed border-gray-300 px-3 py-1.5 text-sm text-gray-600 hover:border-gray-400 hover:text-gray-800"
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
          Add charge
        </button>
      </div>

      {/* GST / Tax */}
      <fieldset className="rounded-lg border border-gray-200 p-4">
        <legend className="px-1 text-sm font-semibold text-gray-700">Tax (GST)</legend>
        <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="charges-gst-rate">GST rate (%)</label>
        <div className="flex items-center gap-2">
          <input
            id="charges-gst-rate"
            type="number"
            min="0"
            max="28"
            step="0.5"
            value={gstRatePercent}
            placeholder="0"
            onChange={(e) => setGstRatePercent(e.target.value)}
            className="w-28 rounded border border-gray-200 px-3 py-1.5 text-sm"
          />
          <span className="text-sm text-gray-500">%</span>
        </div>
        <p className="mt-1.5 text-xs text-gray-500">
          Split into CGST + SGST on the bill. Leave blank or 0 to turn GST off — bills then print
          directly with no tax lines.
        </p>
      </fieldset>

      {/* Bill layout (logo, sections, footer) deliberately lives ONLY in
          Billing & charges -> Receipt designer. Two screens editing
          settings.billLayout drifted apart and silently disabled the UPI QR. */}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50"
      >
        {saving ? 'Saving...' : 'Save'}
      </button>
    </div>
  );
}
