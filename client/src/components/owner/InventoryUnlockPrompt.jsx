import { useEffect, useRef, useState } from 'react';
import { setUnlockPrompt } from '../../services/inventoryUnlock.js';

/**
 * Password prompt for the inventory gate (#5).
 *
 * Mounted once in the owner shell and registered with the axios interceptor, so
 * any inventory mutation that comes back 423 raises this — no inventory screen
 * needs its own wiring, and none can be forgotten.
 *
 * A real dialog rather than window.prompt: window.prompt shows the typed
 * characters, cannot be styled, and is blocked outright in some embedded
 * browsers — an unacceptable way to collect a password.
 */
export default function InventoryUnlockPrompt() {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState('');
  const resolveRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    setUnlockPrompt(() => new Promise((resolve) => {
      resolveRef.current = resolve;
      setValue('');
      setOpen(true);
    }));
    return () => setUnlockPrompt(null);
  }, []);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const finish = (result) => {
    setOpen(false);
    setValue('');
    resolveRef.current?.(result);
    resolveRef.current = null;
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Inventory password"
      onKeyDown={(e) => { if (e.key === 'Escape') finish(null); }}
    >
      <form
        onSubmit={(e) => { e.preventDefault(); finish(value || null); }}
        className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"
      >
        <h2 className="text-base font-bold text-gray-900">Inventory is password protected</h2>
        <p className="mt-1 text-sm text-gray-500">
          Enter your password to make stock changes.
        </p>

        <input
          ref={inputRef}
          type="password"
          value={value}
          autoComplete="current-password"
          aria-label="Password"
          onChange={(e) => setValue(e.target.value)}
          className="mt-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-900/20"
        />

        <div className="mt-4 flex gap-2">
          <button
            type="submit"
            disabled={!value}
            className="flex-1 rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            Unlock
          </button>
          <button
            type="button"
            onClick={() => finish(null)}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
