import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';

/**
 * Only same-origin paths: must start with "/" but not "//" (protocol-relative)
 * or "/" + backslash (browsers read that backslash as a slash). Anything else → /dashboard.
 */
export function safeNext(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/dashboard';
  return raw;
}

/** First sign-in after an admin created the store. Skippable; login asks again until done. */
export default function SetPasswordPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    setError('');
    if (pw.length < 8) return setError('Use at least 8 characters.');
    if (pw !== confirm) return setError("Passwords don't match.");
    setSaving(true);
    try {
      const body = { newPassword: pw };
      if (email.trim()) body.email = email.trim();
      await axios.post('/auth/owner/set-password', body);
      navigate(next, { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const field = 'mt-1 w-full rounded border border-gray-300 px-3 py-2';
  return (
    <form onSubmit={save} className="mx-auto max-w-sm p-6">
      <h1 className="text-xl font-semibold text-gray-900">Choose your password</h1>
      <p className="mt-1 text-sm text-gray-600">Someone from RestroBomb set a temporary one for you.</p>
      <label className="mt-4 block text-sm">New password<input className={field} type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
      <label className="mt-3 block text-sm">Confirm password<input className={field} type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" /></label>
      <label className="mt-3 block text-sm">Email (optional — for invoices and password reset)<input className={field} type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      <div className="mt-5 flex gap-3">
        <button type="submit" disabled={saving} className="flex-1 rounded bg-indigo-600 py-2.5 font-medium text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={() => navigate(next, { replace: true })} className="rounded border px-4 py-2.5">Later</button>
      </div>
    </form>
  );
}
