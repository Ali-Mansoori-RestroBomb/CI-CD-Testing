// client/src/pages/superadmin/finderInsights/MarketingTab.jsx
// Interactive tab: subscriber count + the "send a push" marketing command.
// Proxies to the brain's /finder/admin/push/* via the superadmin server routes.
import { useState, useEffect } from 'react';
import { getPushStats, sendPushBroadcast } from '../../../api/finderInsights.js';

const SEGMENTS = [
  { value: '', label: 'Everyone' },
  { value: 'group', label: 'Group' },
  { value: 'reengage', label: 'Re-engage' },
  { value: 'activity', label: 'Activity' },
  { value: 'place', label: 'Saved places' },
];

export default function MarketingTab() {
  const [stats, setStats] = useState(null);
  const [form, setForm] = useState({ title: '', body: '', url: '/', topic: '' });
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');

  async function loadStats() {
    try { setStats(await getPushStats()); } catch { setStats(null); }
  }
  useEffect(() => { loadStats(); }, []);

  async function send() {
    if (!form.title.trim()) { setErr('Title is required.'); return; }
    setSending(true); setErr(''); setResult(null);
    try {
      const data = await sendPushBroadcast({ ...form, topic: form.topic || undefined });
      setResult(data);
      loadStats();
    } catch (e) {
      setErr('Send failed — ' + (e?.response?.data?.error || e.message || 'unknown error'));
    } finally {
      setSending(false);
    }
  }

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="max-w-2xl space-y-5">
      {/* Subscriber count */}
      <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-white p-4">
        <div>
          <p className="text-2xl font-semibold tabular-nums text-gray-900">
            {stats ? (stats.subscribers ?? 0) : '—'}
          </p>
          <p className="text-sm text-gray-500">push subscribers</p>
        </div>
        <button onClick={loadStats} className="text-sm text-gray-500 hover:text-gray-900">Refresh</button>
      </div>

      {stats && !stats.configured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          VAPID keys aren’t set on the brain — sends will no-op until configured.
        </div>
      )}

      {/* Composer */}
      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-5">
        <Field label="Title">
          <input value={form.title} onChange={set('title')} maxLength={80}
            placeholder="Weekend picks are live 🍜"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-orange-500" />
        </Field>
        <Field label="Body">
          <textarea value={form.body} onChange={set('body')} maxLength={180} rows={2}
            placeholder="3 new spots near you this weekend — tap to explore."
            className="w-full resize-none rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-orange-500" />
        </Field>
        <Field label="Link (opens on tap)">
          <input value={form.url} onChange={set('url')} placeholder="/find"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm outline-none focus:border-orange-500" />
        </Field>
        <Field label="Segment">
          <div className="flex flex-wrap gap-2">
            {SEGMENTS.map((s) => (
              <button key={s.value} type="button" onClick={() => setForm((f) => ({ ...f, topic: s.value }))}
                className={`rounded-full border px-3 py-1 text-sm ${form.topic === s.value
                  ? 'border-orange-500 bg-orange-50 text-orange-700'
                  : 'border-gray-300 text-gray-600 hover:border-gray-400'}`}>
                {s.label}
              </button>
            ))}
          </div>
        </Field>

        <div className="flex items-center gap-3 pt-1">
          <button onClick={send} disabled={sending || !form.title.trim()}
            className="rounded-lg bg-orange-500 px-4 py-2 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-50">
            {sending ? 'Sending…' : `Send push${stats?.subscribers ? ` to ${stats.subscribers}` : ''}`}
          </button>
          {err && <span className="text-sm text-red-600">{err}</span>}
        </div>

        {result && (
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-700">
            {result.library === false
              ? '⚠ pywebpush isn’t installed on the brain — install it to send.'
              : result.configured === false
                ? '⚠ VAPID keys aren’t configured on the brain.'
                : `Sent ${result.sent} · failed ${result.failed} · pruned ${result.pruned} (of ${result.total}).`}
          </div>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-gray-500">{label}</label>
      {children}
    </div>
  );
}
