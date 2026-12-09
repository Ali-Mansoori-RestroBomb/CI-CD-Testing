import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Thermal paper width. Only two sizes exist: 58mm ("2 inch") and 80mm ("3 inch").
 *
 * Deliberately NOT auto-detected. ESC/POS has status commands, but most Bluetooth
 * thermal printers either do not implement the width query or the transport is
 * effectively write-only — detection would silently guess wrong on some hardware,
 * which is worse than asking. The calibration print below removes the guesswork
 * instead: it prints a ruler the owner reads off the paper.
 */
const OPTIONS = [
  { mm: 58, label: '2 inch (58mm)', detail: '32 characters per line — the most common' },
  { mm: 80, label: '3 inch (80mm)', detail: '48 characters per line — wider till-roll printers' },
];

/** 48 chars: fits one line on 80mm, wraps to two on 58mm — that is the whole test. */
const RULER = '123456789012345678901234567890123456789012345678';

export default function PaperWidthSelector({ restaurant, onSaved, notify }) {
  const current = restaurant?.settings?.paperWidth === 80 ? 80 : 58;
  const [value, setValue] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async (mm) => {
    setValue(mm);
    setBusy(true);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: { paperWidth: mm } });
      onSaved?.();
    } catch (err) {
      setValue(current);
      setError(err.response?.data?.error || 'Could not save the paper width');
    } finally {
      setBusy(false);
    }
  };

  const calibrate = async () => {
    setBusy(true);
    setError('');
    try {
      await axios.post('/restaurants/me/settings/test-print?type=calibration');
      notify?.('success', 'Calibration slip sent to the printer');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not send the calibration print');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        {OPTIONS.map((o) => (
          <label
            key={o.mm}
            className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${
              value === o.mm ? 'border-gray-900 bg-gray-50' : 'border-gray-200'
            }`}
          >
            <input
              type="radio"
              name="paper-width"
              aria-label={o.label}
              checked={value === o.mm}
              disabled={busy}
              onChange={() => save(o.mm)}
              className="mt-0.5 h-4 w-4"
            />
            <span>
              <span className="block text-sm font-medium text-gray-800">{o.label}</span>
              <span className="block text-xs text-gray-500">{o.detail}</span>
            </span>
          </label>
        ))}
      </div>

      <div className="rounded-lg border border-dashed border-gray-300 p-3">
        <p className="text-sm font-medium text-gray-700">Not sure which you have?</p>
        <p className="mt-0.5 text-xs text-gray-500">
          Print the calibration slip. It prints a numbered ruler 48 characters long:
          if it fits on one line you have 3 inch paper, if it wraps onto a second
          line you have 2 inch.
        </p>
        <button
          type="button"
          onClick={calibrate}
          disabled={busy}
          className="mt-2 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 disabled:opacity-40"
        >
          Print calibration slip
        </button>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}

      <p className="text-xs text-gray-500">
        After changing this, re-upload your logo in Receipt designer so it is
        regenerated at the new width.
      </p>
    </div>
  );
}

export { RULER };
