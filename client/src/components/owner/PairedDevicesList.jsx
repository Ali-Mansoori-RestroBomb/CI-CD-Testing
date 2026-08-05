import { useEffect, useState } from 'react';
import { getAgentStatus, revokeAgent, updateAgent } from '../../api/printAgent.js';

/**
 * Lists paired print agents for the current restaurant.
 * Polls /me/print-agent/status every 15s for live status.
 *
 * Props:
 *   - onPairClick: () => void — open the pair-new-device modal
 */
export default function PairedDevicesList({ onPairClick }) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const [revokingId, setRevokingId] = useState(null);
  // Inline edit of a device's name + printer keys (#30). Two paired devices both
  // report ['bill','kot'], so until they are given distinct keys they race for
  // every ticket and station routing has nothing to target.
  const [editingId, setEditingId] = useState(null);
  const [draftLabel, setDraftLabel] = useState('');
  const [draftKeys, setDraftKeys] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');

  const startEdit = (a) => {
    setEditingId(a.agentId);
    setDraftLabel(a.deviceLabel || '');
    setDraftKeys((a.printerKeys || []).join(', '));
    setEditError('');
  };
  const saveEdit = async (agentId) => {
    setSavingEdit(true);
    setEditError('');
    try {
      await updateAgent(agentId, {
        deviceLabel: draftLabel,
        printerKeys: draftKeys.split(',').map((k) => k.trim()).filter(Boolean),
      });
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
                {editingId === a.agentId ? (
                  <div className="mt-2 space-y-2">
                    <input
                      value={draftLabel}
                      onChange={(e) => setDraftLabel(e.target.value)}
                      placeholder="Device name (e.g. Tandoor counter)"
                      aria-label="Device name"
                      className="w-full rounded border border-gray-300 px-2 py-1 text-xs"
                    />
                    <input
                      value={draftKeys}
                      onChange={(e) => setDraftKeys(e.target.value)}
                      placeholder="bill, kot-tandoor"
                      aria-label="Printer keys"
                      className="w-full rounded border border-gray-300 px-2 py-1 text-xs"
                    />
                    <p className="text-[11px] text-gray-500">
                      Comma-separated. Give each device its own KOT key (e.g.
                      <span className="font-medium"> kot-tandoor</span>) so stations can
                      be routed to it. Two devices sharing a key will race for the ticket.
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
                    <span>Printers: {(a.printerKeys || []).join(', ') || 'none'}</span>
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
