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
        <li key={d.deviceId} className="flex items-center justify-between gap-3 py-2.5">
          <span className="min-w-0">
            <span className="text-sm font-medium text-gray-900">{d.deviceLabel}</span>
            <span className="ml-2 text-[12px] text-gray-400">{d.version ? `v${d.version}` : ''}</span>
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              d.connected ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-500'
            }`}>
              {d.connected ? 'Live' : 'Offline'}
            </span>
            {/*
              The screen's own id, as the TV prints it on its host screen
              ("Screen id: 3f7a91c2", PairingActivity.shortDeviceId — same first
              8 characters). Without it, two TVs in one kitchen that were both
              paired without a label render as two identical "Kitchen screen"
              rows, and Remove becomes a coin toss over which wall goes blank.
              The label is the thing to read; this is the tie-breaker, so it sits
              on its own line in monospace rather than competing with it.
            */}
            <span className="mt-0.5 block truncate font-mono text-[11px] text-gray-400">
              Screen id: {shortDeviceId(d.deviceId)}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onRevoke(d.deviceId)}
            disabled={d.deviceId === revokingId}
            aria-label={`Remove ${d.deviceLabel} (screen id ${shortDeviceId(d.deviceId)})`}
            className="shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent"
          >
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The same 8 characters the TV shows, so the two can be read side by side. Kept
 * in step with `PairingActivity.shortDeviceId` in
 * `print-agent-android/tv-kds/` — change one and the matching stops working.
 */
function shortDeviceId(deviceId) {
  return String(deviceId ?? '').slice(0, 8);
}
