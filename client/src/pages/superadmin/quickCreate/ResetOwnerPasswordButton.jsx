import { useState } from 'react';
import { resetOwnerPassword, getQuickStatus } from '../../../api/quickOnboarding.js';
import CredentialsCard from './CredentialsCard.jsx';

// Phone-only owners have no email reset, so the admin who set the store up (or
// a `restaurants` holder) issues a new one-time password. Server enforces who.
export default function ResetOwnerPasswordButton({ restaurantId }) {
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reset = async () => {
    if (!window.confirm("Reset the owner's password? Their current password stops working and they are signed out everywhere.")) return;
    setBusy(true);
    setError('');
    try {
      setResult(await resetOwnerPassword(restaurantId));
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not reset the password.');
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const id = result.credentials?.loginId || '';
    const ownerPhone = /^\d{10}$/.test(id) ? id : undefined;
    return (
      <CredentialsCard
        result={result}
        pollStatus={getQuickStatus}
        ownerPhone={ownerPhone}
        heading={`New password for ${result.restaurant.name}`}
      />
    );
  }

  return (
    <div>
      <button type="button" onClick={reset} disabled={busy} className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 disabled:opacity-60">
        {busy ? 'Resetting…' : 'Reset owner password'}
      </button>
      {error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}
