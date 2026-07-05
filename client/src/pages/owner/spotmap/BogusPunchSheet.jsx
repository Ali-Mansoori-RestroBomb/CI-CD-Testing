// client/src/pages/owner/spotmap/BogusPunchSheet.jsx
//
// "Bogus punch" — punches an internal (non-sale) order: staff meal, complimentary,
// tasting, owner/personal, or a remake/wastage re-punch. The order still goes to the
// kitchen and deducts stock (server forces total to 0 + ignores payment), but it is
// excluded from sales reporting.
//
// UI/UX rules applied (ui-ux-pro-max), matching sibling spot-map sheets
// (RunningOrderSheet's cancel dialog, SettleSheet):
//   - Modal scrim 50% black baked into the outer flex container (no separate overlay div).
//   - Sheet slides up with rounded-t-2xl on mobile, centered rounded-2xl on sm+.
//   - No emoji — inline SVG / plain text only.
import { useState, useEffect } from 'react';
import Button from '../../../components/ui/Button.jsx';
import { XIcon } from './spotIcons.jsx';
import { listStaffNames } from '../../../api/staff.js';

const REASONS = [
  { k: 'staff_meal', label: 'Staff meal' },
  { k: 'complimentary', label: 'Complimentary' },
  { k: 'tasting', label: 'Tasting / Testing' },
  { k: 'owner', label: 'Owner / Personal' },
  { k: 'remake', label: 'Remake / Wastage' },
];

export default function BogusPunchSheet({ rid, onCancel, onConfirm }) {
  const [reason, setReason] = useState('');
  const [staff, setStaff] = useState([]);
  const [staffId, setStaffId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!rid) return;
    listStaffNames(rid)
      .then(({ data }) => setStaff(Array.isArray(data) ? data : []))
      .catch(() => setStaff([]));
  }, [rid]);

  function confirm() {
    if (!reason) {
      setError('Pick a reason');
      return;
    }
    if (!staffId) {
      setError('Pick a staff member');
      return;
    }
    const s = staff.find((x) => String(x._id) === staffId);
    onConfirm({ isInternal: true, reason, staffId, staffName: s?.name || '' });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center bg-black/50">
      <div
        className="bg-white w-full sm:max-w-sm rounded-t-2xl sm:rounded-2xl p-5 shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bogus-punch-title"
      >
        <div className="flex items-start justify-between mb-1">
          <div id="bogus-punch-title" className="text-base font-black text-gray-900">
            Bogus punch (not a sale)
          </div>
          <button
            onClick={onCancel}
            aria-label="Close"
            className="ml-3 p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors"
            style={{ minWidth: 36, minHeight: 36 }}
          >
            <XIcon className="w-4 h-4" />
          </button>
        </div>
        <p className="mb-3 text-xs text-gray-500">
          Goes to the kitchen &amp; deducts stock, but is kept out of sales.
        </p>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

        <div className="flex flex-wrap gap-2">
          {REASONS.map((r) => (
            <button
              key={r.k}
              type="button"
              onClick={() => setReason(r.k)}
              className={`rounded-full px-3 py-1.5 text-sm transition-colors ${
                reason === r.k ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <label className="mt-3 block text-sm font-medium text-gray-700">
          Staff member
          <select
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm"
          >
            <option value="">Select…</option>
            {staff.map((s) => (
              <option key={s._id} value={String(s._id)}>
                {s.name}
                {s.role ? ` · ${s.role}` : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button onClick={confirm}>Punch (free)</Button>
        </div>
      </div>
    </div>
  );
}
