/**
 * WhatsappSection — link the restaurant's WhatsApp number (QR), toggle e-bill on
 * settle, and manage which customers may be messaged (opt-out model).
 *
 * Props: { restaurant, refetch, notify }  — notify(type, msg): 'success' | 'error'
 * Self-manages via src/api/whatsapp.js (does NOT use the shell `save`).
 */
import { useState, useEffect, useRef } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import Button from '../../../../components/ui/Button.jsx';
import {
  linkWhatsapp, getWhatsappQr, getWhatsappStatus, unlinkWhatsapp,
  updateWhatsappSettings, setWhatsappConsent, getWhatsappCustomers,
} from '../../../../api/whatsapp.js';

const STATUS_LABEL = {
  loading: 'Checking…', connecting: 'Connecting…', qr: 'Scan the QR code',
  connected: 'Connected', cooling: 'Paused (cooling down)', logged_out: 'Not connected', banned: 'Blocked by WhatsApp',
};
const STATUS_TONE = {
  connected: 'text-green-700 bg-green-50 border-green-200',
  cooling: 'text-amber-700 bg-amber-50 border-amber-200',
  banned: 'text-red-700 bg-red-50 border-red-200',
};

function Toggle({ checked, onChange, label }) {
  return (
    <button
      type="button" role="switch" aria-checked={checked} aria-label={label} onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 ${checked ? 'bg-primary-600' : 'bg-gray-200'}`}
    >
      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-1'}`} />
    </button>
  );
}

export default function WhatsappSection({ restaurant, refetch, notify }) {
  const rid = restaurant?._id;
  const wa = restaurant?.settings?.whatsapp || {};

  const [status, setStatus] = useState('loading');
  const [qr, setQr] = useState(null);
  const [linking, setLinking] = useState(false);
  const [ebill, setEbill] = useState(wa.ebillEnabled ?? false);
  const [savingToggles, setSavingToggles] = useState(false);
  const [customers, setCustomers] = useState([]);
  const [custLoading, setCustLoading] = useState(true);
  const [custSearch, setCustSearch] = useState('');
  const pollRef = useRef(null);

  const stopPolling = () => { if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null; } };

  useEffect(() => {
    if (!rid) return;
    getWhatsappStatus(rid).then((d) => setStatus(d.status)).catch(() => setStatus('logged_out'));
    return stopPolling;
  }, [rid]);

  useEffect(() => { setEbill(wa.ebillEnabled ?? false); }, [restaurant]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load customers (debounced on search).
  useEffect(() => {
    if (!rid) return;
    setCustLoading(true);
    const t = setTimeout(() => {
      getWhatsappCustomers(rid, custSearch.trim() || undefined)
        .then((d) => setCustomers(d.customers || []))
        .catch(() => setCustomers([]))
        .finally(() => setCustLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [rid, custSearch]);

  const startPolling = () => {
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const d = await getWhatsappQr(rid);
        setStatus(d.status);
        setQr(d.qr);
        if (d.status === 'connected') { stopPolling(); setQr(null); setLinking(false); notify('success', 'WhatsApp connected.'); }
      } catch { /* transient — keep polling */ }
    }, 2500);
  };

  const handleLink = async () => {
    setLinking(true); setQr(null);
    try { await linkWhatsapp(rid); setStatus('connecting'); startPolling(); }
    catch (e) { setLinking(false); notify('error', e.response?.data?.error || 'Failed to start linking'); }
  };

  const handleUnlink = async () => {
    stopPolling();
    try { await unlinkWhatsapp(rid); setStatus('logged_out'); setQr(null); setLinking(false); notify('success', 'WhatsApp disconnected.'); }
    catch (e) { notify('error', e.response?.data?.error || 'Failed to disconnect'); }
  };

  const toggleEbill = async () => {
    const v = !ebill;
    setEbill(v);
    setSavingToggles(true);
    try { await updateWhatsappSettings(rid, { ebillEnabled: v }); refetch(); }
    catch (e) { notify('error', e.response?.data?.error || 'Failed to save'); setEbill(wa.ebillEnabled ?? false); }
    finally { setSavingToggles(false); }
  };

  const toggleOptOut = async (c) => {
    const willBeOptedOut = !c.optedOut; // toggle is checked when opted IN; clicking flips it
    setCustomers((prev) => prev.map((x) => (x.phone === c.phone ? { ...x, optedOut: willBeOptedOut } : x)));
    try {
      await setWhatsappConsent(rid, c.phone, willBeOptedOut ? 'out' : 'in');
    } catch (e) {
      notify('error', e.response?.data?.error || 'Failed to update');
      setCustomers((prev) => prev.map((x) => (x.phone === c.phone ? { ...x, optedOut: !willBeOptedOut } : x)));
    }
  };

  const connected = status === 'connected';
  const tone = STATUS_TONE[status] || 'text-gray-700 bg-gray-50 border-gray-200';

  return (
    <div className="space-y-6">
      {/* Connection status */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-medium text-gray-900">Restaurant WhatsApp number</p>
          <p className="text-sm text-gray-500">Used to send e-bills to customers from your own number.</p>
        </div>
        <span className={`rounded-full border px-3 py-1 text-xs font-medium ${tone}`}>{STATUS_LABEL[status] || status}</span>
      </div>

      {/* Link / QR / Unlink */}
      {connected ? (
        <div className="flex items-center justify-between rounded-lg border border-gray-200 p-4">
          <p className="text-sm text-gray-700">Your number is linked and ready.</p>
          <Button variant="secondary" onClick={handleUnlink}>Disconnect</Button>
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 p-4">
          {qr ? (
            <div className="flex flex-col items-center gap-3">
              <QRCodeSVG value={qr} size={200} level="M" includeMargin={false} />
              <p className="max-w-sm text-center text-sm text-gray-500">
                On your phone: WhatsApp → Settings → Linked Devices → Link a Device, then scan this code.
              </p>
              <button type="button" onClick={handleUnlink} className="text-sm text-gray-500 hover:underline">Cancel</button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-gray-600">
                {linking ? 'Starting… a QR code will appear shortly.' : 'Connect your WhatsApp number to send e-bills.'}
              </p>
              <Button onClick={handleLink} disabled={linking}>{linking ? 'Starting…' : 'Link WhatsApp'}</Button>
            </div>
          )}
        </div>
      )}

      {/* E-bill toggle (Daily Pulse is platform-managed and sent from RestroBomb's number) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <p className="font-medium text-gray-900">Send e-bill on settle</p>
            <p className="text-sm text-gray-500">WhatsApp the invoice PDF to the customer when a bill is settled.</p>
          </div>
          <Toggle checked={ebill} onChange={toggleEbill} label="Send e-bill on settle" />
        </div>
        {savingToggles && <p className="text-xs text-gray-400">Saving…</p>}
        {!connected && ebill && (
          <p className="text-xs text-amber-600">E-bills will start sending once your number is connected above.</p>
        )}
      </div>

      {/* Customer messaging — opt-out model: everyone opted in by default */}
      <div>
        <p className="font-medium text-gray-900">Customer messaging</p>
        <p className="mb-2 text-sm text-gray-500">
          All your saved customers get e-bills by default. Turn anyone off to stop messaging them.
        </p>
        <input
          type="search" value={custSearch} onChange={(e) => setCustSearch(e.target.value)}
          placeholder="Search name or phone"
          className="mb-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
        />
        {custLoading ? (
          <p className="text-sm text-gray-400">Loading customers…</p>
        ) : customers.length === 0 ? (
          <p className="text-sm text-gray-400">{custSearch ? 'No matching customers.' : 'No saved customers yet.'}</p>
        ) : (
          <div className="max-h-72 divide-y divide-gray-100 overflow-y-auto rounded-lg border border-gray-200">
            {customers.map((c) => (
              <div key={c.phone} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-gray-900">{c.name || 'Customer'}</p>
                  <p className="text-xs text-gray-500">{c.phone}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={`text-xs font-medium ${c.optedOut ? 'text-gray-400' : 'text-green-700'}`}>
                    {c.optedOut ? 'Off' : 'On'}
                  </span>
                  <Toggle checked={!c.optedOut} onChange={() => toggleOptOut(c)} label={`Toggle messaging for ${c.phone}`} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
