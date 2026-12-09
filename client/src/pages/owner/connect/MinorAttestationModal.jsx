import { useState } from 'react';

export default function MinorAttestationModal({ onAccept, onCancel }) {
  const [checked, setChecked] = useState(false);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg shadow-xl">
        <header className="px-6 py-4 border-b border-slate-200">
          <h2 className="text-lg font-semibold">One more confirmation</h2>
        </header>

        <div className="px-6 py-5 text-sm text-slate-700">
          <label className="flex gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="mt-1 h-4 w-4 rounded border-slate-300"
            />
            <span>
              I confirm that the data I will share with Restrobomb does not include personal data of any customer
              who, to my knowledge, is under 18 years of age. If I become aware of such data later, I will inform
              Restrobomb and remove it.
            </span>
          </label>
        </div>

        <footer className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onAccept}
            disabled={!checked}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Accept
          </button>
        </footer>
      </div>
    </div>
  );
}
