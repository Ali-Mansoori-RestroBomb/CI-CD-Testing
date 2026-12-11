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
 *   - onScreenChange(deviceId, screen) — which board this screen renders. A screen
 *     is paired first and pointed at a board after, so an owner can repurpose one
 *     already on the wall without re-pairing it. Omit to hide the control.
 *   - savingId — deviceId currently mid-save, same idea as revokingId.
 */
export default function PairedScreensList({ devices = [], onRevoke, revokingId, onScreenChange, savingId }) {
  if (devices.length === 0) {
    return <p className="text-[13px] text-gray-500">No kitchen screen paired yet.</p>;
  }
  return (
    <ul className="divide-y divide-gray-100">
      {/* Index in the key: two rows can share a deviceId (a TV re-paired before
          the claim replaced its old row), and a duplicate key would make React
          drop or reuse the wrong row. */}
      {devices.map((d, i) => (
        <li key={`${d.deviceId}:${i}`} className="flex items-center justify-between gap-3 py-2.5">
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
            <span className="mt-0.5 block text-[12px] text-gray-500">
              {d.stale
                ? (d.lastSeenAt
                  ? `Offline since ${new Date(d.lastSeenAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
                  : 'Never connected')
                : 'Online'}
              {(d.health?.appVersion || d.version) ? ` · App ${d.health?.appVersion || d.version}` : ''}
              {d.outdated ? ' · Update available' : ''}
            </span>
            <span className="mt-0.5 block truncate font-mono text-[11px] text-gray-400">
              Screen id: {shortDeviceId(d.deviceId)}
            </span>
          </span>
          {onScreenChange && (
            <select
              value={d.screen === 'pickup' ? 'pickup' : 'kitchen'}
              disabled={d.deviceId === savingId}
              onChange={(e) => onScreenChange(d.deviceId, e.target.value)}
              aria-label={`What ${d.deviceLabel} shows`}
              className="shrink-0 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 disabled:opacity-50"
            >
              <option value="kitchen">Kitchen board</option>
              <option value="pickup">Customer pickup board</option>
            </select>
          )}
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
