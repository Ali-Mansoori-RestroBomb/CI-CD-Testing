import { useState } from 'react';
import { transferStaff } from '../../api/staff.js';

/**
 * Move a team member to another branch of the same chain.
 *
 * A move, not a copy — one person keeps one account, so their email still
 * identifies them at sign-in. Everything the transfer costs them is spelled out
 * before they click: it signs them out, and it drops any role preset, because
 * presets belong to the branch that built them.
 */
export default function StaffTransferForm({ restaurantId, member, branches, onDone, onCancel }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');

  const go = async (branch) => {
    setBusy(branch._id);
    setError('');
    try {
      await transferStaff(restaurantId, member._id, branch._id);
      onDone?.(branch);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not transfer');
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <h4 className="text-sm font-semibold text-gray-900">
        Move {member.name || member.email} to another branch
      </h4>
      <p className="mt-1 text-xs text-gray-500">
        They lose access to this branch immediately and are signed out of all devices.
        Work they have already done stays with this branch.
        {member.customRoleId && ' Their custom role does not travel — they keep its base role, and the receiving branch can set a new one.'}
      </p>

      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}

      <ul className="mt-3 space-y-2">
        {branches.map((b) => (
          <li key={b._id}>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => go(b)}
              className="flex w-full items-center justify-between gap-3 rounded-lg border border-gray-300 bg-white px-4 py-3 text-left transition hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50"
            >
              <span className="text-sm font-medium text-gray-900">{b.name}</span>
              {busy === b._id ? (
                <span className="text-xs text-gray-500">Moving…</span>
              ) : (
                <svg
                  className="h-4 w-4 shrink-0 text-gray-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M5 12h14M13 6l6 6-6 6" />
                </svg>
              )}
            </button>
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onCancel}
        disabled={!!busy}
        className="mt-3 min-h-[40px] rounded-lg px-4 text-sm text-gray-500 disabled:opacity-40"
      >
        Cancel
      </button>
    </div>
  );
}
