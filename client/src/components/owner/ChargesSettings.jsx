import { useState } from 'react';
import LogoUpload from './LogoUpload.jsx';

const DEFAULT_BILL_LAYOUT = {
  showLogo: true,
  showGSTIN: true,
  showCustomerInfo: true,
  showCharges: true,
  showRoundOff: true,
  customFooter: '',
};

function newCharge() {
  return { name: '', type: 'flat', value: 0, autoApplyTo: 'none' };
}

export default function ChargesSettings({ settings = {}, onSave, logoPrint: initialLogoPrint = null }) {
  const [logoPrint, setLogoPrint] = useState(initialLogoPrint);
  const [charges, setCharges] = useState(() => settings.charges ?? []);
  const [billLayout, setBillLayout] = useState(() => ({
    ...DEFAULT_BILL_LAYOUT,
    ...(settings.billLayout ?? {}),
  }));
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

  const removeCharge = (idx) => {
    setCharges((prev) => prev.filter((_, i) => i !== idx));
  };

  const addCharge = () => {
    setCharges((prev) => [...prev, newCharge()]);
  };

  const toggleLayout = (field) => {
    setBillLayout((prev) => ({ ...prev, [field]: !prev[field] }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ charges, billLayout, gstRatePercent: gstRatePercent.trim() === '' ? 0 : Number(gstRatePercent) });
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
                  <tr key={idx} className="border-b border-gray-100">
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
                        onChange={(e) => updateCharge(idx, 'type', e.target.value)}
                        className="rounded border border-gray-200 px-2 py-1 text-sm"
                      >
                        <option value="flat">Flat</option>
                        <option value="percent">Percent</option>
                      </select>
                    </td>
                    <td className="py-2 pr-2">
                      <input
                        type="number"
                        min={0}
                        value={charge.value}
                        onChange={(e) => updateCharge(idx, 'value', Number(e.target.value))}
                        className="w-20 rounded border border-gray-200 px-2 py-1 text-sm"
                      />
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

      {/* Bill layout */}
      <fieldset className="rounded-lg border border-gray-200 p-4">
        <legend className="px-1 text-sm font-semibold text-gray-700">Bill layout</legend>

        {/* Logo lives here rather than in a separate section: "Show logo" is right
            below it, and that toggle was dead until this existed. */}
        <div className="mb-4 border-b border-gray-100 pb-4">
          <p className="mb-2 text-sm font-medium text-gray-700">Logo on the bill</p>
          <LogoUpload
            logoPrint={logoPrint}
            onSaved={(data) => setLogoPrint(data?.logoPrint ?? null)}
          />
        </div>

        <div className="space-y-3">
          {[
            { field: 'showLogo', label: 'Show logo' },
            { field: 'showGSTIN', label: 'Show GSTIN' },
            { field: 'showCustomerInfo', label: 'Show customer info' },
            { field: 'showCharges', label: 'Show charges' },
            { field: 'showRoundOff', label: 'Show round-off' },
          ].map(({ field, label }) => (
            <label key={field} className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                aria-label={label}
                checked={!!billLayout[field]}
                onChange={() => toggleLayout(field)}
                className="h-4 w-4"
              />
              <span className="text-sm text-gray-700">{label}</span>
            </label>
          ))}
          <div className="pt-1">
            <label className="mb-1 block text-sm font-medium text-gray-700" htmlFor="charges-custom-footer">
              Custom footer text
            </label>
            <input
              id="charges-custom-footer"
              type="text"
              value={billLayout.customFooter ?? ''}
              placeholder="e.g. Thank you for dining with us!"
              onChange={(e) =>
                setBillLayout((prev) => ({ ...prev, customFooter: e.target.value }))
              }
              className="w-full rounded border border-gray-200 px-3 py-1.5 text-sm"
            />
          </div>
        </div>
      </fieldset>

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
