import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function DynoIntegrationPanel({ restaurant, onUpdated }) {
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const enabled = !!restaurant?.plan?.featureOverrides?.aggregatorSync;
  const hasToken = !!restaurant?.integrations?.dyno?.accessTokenEncrypted;

  const saveToken = async () => {
    if (!token || token.length < 8) {
      setErr('Token must be at least 8 characters');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/token`, { accessToken: token });
      setToken('');
      onUpdated?.();
    } catch (e) {
      setErr(e.response?.data?.error || 'Failed to save token');
    } finally {
      setSaving(false);
    }
  };

  const toggleFeature = async () => {
    setBusy(true);
    setErr('');
    try {
      await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/feature`, { enabled: !enabled });
      onUpdated?.();
    } catch (e) {
      setErr(e.response?.data?.error || 'Failed to toggle feature');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-lg border p-4 space-y-3 bg-white">
      <h3 className="font-bold">Dyno Aggregator</h3>

      <div className="space-y-1">
        <label className="text-sm text-gray-600">
          Access token {hasToken && <span className="text-green-600 ml-1">(set)</span>}
        </label>
        <div className="flex gap-2">
          <input
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={hasToken ? '●●●●●●●●' : 'Paste Dyno access token'}
            className="flex-1 border rounded px-2 py-1 text-sm"
          />
          <button
            onClick={saveToken}
            disabled={saving || !token}
            className="px-3 py-1 bg-primary-600 text-white rounded text-sm disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <label className="text-sm">Enable feature:</label>
        <button
          onClick={toggleFeature}
          disabled={busy}
          className={`px-3 py-1 rounded text-sm disabled:opacity-60 ${enabled ? 'bg-green-600 text-white' : 'bg-gray-200 text-gray-700'}`}
        >
          {enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
