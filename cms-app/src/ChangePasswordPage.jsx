import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import * as authApi from './api/auth.js';

export default function ChangePasswordPage() {
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    // Same floor as the server (changeAdminPassword); checked here so the
    // common mistakes never cost a round-trip.
    if (newPassword.length < 12) return setError('The new password must be at least 12 characters.');
    if (newPassword !== repeat) return setError('The two new passwords do not match.');
    setBusy(true);
    try {
      await authApi.changePassword(current, newPassword);
      navigate('/pages', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not change the password');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-4 rounded-lg border bg-white p-6">
      <h1 className="text-lg font-semibold text-gray-900">Change your password</h1>
      {error && <p role="alert" className="rounded bg-red-50 p-2 text-sm text-red-700">{error}</p>}
      <label className="block text-sm">
        <span className="text-gray-700">Current password</span>
        <input type="password" autoComplete="current-password" className="mt-1 w-full rounded border px-3 py-2"
          value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </label>
      <label className="block text-sm">
        <span className="text-gray-700">New password</span>
        <input type="password" autoComplete="new-password" className="mt-1 w-full rounded border px-3 py-2"
          value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
      </label>
      <label className="block text-sm">
        <span className="text-gray-700">Repeat new password</span>
        <input type="password" autoComplete="new-password" className="mt-1 w-full rounded border px-3 py-2"
          value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
      </label>
      <button type="submit" disabled={busy} className="w-full rounded bg-gray-900 px-4 py-2 text-white disabled:opacity-60">
        Change password
      </button>
    </form>
  );
}
