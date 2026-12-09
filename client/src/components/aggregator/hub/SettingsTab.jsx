import { useState } from 'react';
import * as api from '../../../api/aggregator.js';

export default function SettingsTab({ restaurant, onSaved }) {
  const current = restaurant?.settings?.aggregator || {};
  const [autoAccept, setAutoAccept] = useState(!!current.autoAccept);
  const [ringSeconds, setRingSeconds] = useState(current.ringSeconds ?? 80);
  const [reescalateSeconds, setReescalateSeconds] = useState(current.reescalateSeconds ?? 30);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);

  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      await api.updateAggregatorSettings({
        autoAccept: !!autoAccept,
        ringSeconds: Number(ringSeconds) || 80,
        reescalateSeconds: Number(reescalateSeconds) || 30,
      });
      setMsg({ ok: true, text: 'Saved.' });
      onSaved?.();
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Save failed' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg border bg-white p-4 space-y-4 max-w-xl">
      <div>
        <label className="flex items-center justify-between gap-3">
          <div>
            <div className="font-medium">Auto-accept aggregator orders</div>
            <p className="text-sm text-gray-500">When on, incoming Swiggy/Zomato orders are accepted automatically — no ring, no confirmation.</p>
          </div>
          <input
            type="checkbox"
            checked={autoAccept}
            onChange={(e) => setAutoAccept(e.target.checked)}
            className="h-5 w-5"
          />
        </label>
      </div>

      <div>
        <label className="block">
          <div className="flex items-center justify-between">
            <span className="font-medium">Ring duration (seconds)</span>
            <span className="text-sm text-gray-500">Between 30 and 120</span>
          </div>
          <input
            type="number"
            min={30}
            max={120}
            value={ringSeconds}
            onChange={(e) => setRingSeconds(e.target.value)}
            disabled={autoAccept}
            className="mt-1 w-full border rounded px-3 py-2 disabled:opacity-60"
          />
        </label>
      </div>

      <div>
        <label className="block">
          <div className="flex items-center justify-between">
            <span className="font-medium">Re-escalate delay (seconds)</span>
            <span className="text-sm text-gray-500">Before re-ringing ignored orders</span>
          </div>
          <input
            type="number"
            min={10}
            max={180}
            value={reescalateSeconds}
            onChange={(e) => setReescalateSeconds(e.target.value)}
            disabled={autoAccept}
            className="mt-1 w-full border rounded px-3 py-2 disabled:opacity-60"
          />
        </label>
      </div>

      <div className="flex items-center gap-3 pt-2">
        <button
          onClick={save}
          disabled={saving}
          className="px-4 py-2 bg-primary-600 text-white rounded disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        {msg && (
          <span className={`text-sm ${msg.ok ? 'text-green-600' : 'text-red-600'}`}>{msg.text}</span>
        )}
      </div>
    </div>
  );
}
