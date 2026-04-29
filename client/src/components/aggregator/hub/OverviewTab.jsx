import { useState } from 'react';
import * as api from '../../../api/aggregator.js';

function Timestamp({ label, value }) {
  if (!value) return <p className="text-xs text-gray-400">{label}: —</p>;
  return <p className="text-xs text-gray-500">{label}: {new Date(value).toLocaleString()}</p>;
}

function VendorCard({ vendor, data, restaurantId, onRefresh }) {
  const [resId, setResId] = useState(data?.resId || '');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [pauseMinutes, setPauseMinutes] = useState(60);

  const save = async () => {
    setSaving(true); setErr('');
    try {
      const body = vendor === 'swiggy'
        ? { swiggyResId: resId.trim() || null }
        : { zomatoResId: resId.trim() || null };
      await api.connect(restaurantId, body);
      setEditing(false);
      onRefresh();
    } catch (e) {
      setErr(e.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const runTest = async () => {
    setTestResult({ loading: true });
    try {
      const { data: r } = await api.testVendor(restaurantId, vendor);
      setTestResult({ ok: true, itemCount: r.itemCount });
    } catch (e) {
      setTestResult({ ok: false, error: e.response?.data?.error || 'Request failed' });
    }
  };

  const pause = async () => {
    try {
      await api.pauseVendor(restaurantId, vendor, Number(pauseMinutes) || 60);
      onRefresh();
    } catch (e) {
      setErr(e.response?.data?.error || 'Pause failed');
    }
  };

  const resume = async () => {
    try {
      await api.resumeVendor(restaurantId, vendor);
      onRefresh();
    } catch (e) {
      setErr(e.response?.data?.error || 'Resume failed');
    }
  };

  const isPaused = data?.pausedUntil && new Date(data.pausedUntil) > new Date();

  return (
    <div className="rounded-lg border bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold capitalize text-lg">{vendor}</h3>
        <span className={`text-xs px-2 py-0.5 rounded-full ${data?.configured ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
          {data?.configured ? 'Connected' : 'Not configured'}
        </span>
      </div>

      {editing ? (
        <div className="flex gap-2">
          <input
            value={resId}
            onChange={(e) => setResId(e.target.value)}
            placeholder={`${vendor} resId`}
            className="flex-1 border rounded px-3 py-2 text-sm"
          />
          <button onClick={save} disabled={saving} className="px-3 py-2 bg-primary-600 text-white rounded text-sm disabled:opacity-60">
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button onClick={() => { setEditing(false); setResId(data?.resId || ''); }} className="px-3 py-2 border rounded text-sm">
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex items-center justify-between text-sm">
          <span className="font-mono text-gray-700">{data?.resId || '—'}</span>
          <button onClick={() => setEditing(true)} className="text-primary-600 text-sm underline">Edit</button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          onClick={runTest}
          disabled={!data?.configured || testResult?.loading}
          className="px-3 py-1.5 border rounded text-sm disabled:opacity-60"
        >
          {testResult?.loading ? 'Testing…' : 'Test connection'}
        </button>
        {isPaused ? (
          <button onClick={resume} className="px-3 py-1.5 bg-yellow-600 text-white rounded text-sm">Resume</button>
        ) : (
          <>
            <select
              value={pauseMinutes}
              onChange={(e) => setPauseMinutes(e.target.value)}
              className="border rounded text-sm px-2"
            >
              <option value="15">15 min</option>
              <option value="30">30 min</option>
              <option value="60">1 hr</option>
              <option value="120">2 hr</option>
            </select>
            <button onClick={pause} disabled={!data?.configured} className="px-3 py-1.5 border rounded text-sm disabled:opacity-60">Pause</button>
          </>
        )}
      </div>

      {testResult?.ok && <p className="text-green-600 text-sm">✓ {testResult.itemCount ?? 0} items reachable</p>}
      {testResult?.ok === false && <p className="text-red-600 text-sm">✗ {testResult.error}</p>}
      {isPaused && (
        <p className="text-xs text-yellow-700">Paused until {new Date(data.pausedUntil).toLocaleString()}</p>
      )}
      <div>
        <Timestamp label="Last webhook" value={data?.lastWebhookAt} />
        <Timestamp label="Last polled" value={data?.lastPolledAt} />
      </div>

      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}

export default function OverviewTab({ restaurantId, status, onRefresh }) {
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState(null);

  const runSync = async () => {
    setSyncing(true); setSyncResult(null);
    try {
      const { data } = await api.syncHistory(restaurantId, 24);
      setSyncResult({ ok: true, ...data });
    } catch (e) {
      setSyncResult({ ok: false, error: e.response?.data?.error || 'Sync failed' });
    } finally {
      setSyncing(false);
      onRefresh();
    }
  };

  if (!status) return <div className="p-6 text-gray-500">Loading status…</div>;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <VendorCard vendor="swiggy" data={status.swiggy} restaurantId={restaurantId} onRefresh={onRefresh} />
        <VendorCard vendor="zomato" data={status.zomato} restaurantId={restaurantId} onRefresh={onRefresh} />
      </div>

      <div className="rounded-lg border bg-white p-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-semibold">Reconcile last 24h</h3>
            <p className="text-sm text-gray-600">Pulls order history from Dyno and ingests any orders the webhooks + 60s poller missed.</p>
          </div>
          <button onClick={runSync} disabled={syncing} className="px-3 py-2 bg-primary-600 text-white rounded disabled:opacity-60">
            {syncing ? 'Syncing…' : 'Run now'}
          </button>
        </div>
        {syncResult?.ok && (
          <p className="mt-2 text-sm text-green-700">Inserted {syncResult.inserted} · Duplicates {syncResult.duplicates} · Errors {syncResult.errors}</p>
        )}
        {syncResult?.ok === false && <p className="mt-2 text-sm text-red-600">{syncResult.error}</p>}
      </div>

      <div className="rounded-lg border bg-gray-50 p-4 text-sm text-gray-700">
        <p className="font-medium mb-1">How this works</p>
        <ol className="list-decimal ml-5 space-y-1">
          <li>Dyno's Windows software runs on your shop PC, signed into Swiggy + Zomato partner dashboards.</li>
          <li>New aggregator orders push a webhook to RestroBomb — the staff screens ring.</li>
          <li>Accept/reject from the ring modal; stock decrements and status syncs back to the aggregator.</li>
        </ol>
      </div>
    </div>
  );
}
