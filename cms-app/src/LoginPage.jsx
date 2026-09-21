import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import * as authApi from './api/auth.js';
import { useSession } from './session.jsx';

export default function LoginPage() {
  const { status, refresh } = useSession();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Where to go once the session flips to signed-in. Set before refresh() so
  // the redirect below already knows it when the status changes.
  const [dest, setDest] = useState('/pages');

  if (status === 'signed-in') return <Navigate to={dest} replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { mustChangePassword } = await authApi.login(username.trim(), password);
      setDest(mustChangePassword ? '/change-password' : '/pages');
      await refresh();
    } catch (err) {
      setError(err.response?.data?.error || 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg border bg-white p-6 shadow-sm">
        <div>
          <h1 className="text-lg font-semibold text-gray-900">Sign in to the website CMS</h1>
          <p className="mt-1 text-sm text-gray-500">RestroBomb blog posts and site pages.</p>
        </div>
        {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
        <label className="block text-sm">
          <span className="text-gray-700">Username or email</span>
          <input
            className="mt-1 w-full rounded border px-3 py-2"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </label>
        <label className="block text-sm">
          <span className="text-gray-700">Password</span>
          <input
            type="password"
            className="mt-1 w-full rounded border px-3 py-2"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>
        <button type="submit" disabled={busy} className="w-full rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-60">
          Sign in
        </button>
      </form>
    </div>
  );
}
