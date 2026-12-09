import { useState } from 'react';
import { login, serverError } from '../../api/staffApp.js';

/** Staff sign-in. Always sends `client: 'staff_app'` (via api/staffApp.js), which is what earns the 30-day session. */
export default function StaffAppLogin({ onSignedIn }) {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login({ identifier: identifier.trim(), password });
      onSignedIn();
    } catch (err) {
      // The 403 for owners/chain members carries its own sentence — show it as sent.
      setError(serverError(err, 'Could not sign in — check your details and try again'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-50 px-6 py-10">
      <form onSubmit={submit} className="mx-auto w-full max-w-sm space-y-4">
        <h1 className="text-2xl font-semibold text-slate-900">RestroBomb Team</h1>
        <label className="block text-sm font-medium text-slate-700" htmlFor="sa-id">Email or phone</label>
        <input
          id="sa-id" value={identifier} onChange={(e) => setIdentifier(e.target.value)}
          autoComplete="username" inputMode="email"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base"
        />
        <label className="block text-sm font-medium text-slate-700" htmlFor="sa-pw">Password</label>
        <input
          id="sa-pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-base"
        />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <button
          type="submit" disabled={busy || !identifier || !password}
          className="w-full rounded-lg bg-slate-900 px-4 py-3 text-base font-medium text-white disabled:opacity-50"
        >
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
