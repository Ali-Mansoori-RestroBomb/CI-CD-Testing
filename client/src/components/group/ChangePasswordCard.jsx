import { useState } from 'react';

import { changeOwnPassword } from '../../api/group.js';

/** Any chain identity changing their own password. No id — the token decides who. */
export default function ChangePasswordCard() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(''); setErr('');
    try {
      await changeOwnPassword(current, next);
      setMsg('Password changed. Your other devices have been signed out.');
      setCurrent(''); setNext('');
    } catch (e2) {
      setErr(e2?.response?.data?.error || 'Could not change your password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="mb-2 text-sm font-medium text-gray-800">Change your password</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <input
          type="password" value={current} onChange={(e) => setCurrent(e.target.value)}
          placeholder="Current password" autoComplete="current-password"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
        <input
          type="password" value={next} onChange={(e) => setNext(e.target.value)}
          placeholder="New password (min 8)" autoComplete="new-password"
          className="rounded-md border border-gray-300 px-3 py-2 text-sm"
        />
      </div>
      {err && <p className="mt-2 text-sm text-red-700">{err}</p>}
      {msg && <p className="mt-2 text-sm text-green-700">{msg}</p>}
      <button
        type="submit" disabled={busy || !current || !next}
        className="mt-3 rounded-md bg-gray-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
      >
        {busy ? 'Saving…' : 'Change password'}
      </button>
    </form>
  );
}
