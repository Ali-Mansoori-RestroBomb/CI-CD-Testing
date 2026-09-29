import { useEffect, useMemo, useState } from 'react';
import { getAgentStatus, revokeAgent, updateAgent } from '../../api/printAgent.js';
import { printerRoles } from '../../utils/printerKeys.js';

/**
 * Lists paired print agents for the current restaurant.
 * Polls /me/print-agent/status every 15s for live status.
 *
 * Props:
 *   - onPairClick: () => void — open the pair-new-device modal
 *   - stations: settings.kitchen.stations — one tick-box per station, so a key
 *     is never typed by hand (a typo fails silently: the device just never
 *     receives that job)
 */
export default function PairedDevicesList({ onPairClick, stations }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [revokingId, setRevokingId] = useState(null);
  // Inline edit of a device's name + printer keys (#30). Two paired devices both
  // report ['bill','kot'], so until they are given distinct keys they race for
  // every ticket and station routing has nothing to target.
  const [editingId, setEditingId] = useState(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKeys, setDraftKeys] = useState([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  const roles = useMemo(() => printerRoles(stations), [stations]);
  // A device may still carry a key from a hand-typed era or an agent build we do
  // not know about. Showing the raw key beats hiding it — otherwise ticking a box
  // would silently drop a printer that is currently working.
  const rolesFor = (keys) => {
    const extra = (keys || [])
      .filter((k) => !roles.some((r) => r.key === k))
      .map((k) => ({ key: k, label: k, hint: 'Reported by the device' }));
    return [...roles, ...extra];
  };
  const labelForKey = (k) => roles.find((r) => r.key === k)?.label || k;

  const startEdit = (a) => {
    setEditingId(a.agentId);
    setDraftLabel(a.deviceLabel || '');
    setDraftKeys([...(a.printerKeys || [])]);
    setEditError('');
  };
  const toggleKey = (key) => setDraftKeys((prev) =>
    prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
  );
  const saveEdit = async (agentId) => {
    setSavingEdit(true);
    setEditError('');
    try {
      await updateAgent(agentId, { deviceLabel: draftLabel, printerKeys: draftKeys });
      setEditingId(null);
      // Same refresh the revoke handler uses — there is no shared load().
      setStatus(await getAgentStatus());
    } catch (err) {
      setEditError(err.response?.data?.error || 'Could not save');
    } finally {
      setSavingEdit(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    let timer;
    const poll = async () => {
      try {
        const data = await getAgentStatus();
        if (!cancelled) {
          setStatus(data);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e?.response?.data?.error || e.message);
      }
      if (!cancelled) timer = setTimeout(poll, 15_000);
    };
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  async function handleRevoke(agentId) {
    if (!confirm('Revoke this paired device? The agent app will disconnect immediately.')) return;
    setRevokingId(agentId);
    try {
      await revokeAgent(agentId);
      const fresh = await getAgentStatus();
      setStatus(fresh);
    } catch (e) {
      alert('Revoke failed: ' + (e?.response?.data?.error || e.message));
    } finally {
      setRevokingId(null);
    }
  }

  if (error) {
    return <div className="text-sm text-red-700">Could not load paired devices: {error}</div>;
  }
  if (!status) {
    return <div className="text-sm text-gray-500">Loading paired devices…</div>;
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold text-gray-900">Paired devices ({status.totalAgents})</h4>
        <button
          onClick={onPairClick}
          className="px-3 py-1.5 text-sm bg-orange-500 text-white rounded hover:bg-orange-600"
        >
          + Pair new device
        </button>
      </div>

      {status.agents.length === 0 ? (
        <div className="text-sm text-gray-600 py-3 border border-dashed border-gray-300 rounded text-center">
          No devices paired yet. Click "Pair new device" to set up your first printer agent.
        </div>
      ) : (
        <ul className="space-y-2">
          {status.agents.map((a) => (
            <li
              key={a.agentId || a.deviceLabel}
              className="border border-gray-200 rounded p-3 flex items-start justify-between gap-3"
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 mb-1">
                  <span className={a.connected ? 'text-green-600' : 'text-amber-600'}>●</span>
                  <span className="font-medium text-gray-900 truncate">
                    {a.deviceLabel || 'Untitled device'}
                  </span>
                  <span className="text-xs text-gray-500">
                    {a.platform === 'windows' ? 'Windows EXE' : a.platform === 'android' ? 'Android' : 'Unknown'}
                    {a.version ? ` v${a.version}` : ''}
                  </span>
                </div>
                <div className="text-xs text-gray-600">
                  {a.connected
                    ? 'Connected'
                    : a.lastSeenAt
                    ? `Offline (last seen ${new Date(a.lastSeenAt).toLocaleString('en-IN')})`
                    : 'Never connected'}
                </div>
                {/*
                  Only on the designated hub (hubReady is null elsewhere), and it says
                  WHICH half is missing rather than a bare "not ready".

                  A hub with no dashboard bundle looks identical to a healthy one on
                  every other signal on this row — connected, recently seen, right
                  version. Jalaram's was in exactly that state for weeks and nobody
                  could tell.
                */}
                {a.hubReady !== null && a.hubReady !== undefined && (
                  <div className="mt-1 text-xs">
                    {a.hubReady ? (
                      <span className="inline-flex items-center gap-1 text-green-700">
                        <svg viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5" aria-hidden="true">
                          <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.8 6.8-6.8a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
                        </svg>
                        Offline hub ready — serves the till if the internet drops
                      </span>
                    ) : (
                      <span className="inline-flex items-start gap-1 text-amber-700">
                        <svg viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden="true">
                          <path fillRule="evenodd" d="M8.5 3.2a1.7 1.7 0 0 1 3 0l6 10.6a1.7 1.7 0 0 1-1.5 2.6H4a1.7 1.7 0 0 1-1.5-2.6l6-10.6ZM10 7a.9.9 0 0 0-.9.9v3a.9.9 0 0 0 1.8 0v-3A.9.9 0 0 0 10 7Zm0 7.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
                        </svg>
                        <span>
                          Offline hub NOT ready —{' '}
                          {!a.connected
                            ? 'this device is offline'
                            : !a.bundleVersion && !a.snapshotVersion
                            ? 'it has neither the dashboard nor the shop data yet'
                            : !a.bundleVersion
                            ? 'it has not downloaded the dashboard, so it can serve no page during an outage'
                            : !a.snapshotVersion
                            ? 'it has the dashboard but no menu/table/staff data'
                            : 'the offline hub feature is switched off'}
                        </span>
                      </span>
                    )}
                  </div>
                )}
                {a.isHub && a.undrainedOps > 0 && (
                  <div className="mt-1 text-xs text-amber-700">
                    {a.undrainedOps} order{a.undrainedOps === 1 ? '' : 's'} still held on this machine, not yet in the cloud
                  </div>
                )}
                {editingId === a.agentId ? (
                  <div className="mt-2 space-y-2">
                    <input
                      value={draftLabel}
                      onChange={(e) => setDraftLabel(e.target.value)}
                      placeholder="Device name (e.g. Tandoor counter)"
                      aria-label="Device name"
                      className="w-full rounded border border-gray-300 px-2 py-1 text-xs"
                    />
                    <fieldset>
                      <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                        What this device prints
                      </legend>
                      <div className="space-y-1 rounded border border-gray-200 p-2">
                        {rolesFor(a.printerKeys).map((r) => (
                          <label key={r.key} className="flex items-start gap-2 text-xs text-gray-700">
                            <input
                              type="checkbox"
                              checked={draftKeys.includes(r.key)}
                              onChange={() => toggleKey(r.key)}
                              className="mt-0.5 h-4 w-4 accent-orange-500"
                            />
                            <span className="min-w-0">
                              <span className="block font-medium text-gray-800">{r.label}</span>
                              <span className="block text-[11px] text-gray-500">{r.hint}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    <p className="text-[11px] text-gray-500">
                      Tick only what this machine should print. Two devices ticking the
                      same thing will race for the ticket — whichever answers first wins.
                    </p>
                    {editError && <p className="text-xs text-red-600">{editError}</p>}
                    <div className="flex gap-2">
                      <button
                        onClick={() => saveEdit(a.agentId)}
                        disabled={savingEdit}
                        className="rounded bg-gray-900 px-2 py-1 text-xs font-semibold text-white disabled:opacity-40"
                      >
                        {savingEdit ? 'Saving…' : 'Save'}
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        disabled={savingEdit}
                        className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-600"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-1 flex items-center gap-2 text-xs text-gray-600">
                    <span>
                      Prints: {(a.printerKeys || []).map(labelForKey).join(', ') || 'nothing yet'}
                    </span>
                    {a.agentId && (
                      <button onClick={() => startEdit(a)} className="text-blue-600 hover:text-blue-700">
                        Edit
                      </button>
                    )}
                  </div>
                )}
              </div>
              <button
                onClick={() => handleRevoke(a.agentId)}
                disabled={revokingId === a.agentId || !a.agentId}
                className="px-2 py-1 text-xs text-red-700 border border-red-300 rounded hover:bg-red-50 disabled:opacity-50"
              >
                {revokingId === a.agentId ? 'Revoking…' : 'Revoke'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
