import { useState } from 'react';
import axios from '../../api/axiosInstance.js';

export default function DynoIntegrationPanel({ restaurant, onUpdated }) {
  const [tokenUrl, setTokenUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const enabled = !!restaurant?.plan?.featureOverrides?.aggregatorSync;
  const lastUsedAt = restaurant?.integrations?.dyno?.tokenLastUsedAt;
  const everIssued = !!restaurant?.integrations?.dyno?.tokenIssuedAt;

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

  async function rotateToken() {
    if (!confirm('Rotating invalidates the existing URL. The Dyno app will stop working until you paste the new URL. Proceed?')) return;
    setBusy(true);
    setErr('');
    try {
      const res = await axios.post(`/superadmin/restaurants/${restaurant._id}/aggregator/dyno/token/rotate`);
      setTokenUrl(res.data.tokenUrl);
    } catch (e) {
      setErr('Failed: ' + (e.response?.data?.error || e.message));
    } finally {
      setBusy(false);
    }
  }

  function copyUrl() {
    if (!tokenUrl) return;
    navigator.clipboard?.writeText(tokenUrl);
  }

  return (
    <div className="rounded-lg border p-4 space-y-3 bg-white">
      <h3 className="font-bold">Dyno Aggregator</h3>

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

      <div className="border rounded p-4 mt-4 bg-gray-50">
        <h4 className="font-semibold text-gray-900 mb-2">Dyno Webhook URL</h4>
        {lastUsedAt ? (
          <p className="text-xs text-gray-600 mb-2">Last seen: {new Date(lastUsedAt).toLocaleString('en-IN')}</p>
        ) : everIssued ? (
          <p className="text-xs text-amber-600 mb-2">Token issued but Dyno's app has not connected yet.</p>
        ) : (
          <p className="text-xs text-gray-500 mb-2">No token issued yet — click "Generate token" to create one.</p>
        )}
        {tokenUrl && (
          <input
            readOnly
            value={tokenUrl}
            className="w-full px-2 py-1 text-xs font-mono bg-white border rounded mb-2"
            onFocus={(e) => e.target.select()}
          />
        )}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={rotateToken}
            disabled={busy}
            className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600 disabled:opacity-50"
          >
            {busy ? 'Rotating…' : everIssued ? 'Rotate token' : 'Generate token'}
          </button>
          {tokenUrl && (
            <button
              type="button"
              onClick={copyUrl}
              className="px-3 py-1.5 text-sm bg-gray-200 rounded hover:bg-gray-300"
            >
              Copy URL
            </button>
          )}
        </div>
        <p className="text-xs text-gray-500 mt-2">
          Paste this URL into the Dyno Windows/Android app's webhook setting.
        </p>
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
