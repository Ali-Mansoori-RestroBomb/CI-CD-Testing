/**
 * Paired kitchen screens. Mirrors PairedDevicesList (print agents) deliberately —
 * an owner should learn one interaction for both device kinds.
 *
 * Props:
 *   - devices, onRevoke — see the component's own tests.
 *   - revokingId — deviceId currently mid-revoke, or null/undefined. Disables
 *     that row's Remove button so a fast double-click on the same row can't
 *     fire a second DELETE before the caller's state update commits — the
 *     second call 404s (the row is already gone) and surfaces a spurious
 *     error toast right after the success one.
 */
export default function PairedScreensList({ devices = [], onRevoke, revokingId }) {
  if (devices.length === 0) {
    return <p className="text-[13px] text-gray-500">No kitchen screen paired yet.</p>;
  }
  return (
    <ul className="divide-y divide-gray-100">
      {devices.map((d) => (
        <li key={d.deviceId} className="flex items-center justify-between py-2.5">
          <span>
            <span className="text-sm font-medium text-gray-900">{d.deviceLabel}</span>
            <span className="ml-2 text-[12px] text-gray-400">{d.version ? `v${d.version}` : ''}</span>
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              d.connected ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'
            }`}>
              {d.connected ? 'Live' : 'Offline'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onRevoke(d.deviceId)}
            disabled={d.deviceId === revokingId}
            aria-label={`Remove ${d.deviceLabel}`}
            className="rounded-lg px-3 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          >
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
