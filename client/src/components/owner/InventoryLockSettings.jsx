import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

/**
 * Password gate on inventory edits (#5, Radhe Dessert).
 *
 * OFF by default and switchable per outlet, so stores that do not want the
 * friction are unaffected.
 *
 * Two modes, which is how the request's open question ("existing manager password
 * or a separate inventory password?") is answered — it depends on the outlet:
 *   account — staff re-enter their own login password. Nothing new to distribute
 *             or rotate, and the audit trail already names them.
 *   pin     — one shared PIN, for outlets where whoever counts stock has no login.
 */
export default function InventoryLockSettings({ restaurant, onSaved, notify }) {
  const saved = restaurant?.settings?.inventoryLock || {};
  const [enabled, setEnabled] = useState(saved.enabled === true);
  const [mode, setMode] = useState(saved.mode === 'pin' ? 'pin' : 'account');
  const [ttl, setTtl] = useState(saved.ttlMinutes ?? 15);
  const [pin, setPin] = useState('');
  const hasPin = !!saved.pinHash;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const inventoryLock = { enabled, mode, ttlMinutes: Number(ttl) || 15 };
      // Only send a PIN when one was typed — an empty box must not wipe the saved one.
      if (pin) inventoryLock.pin = pin;
      await axios.patch('/restaurants/me', { settings: { inventoryLock } });
      setPin('');
      onSaved?.();
      notify?.('success', 'Inventory lock saved');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save');
    } finally {
      setBusy(false);
    }
  };

  const clearPin = async () => {
    setBusy(true);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: { inventoryLock: { mode: 'account', pin: '' } } });
      setMode('account');
      onSaved?.();
      notify?.('success', 'PIN removed');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not remove the PIN');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          aria-label="Require a password for inventory changes"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="mt-0.5 h-4 w-4"
        />
        <span>
          <span className="block text-sm font-medium text-gray-800">
            Require a password for inventory changes
          </span>
          <span className="block text-xs text-gray-500">
            Adding or editing stock, stock-takes, waste, purchases and production will
            ask for a password first. Viewing inventory is unaffected.
          </span>
        </span>
      </label>

      {enabled && (
        <div className="space-y-3 rounded-lg border border-gray-200 p-3">
          <div className="space-y-2">
            {[
              { v: 'account', t: 'Their own login password', d: 'Staff re-enter the password they signed in with. Nothing extra to share.' },
              { v: 'pin', t: 'A shared inventory PIN', d: 'One 4-8 digit PIN for whoever counts stock. Use when they have no login of their own.' },
            ].map((o) => (
              <label key={o.v} className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="inv-lock-mode"
                  aria-label={o.t}
                  checked={mode === o.v}
                  onChange={() => setMode(o.v)}
                  className="mt-0.5 h-4 w-4"
                />
                <span>
                  <span className="block text-sm text-gray-800">{o.t}</span>
                  <span className="block text-xs text-gray-500">{o.d}</span>
                </span>
              </label>
            ))}
          </div>

          {mode === 'pin' && (
            <div>
              <label htmlFor="inv-pin" className="mb-1 block text-xs font-medium text-gray-700">
                {hasPin ? 'Change PIN (leave blank to keep the current one)' : 'Set a PIN (4-8 digits)'}
              </label>
              <div className="flex gap-2">
                <input
                  id="inv-pin"
                  type="password"
                  inputMode="numeric"
                  autoComplete="new-password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder={hasPin ? '••••' : '4-8 digits'}
                  className="w-40 rounded border border-gray-200 px-3 py-1.5 text-sm"
                />
                {hasPin && (
                  <button type="button" onClick={clearPin} disabled={busy}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-600 disabled:opacity-40">
                    Remove PIN
                  </button>
                )}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="inv-ttl" className="mb-1 block text-xs font-medium text-gray-700">
              Stay unlocked for
            </label>
            <div className="flex items-center gap-2">
              <input
                id="inv-ttl"
                type="number"
                min="1"
                max="240"
                value={ttl}
                onChange={(e) => setTtl(e.target.value)}
                className="w-24 rounded border border-gray-200 px-3 py-1.5 text-sm"
              />
              <span className="text-sm text-gray-500">minutes</span>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              So a stock-take does not ask on every line. Shorter is safer.
            </p>
          </div>
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <button
        type="button"
        onClick={save}
        disabled={busy}
        className="rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </div>
  );
}
