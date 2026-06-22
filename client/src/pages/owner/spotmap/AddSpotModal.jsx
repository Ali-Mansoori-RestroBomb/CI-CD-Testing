// client/src/pages/owner/spotmap/AddSpotModal.jsx
// E7: modal for adding a new spot/table.
//
// ui-ux-pro-max guidance:
//   - Single primary CTA (Add, blue-600); Cancel is subordinate
//   - Touch targets min 44px; explicit text colours
//   - Inline SVG only — no emoji
//   - Modal with 50% black scrim; slides from bottom on mobile

import { useState } from 'react';
import axios from '../../../api/axiosInstance.js';

function XIcon({ className = 'w-4 h-4' }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

/**
 * Props:
 *   restaurantId  string
 *   onClose       () => void
 *   onCreated     () => void  — called after successful create
 */
export default function AddSpotModal({ restaurantId, onClose, onCreated }) {
  const [tableNumber, setTableNumber] = useState('');
  const [label, setLabel] = useState('');
  const [capacity, setCapacity] = useState('');
  const [isAc, setIsAc] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleAdd() {
    const num = tableNumber.trim();
    if (!num) { setError('Table number is required.'); return; }
    if (isNaN(Number(num)) || Number(num) < 1) { setError('Enter a valid table number.'); return; }
    setError('');
    setBusy(true);
    try {
      await axios.post(`/restaurants/${restaurantId}/tables`, {
        tableNumber: num,
        isAc,
        ...(label.trim() ? { label: label.trim() } : {}),
        ...(capacity.trim() ? { capacity: Number(capacity.trim()) } : {}),
      });
      onCreated();
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not add spot.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/50"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-spot-title"
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <div id="add-spot-title" className="text-base font-black text-gray-900">Add spot</div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors cursor-pointer"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>

        {/* Table number (required) */}
        <div className="mb-3">
          <label htmlFor="add-spot-number" className="block text-xs font-bold text-gray-700 mb-1">
            Table number <span className="text-red-500" aria-hidden="true">*</span>
          </label>
          <input
            id="add-spot-number"
            type="number"
            min="1"
            value={tableNumber}
            onChange={(e) => setTableNumber(e.target.value)}
            placeholder="e.g. 12"
            className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-400"
            style={{ minHeight: 44 }}
            autoFocus
          />
          {error && (
            <p className="mt-1 text-xs text-red-600" role="alert">{error}</p>
          )}
        </div>

        {/* Label (optional) */}
        <div className="mb-3">
          <label htmlFor="add-spot-label" className="block text-xs font-bold text-gray-700 mb-1">
            Label <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            id="add-spot-label"
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Window seat"
            className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-400"
            style={{ minHeight: 44 }}
          />
        </div>

        {/* Capacity (optional) */}
        <div className="mb-3">
          <label htmlFor="add-spot-capacity" className="block text-xs font-bold text-gray-700 mb-1">
            Capacity <span className="text-gray-400 font-normal">(optional)</span>
          </label>
          <input
            id="add-spot-capacity"
            type="number"
            min="1"
            value={capacity}
            onChange={(e) => setCapacity(e.target.value)}
            placeholder="e.g. 4"
            className="w-full border border-gray-300 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-400"
            style={{ minHeight: 44 }}
          />
        </div>

        {/* AC / Non-AC */}
        <div className="mb-5">
          <span className="block text-xs font-bold text-gray-700 mb-1">Seating</span>
          <div className="flex bg-gray-100 rounded-xl p-[3px]">
            <button
              type="button"
              onClick={() => setIsAc(false)}
              aria-pressed={!isAc}
              className={`flex-1 rounded-[9px] py-2 text-sm font-black transition-colors ${!isAc ? 'bg-white shadow-sm text-gray-900' : 'text-gray-500'}`}
            >
              Non-AC
            </button>
            <button
              type="button"
              onClick={() => setIsAc(true)}
              aria-pressed={isAc}
              className={`flex-1 rounded-[9px] py-2 text-sm font-black transition-colors ${isAc ? 'bg-white shadow-sm text-sky-700' : 'text-gray-500'}`}
            >
              AC
            </button>
          </div>
        </div>

        {/* Actions */}
        <div className="flex gap-2.5">
          <button
            onClick={onClose}
            disabled={busy}
            className="flex-1 border-2 border-gray-200 rounded-xl py-3 text-sm font-extrabold text-gray-700 bg-white hover:bg-gray-50 transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
          >
            Cancel
          </button>
          <button
            onClick={handleAdd}
            disabled={busy}
            aria-label="Add"
            className="flex-[2] bg-blue-600 text-white rounded-xl py-3 text-sm font-extrabold hover:bg-blue-700 transition-colors cursor-pointer disabled:opacity-50 min-h-[44px]"
          >
            {busy ? 'Adding...' : 'Add'}
          </button>
        </div>
      </div>
    </div>
  );
}
