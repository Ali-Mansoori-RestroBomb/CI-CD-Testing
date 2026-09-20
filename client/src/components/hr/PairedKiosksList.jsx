import { useCallback, useEffect, useState } from 'react';
import { listKiosks, revokeKiosk } from '../../api/hr.js';
import PairKioskModal from './PairKioskModal.jsx';

/**
 * Paired counter tablets (HR self-marking kiosks, project B). Same shape as
 * PairedScreensList (kitchen screens) — one device kind, an owner learns one
 * interaction for all of them.
 *
 * Revoke is owner-only server-side (hr.routes.js: DELETE .../kiosks/:deviceId
 * gates on requireOwner, unlike the GET which is owner-or-manager) — `isOwner`
 * hides the control rather than showing it disabled, so a manager never sees
 * an action they cannot take.
 *
 * Props: { restaurantId, isOwner, notify }  — notify(type, msg), 'success' | 'error'
 */
export default function PairedKiosksList({ restaurantId, isOwner, notify }) {
  const [kiosks, setKiosks] = useState(null); // null = still loading
  const [loadError, setLoadError] = useState(null);
  const [pairing, setPairing] = useState(false);
  const [revokingId, setRevokingId] = useState(null);

  const load = useCallback(() => {
    if (!restaurantId) return;
    listKiosks(restaurantId)
      .then((d) => { setKiosks(d.kiosks ?? []); setLoadError(null); })
      .catch((e) => setLoadError(e?.response?.data?.error || 'Could not load paired tablets'));
  }, [restaurantId]);

  useEffect(() => { load(); }, [load]);

  async function revoke(deviceId) {
    // Irreversible for that tablet: it stops being able to mark immediately
    // and has to be paired again with a fresh code.
    if (!window.confirm('Unpair this tablet? It will stop marking attendance straight away.')) return;
    setRevokingId(deviceId);
    try {
      await revokeKiosk(restaurantId, deviceId);
      load();
      notify?.('success', 'Tablet unpaired');
    } catch (e) {
      notify?.('error', e?.response?.data?.error || 'Could not unpair this tablet');
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <h3 className="font-medium text-gray-900">Counter tablets</h3>
        {isOwner && (
          <button
            type="button"
            onClick={() => setPairing(true)}
            className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700"
          >
            Pair a tablet
          </button>
        )}
      </div>

      {loadError && <p className="mt-3 text-sm text-red-700">{loadError}</p>}

      {kiosks === null && !loadError && (
        <p className="mt-3 text-sm text-gray-500">Loading paired tablets…</p>
      )}

      {kiosks !== null && kiosks.length === 0 && (
        <p className="mt-3 text-sm text-gray-500">No tablets paired yet.</p>
      )}

      {kiosks !== null && kiosks.length > 0 && (
        <ul className="mt-3 divide-y divide-gray-100">
          {kiosks.map((k) => (
            <li key={k.deviceId} className="flex items-center justify-between gap-3 py-3">
              <span className="min-w-0">
                <span className="font-medium text-gray-900">{k.deviceLabel || k.deviceId}</span>
                <span className={`ml-3 text-sm ${k.connected ? 'text-green-600' : 'text-gray-400'}`}>
                  {k.connected ? 'Active' : k.lastSeenAt ? `Last seen ${new Date(k.lastSeenAt).toLocaleString()}` : 'Never used'}
                </span>
              </span>
              {isOwner && (
                <button
                  type="button"
                  onClick={() => revoke(k.deviceId)}
                  disabled={revokingId === k.deviceId}
                  className="shrink-0 text-sm font-semibold text-red-700 hover:underline disabled:opacity-50"
                >
                  Unpair
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {pairing && (
        <PairKioskModal
          restaurantId={restaurantId}
          onClose={() => setPairing(false)}
          onPaired={() => { load(); notify?.('success', 'Tablet paired'); }}
        />
      )}
    </div>
  );
}
