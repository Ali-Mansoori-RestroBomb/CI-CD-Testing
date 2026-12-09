/**
 * Superadmin — configure the PLATFORM WhatsApp number (used to send the daily
 * Pulse to owners) and see fleet-wide send stats (Pulses + e-bills).
 */
import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  linkPlatform, getPlatformQr, getPlatformStatus, unlinkPlatform, getWhatsappStats,
} from '../../api/superadminWhatsapp.js';

const STATUS_LABEL = {
  loading: 'Checking…', connecting: 'Connecting…', qr: 'Scan the QR code', connected: 'Connected',
  cooling: 'Paused (cooling down)', logged_out: 'Not connected', banned: 'Blocked by WhatsApp',
};
const STATUS_TONE = {
  connected: 'text-green-700 bg-green-50 border-green-200',
  cooling: 'text-amber-700 bg-amber-50 border-amber-200',
  banned: 'text-red-700 bg-red-50 border-red-200',
};

function Stat({ label, value, tone = 'text-gray-900' }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${tone}`}>{value}</p>
    </div>
  );
}

export default function WhatsappAdminPage() {
  const [status, setStatus] = useState('loading');
  const [qr, setQr] = useState(null);
  const [linking, setLinking] = useState(false);
  const [stats, setStats] = useState(null);
  const [err, setErr] = useState('');
  const pollRef = useRef(null);

  const stopPolling = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };
  const loadStatus = () => getPlatformStatus().then((d) => setStatus(d.status)).catch(() => setStatus('logged_out'));
  const loadStats = () => getWhatsappStats().then(setStats).catch(() => {});

  useEffect(() => { loadStatus(); loadStats(); return stopPolling; }, []);

  const startPolling = () => {
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const d = await getPlatformQr();
        setStatus(d.status);
        setQr(d.qr);
        if (d.status === 'connected') { stopPolling(); setQr(null); setLinking(false); loadStats(); }
      } catch { /* keep polling */ }
    }, 2500);
  };

  const handleLink = async () => {
    setErr(''); setLinking(true); setQr(null);
    try { await linkPlatform(); setStatus('connecting'); startPolling(); }
    catch (e) { setLinking(false); setErr(e.response?.data?.error || 'Failed to start linking'); }
  };
  const handleUnlink = async () => {
    stopPolling();
    try { await unlinkPlatform(); setStatus('logged_out'); setQr(null); setLinking(false); }
    catch (e) { setErr(e.response?.data?.error || 'Failed to disconnect'); }
  };

  const connected = status === 'connected';
  const tone = STATUS_TONE[status] || 'text-gray-700 bg-gray-50 border-gray-200';

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">WhatsApp</h1>
        <p className="text-sm text-gray-500">Platform number (daily Pulse to owners) + fleet-wide send stats.</p>
      </div>

      {err && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">{err}</div>}

      {/* Platform connection */}
      <div className="rounded-xl border border-gray-200 bg-white p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <div>
            <p className="font-medium text-gray-900">Platform number</p>
            <p className="text-sm text-gray-500">Sends the daily Pulse to all owners.</p>
          </div>
          <span className={`rounded-full border px-3 py-1 text-xs font-medium ${tone}`}>{STATUS_LABEL[status] || status}</span>
        </div>

        {connected ? (
          <div className="flex items-center justify-between rounded-lg border border-gray-200 p-4">
            <p className="text-sm text-gray-700">Linked and ready.</p>
            <button type="button" onClick={handleUnlink} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">Disconnect</button>
          </div>
        ) : qr ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-gray-200 p-4">
            <QRCodeSVG value={qr} size={200} level="M" includeMargin={false} />
            <p className="max-w-sm text-center text-sm text-gray-500">On the platform phone: WhatsApp → Linked Devices → Link a Device, then scan.</p>
            <button type="button" onClick={handleUnlink} className="text-sm text-gray-500 hover:underline">Cancel</button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 p-4">
            <p className="text-sm text-gray-600">{linking ? 'Starting… a QR code will appear shortly.' : 'Connect the platform WhatsApp number.'}</p>
            <button type="button" onClick={handleLink} disabled={linking} className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60">
              {linking ? 'Starting…' : 'Link platform number'}
            </button>
          </div>
        )}
      </div>

      {/* Stats */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <h2 className="font-semibold text-gray-900">Send stats</h2>
          <button type="button" onClick={loadStats} className="text-sm text-primary-600 hover:underline">Refresh</button>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Pulses sent" value={stats?.platform?.pulseSent ?? '—'} tone="text-green-700" />
          <Stat label="Pulses failed" value={stats?.platform?.pulseFailed ?? '—'} tone="text-red-600" />
          <Stat label="E-bills sent" value={stats?.ebill?.sent ?? '—'} tone="text-green-700" />
          <Stat label="E-bills failed" value={stats?.ebill?.failed ?? '—'} tone="text-red-600" />
          <Stat label="Restaurants linked" value={stats ? `${stats.restaurants.connected}/${stats.restaurants.total}` : '—'} />
          <Stat label="Platform" value={STATUS_LABEL[stats?.platform?.status] || '—'} />
        </div>
      </div>

      {/* Recent activity */}
      <div>
        <h2 className="mb-2 font-semibold text-gray-900">Recent sends</h2>
        <div className="overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-3 py-2">When</th><th className="px-3 py-2">Instance</th>
                <th className="px-3 py-2">To</th><th className="px-3 py-2">Kind</th>
                <th className="px-3 py-2">Status</th><th className="px-3 py-2">Reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {(stats?.recent || []).map((r, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap px-3 py-2 text-gray-500">{r.ts ? new Date(r.ts).toLocaleString() : '—'}</td>
                  <td className="px-3 py-2">{r.instanceKey === 'platform' ? 'platform' : 'restaurant'}</td>
                  <td className="px-3 py-2 text-gray-600">{r.to}</td>
                  <td className="px-3 py-2">{r.kind === 'document' ? 'e-bill' : 'pulse/text'}</td>
                  <td className={`px-3 py-2 font-medium ${r.status === 'sent' ? 'text-green-700' : r.status === 'blocked' ? 'text-amber-600' : 'text-red-600'}`}>{r.status}</td>
                  <td className="px-3 py-2 text-gray-400">{r.reason || ''}</td>
                </tr>
              ))}
              {stats && !stats.recent.length && (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-400">No sends yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
