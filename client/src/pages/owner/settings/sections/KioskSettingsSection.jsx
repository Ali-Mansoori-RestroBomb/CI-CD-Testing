/**
 * KioskSettingsSection — controls for the tablet/kiosk ordering mode.
 *
 * Loads `settings.kiosk` from its own resource (GET /restaurants/:rid/kiosk-settings)
 * rather than the shared `restaurant` object, since Task 1's schema lives under a
 * dedicated sub-route and the exit-PIN hash must never round-trip to the client.
 *
 * Persist strategy:
 *   - enable / payment mode / order types / ask name / ask phone: persist immediately
 *     on change, sending only the changed key(s) (server merges partial patches —
 *     see kiosk.controller PATCH semantics).
 *   - auto-reset seconds: persists on blur.
 *   - exit PIN: explicit "Save PIN" button (never auto-saved per keystroke); input
 *     clears after a successful save.
 *
 * Gate: hasPlanFeature(r, 'kioskMode') — enforced at the category level in the registry.
 * Props: { restaurant, notify }
 */
import { useState, useEffect } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { getKioskSettings, updateKioskSettings, uploadKioskBackground } from '../../../../api/kiosk.js';

const IconCopy = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="16" height="16" aria-hidden="true">
    <rect x="7" y="7" width="10" height="10" rx="1.5" />
    <path d="M13 7 V4.5 a1.5 1.5 0 00-1.5-1.5 H4.5 A1.5 1.5 0 003 4.5 v7 A1.5 1.5 0 004.5 13 H7" />
  </svg>
);

const IconExternal = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="16" height="16" aria-hidden="true">
    <path d="M11 4 h5 v5" />
    <path d="M16 4 l-8 8" />
    <path d="M9 5 H4 a1 1 0 00-1 1 v10 a1 1 0 001 1 h10 a1 1 0 001-1 v-5" />
  </svg>
);

const IconLock = (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="16" height="16" aria-hidden="true">
    <rect x="4.5" y="9" width="11" height="7.5" rx="1.5" />
    <path d="M6.5 9 V6.5 a3.5 3.5 0 017 0 V9" />
  </svg>
);

function getPwaBase() {
  return (
    import.meta.env.VITE_PWA_URL ||
    (import.meta.env.DEV ? 'http://localhost:5174' : 'https://order.restrobomb.com')
  ).replace(/\/$/, '');
}

// Self-pay works only through Razorpay (checkout opens on the tablet); the
// on-screen UPI QR for other gateways is still a placeholder. The server says
// whether this store is ready (`selfPay`) and refuses 'self'/'both' otherwise.
const PAYMENT_MODES = [
  ['counter', 'Counter', false],
  ['self', 'Self', true],
  ['both', 'Both', true],
];

const SELF_PAY_HINT = {
  plan: 'Self-pay needs a plan with online payments. Orders are paid at the counter for now.',
  gateway: 'To turn on self-pay, set up Razorpay in Payment settings. Orders are paid at the counter for now.',
  post_pay: 'To turn on self-pay, set dine-in payment to pre-pay or both in Payment settings. Orders are paid at the counter for now.',
};

export default function KioskSettingsSection({ restaurant, notify }) {
  const rid = restaurant?._id;
  const pwaBase = getPwaBase();
  const kioskUrl = `${pwaBase}/r/${rid}/kiosk`;

  const [kiosk, setKiosk] = useState(null);
  const [selfPay, setSelfPay] = useState({ ready: false, reason: 'gateway' });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pin, setPin] = useState('');
  const [savingPin, setSavingPin] = useState(false);
  const [uploadingBg, setUploadingBg] = useState(false);

  useEffect(() => {
    if (!rid) return undefined;
    let cancelled = false;
    setLoading(true);
    getKioskSettings(rid)
      .then(({ kiosk: k, selfPay: sp }) => {
        if (cancelled) return;
        setKiosk(k);
        if (sp) setSelfPay(sp);
      })
      .catch(() => { if (!cancelled) notify?.('error', 'Could not load kiosk settings'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [rid]);

  const persist = async (patch) => {
    setSaving(true);
    try {
      const { kiosk: updated, selfPay: sp } = await updateKioskSettings(rid, patch);
      setKiosk(updated);
      if (sp) setSelfPay(sp);
      notify?.('success', 'Saved');
    } catch (e) {
      notify?.('error', e?.response?.data?.error || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const savePin = async () => {
    if (pin.length !== 4) return;
    setSavingPin(true);
    try {
      const { kiosk: updated } = await updateKioskSettings(rid, { exitPin: pin });
      setKiosk(updated);
      setPin('');
      notify?.('success', 'Exit PIN saved');
    } catch (e) {
      notify?.('error', e?.response?.data?.error || 'Save failed');
    } finally {
      setSavingPin(false);
    }
  };

  const onPickBackground = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingBg(true);
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('Could not read that file'));
        reader.readAsDataURL(file);
      });
      const url = await uploadKioskBackground(dataUrl);
      const { kiosk: updated } = await updateKioskSettings(rid, { backgroundImageUrl: url });
      setKiosk(updated);
      notify?.('success', 'Background image saved');
    } catch (err) {
      notify?.('error', err?.response?.data?.error || 'Upload failed');
    } finally {
      setUploadingBg(false);
    }
  };

  const copyToClipboard = () => {
    navigator.clipboard?.writeText(kioskUrl).then(
      () => notify?.('success', 'Kiosk link copied'),
      () => notify?.('error', 'Could not copy — try selecting the link manually'),
    );
  };

  if (loading || !kiosk) {
    return <p className="text-sm text-slate-500">Loading kiosk settings…</p>;
  }

  return (
    <div className="space-y-4">
      {/* Enable */}
      <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 transition hover:bg-slate-100 focus-within:ring-2 focus-within:ring-orange-500/30">
        <input
          type="checkbox"
          className="mt-0.5 h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          checked={!!kiosk.enabled}
          disabled={saving}
          onChange={(e) => persist({ enabled: e.target.checked })}
          aria-label="Enable kiosk mode"
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Kiosk mode</span>
          <span className="mt-0.5 block text-xs text-slate-500">
            Turn a tablet into a locked, self-serve ordering kiosk for this store.
          </span>
        </span>
      </label>

      {/* Payment mode */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Payment</p>
        <p className="mb-2 text-xs text-slate-500">What the kiosk offers at checkout.</p>
        <div
          className="inline-flex overflow-hidden rounded-lg border border-slate-300 bg-white text-sm"
          role="group"
          aria-label="Kiosk payment mode"
        >
          {PAYMENT_MODES.map(([value, label, needsSelfPay], idx) => {
            const locked = needsSelfPay && !selfPay.ready;
            return (
            <button
              key={value}
              type="button"
              aria-label={`Payment mode ${label}`}
              aria-pressed={kiosk.paymentMode === value}
              disabled={saving || locked}
              onClick={() => persist({ paymentMode: value })}
              className={`px-3 py-2 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500 disabled:cursor-not-allowed ${
                kiosk.paymentMode === value
                  ? 'bg-orange-500 text-white disabled:opacity-70'
                  : locked
                    ? 'text-slate-400'
                    : 'text-slate-600 hover:bg-orange-50 hover:text-orange-700'
              }${idx > 0 ? ' border-l border-slate-300' : ''}`}
            >
              {label}
            </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {selfPay.ready
            ? 'Self: customers pay with Razorpay on the tablet. Both: they choose Razorpay or pay at the counter.'
            : (SELF_PAY_HINT[selfPay.reason] || SELF_PAY_HINT.gateway)}
        </p>
      </div>

      {/* Order types */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-2 text-sm font-medium text-slate-700">Order types offered</p>
        <div className="flex flex-wrap gap-4">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              checked={!!kiosk.orderTypes?.dineIn}
              disabled={saving}
              onChange={(e) => persist({ orderTypes: { dineIn: e.target.checked } })}
              aria-label="Offer dine-in on kiosk"
            />
            <span className="text-sm text-slate-700">Dine-in</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              checked={!!kiosk.orderTypes?.takeaway}
              disabled={saving}
              onChange={(e) => persist({ orderTypes: { takeaway: e.target.checked } })}
              aria-label="Offer takeaway on kiosk"
            />
            <span className="text-sm text-slate-700">Takeaway</span>
          </label>
        </div>
      </div>

      {/* Ask name / phone */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-2 text-sm font-medium text-slate-700">Customer details</p>
        <div className="flex flex-wrap gap-4">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              checked={!!kiosk.askName}
              disabled={saving}
              onChange={(e) => persist({ askName: e.target.checked })}
              aria-label="Ask for customer name"
            />
            <span className="text-sm text-slate-700">Ask name</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4 rounded border-slate-300 text-orange-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              checked={!!kiosk.askPhone}
              disabled={saving}
              onChange={(e) => persist({ askPhone: e.target.checked })}
              aria-label="Ask for customer phone"
            />
            <span className="text-sm text-slate-700">Ask phone</span>
          </label>
        </div>
      </div>

      {/* Auto-reset */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <label className="mb-1 block text-sm font-medium text-slate-700" htmlFor="kiosk-auto-reset">
          Auto-reset (seconds)
        </label>
        <p className="mb-2 text-xs text-slate-500">
          After a completed order, the screen returns to the start screen after this many seconds of inactivity.
        </p>
        <input
          id="kiosk-auto-reset"
          type="number"
          min={5}
          max={120}
          defaultValue={kiosk.autoResetSeconds}
          disabled={saving}
          onBlur={(e) => {
            const n = Math.max(5, Math.min(120, Math.round(Number(e.target.value) || kiosk.autoResetSeconds)));
            persist({ autoResetSeconds: n });
          }}
          className="w-28 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
        />
      </div>

      {/* Exit PIN */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Exit PIN</p>
        <p className="mb-2 text-xs text-slate-500">
          A staff PIN required to leave kiosk mode on the device (hidden 3-second corner long-press opens the pad).{' '}
          {kiosk.hasExitPin ? (
            <span className="font-medium text-emerald-700">PIN set</span>
          ) : (
            <span className="font-medium text-amber-700">No PIN set</span>
          )}
        </p>
        <div className="flex items-center gap-2">
          {IconLock}
          <input
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={4}
            placeholder="4-digit PIN"
            value={pin}
            disabled={savingPin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm tracking-widest focus:border-orange-500 focus:outline-none focus:ring-1 focus:ring-orange-500"
            aria-label="Exit PIN"
          />
          <button
            type="button"
            onClick={savePin}
            disabled={pin.length !== 4 || savingPin}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {kiosk.hasExitPin ? 'Change PIN' : 'Save PIN'}
          </button>
        </div>
      </div>

      {/* Branding — brand color + attract background image */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Branding</p>
        <p className="mb-3 text-xs text-slate-500">
          Sets the kiosk's brand color (attract screen + buttons) and the attract-screen background graphic.
        </p>

        <div className="flex flex-wrap items-center gap-4">
          {/* Brand color */}
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label="Brand color"
              value={kiosk.brandColor || '#e2571e'}
              disabled={saving}
              onChange={(e) => persist({ brandColor: e.target.value })}
              className="h-10 w-14 cursor-pointer rounded-lg border border-slate-300 bg-white p-1"
            />
            <div className="text-xs">
              <p className="font-medium text-slate-700">{kiosk.brandColor || 'Default'}</p>
              {kiosk.brandColor && (
                <button
                  type="button"
                  onClick={() => persist({ brandColor: null })}
                  disabled={saving}
                  className="text-slate-500 underline hover:text-slate-700 disabled:opacity-50"
                >
                  Reset color
                </button>
              )}
            </div>
          </div>

          {/* Background image */}
          <div className="flex items-center gap-3">
            {kiosk.backgroundImageUrl ? (
              <img
                src={kiosk.backgroundImageUrl}
                alt="Kiosk background preview"
                className="h-14 w-24 rounded-lg border border-slate-300 object-cover"
              />
            ) : (
              <div className="flex h-14 w-24 items-center justify-center rounded-lg border border-dashed border-slate-300 text-[10px] text-slate-400">
                No image
              </div>
            )}
            <div className="text-xs">
              <label className="inline-block cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50">
                {uploadingBg ? 'Uploading…' : kiosk.backgroundImageUrl ? 'Replace image' : 'Upload background'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={uploadingBg || saving}
                  onChange={onPickBackground}
                />
              </label>
              {kiosk.backgroundImageUrl && (
                <button
                  type="button"
                  onClick={() => persist({ backgroundImageUrl: null })}
                  disabled={saving}
                  className="ml-2 text-slate-500 underline hover:text-slate-700 disabled:opacity-50"
                >
                  Remove
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Launch + link + QR */}
      <div className="rounded-lg border border-orange-200 bg-orange-50 p-4">
        <p className="mb-1 text-sm font-medium text-slate-700">Launch kiosk</p>
        <p className="mb-3 text-xs text-slate-500">
          Open this on the tablet you want to use as the kiosk, or scan the QR from the tablet's camera.
        </p>
        <a
          href={kioskUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-orange-300 bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-700"
        >
          {IconExternal}
          Launch kiosk on this device
        </a>
        <div className="flex flex-wrap items-center gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <QRCodeSVG value={kioskUrl} size={112} level="M" includeMargin={false} />
          </div>
          <div>
            <p className="mb-2 break-all font-mono text-sm text-slate-800">{kioskUrl}</p>
            <button
              type="button"
              onClick={copyToClipboard}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-500"
            >
              {IconCopy}
              Copy kiosk link
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
