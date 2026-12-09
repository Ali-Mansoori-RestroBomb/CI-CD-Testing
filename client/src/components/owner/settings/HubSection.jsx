import { useEffect, useState, useCallback } from 'react';
import { fetchHub, saveHub } from '../../../api/hub.js';
import { HUB_URL_KEY } from '../../../services/hubSwitch.js';
import HubRecovery from './HubRecovery.jsx';

/**
 * Which machine is the shop's offline hub.
 *
 * Rendering this is also what CACHES the hub's address on every device that opens
 * settings — but the same caching happens wherever hub status is fetched, because a
 * device that only ever opens the POS still has to know where to jump. Discovery has
 * to happen while the network is up; once it is down, an HTTPS page cannot ask.
 */
export default function HubSection() {
  const [state, setState] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const apply = useCallback((data) => {
    setState(data);
    try {
      if (data?.hubUrl) localStorage.setItem(HUB_URL_KEY, data.hubUrl);
      else localStorage.removeItem(HUB_URL_KEY);
    } catch { /* private mode — the switch simply will not fire */ }
  }, []);

  useEffect(() => {
    let alive = true;
    fetchHub().then((d) => alive && apply(d)).catch((e) => alive && setError(e?.response?.data?.error || 'Could not load'));
    return () => { alive = false; };
  }, [apply]);

  const designate = async (agentId) => {
    setSaving(true); setError(null);
    try { apply(await saveHub({ agentId, port: state?.port || 7180 })); }
    catch (e) { setError(e?.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };

  // Off means off, per outlet, until Plan 2 ships (see the plan's self-review). Not a
  // disabled panel or a teaser — an owner who cannot use this feature does not benefit
  // from seeing it, and showing an interactive panel here would let them persist
  // Restaurant.hub anyway (the server refuses the write regardless, but the UI should
  // not offer what it cannot deliver).
  if (state && !state.enabled) return null;

  // A failed INITIAL load has nothing underneath it to keep on screen — no device list
  // exists yet — so the error message is the whole story here.
  if (error && !state) return <p className="text-sm text-red-600">{error}</p>;
  if (!state) return <p className="text-sm text-gray-500">Loading…</p>;

  return (
    <section className="space-y-4">
      <header>
        <h3 className="text-base font-semibold text-gray-900">Offline server</h3>
        <p className="mt-1 text-sm text-gray-600">
          One machine keeps the shop running when the internet drops. Tablets move to it on their
          own — staff do not need to do anything.
        </p>
      </header>

      {error && (
        // A save failure (e.g. a transient blip while clicking "Make this the hub")
        // must not blank the panel the owner is looking at — it stays right here, next
        // to the list and the button they can just try again.
        <p className="text-sm text-red-600" role="alert">{error}</p>
      )}

      <ul className="divide-y divide-gray-200 rounded-lg border border-gray-200">
        {state.agents.map((a) => {
          const isHub = a.agentId === state.agentId;
          const usable = a.lanAddresses.length > 0;
          const undrained = Number(a.undrainedOps) || 0;
          const refused = Number(a.deadLetteredOps) || 0;
          return (
            <li key={a.agentId} className="flex items-center justify-between gap-4 p-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-gray-900">{a.deviceLabel || a.agentId}</p>
                <p className="text-xs text-gray-500">
                  {usable ? a.lanAddresses.join(', ') : 'This device has not reported a network address yet'}
                  {a.connected ? ' · online' : ' · offline'}
                </p>
                {/*
                  Shown for ANY device, hub or not. A machine the owner has already
                  moved the role away from is precisely the one that can be sitting on
                  a shift of orders the cloud never received — and it is the one
                  nobody is looking at. Silence here was the whole of Important #6.
                */}
                {(undrained > 0 || refused > 0) && (
                  <p className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-700">
                    <svg viewBox="0 0 20 20" fill="currentColor" className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true">
                      <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.63-1.516 2.63H3.72c-1.347 0-2.189-1.463-1.515-2.63L8.485 2.495ZM10 6a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 6Zm0 7a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z" clipRule="evenodd" />
                    </svg>
                    <span>
                      {undrained > 0 && `Still holding ${undrained} ${undrained === 1 ? 'order' : 'orders'} that have not reached the cloud. `}
                      {refused > 0 && `${refused} the cloud refused and will not retry. `}
                      Use “Recover a dead hub’s takings” below to send them up.
                    </span>
                  </p>
                )}
              </div>
              {isHub ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-1 text-xs font-medium text-green-700">
                  <svg viewBox="0 0 20 20" fill="currentColor" className="h-3.5 w-3.5" aria-hidden="true">
                    <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.3 3.3 6.8-6.8a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
                  </svg>
                  Hub
                </span>
              ) : usable ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => designate(a.agentId)}
                  className="shrink-0 rounded-md border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Make this the hub
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

      {state.hubUrl && (
        <p className="text-xs text-gray-500">
          During an outage the till is at <code className="font-mono">{state.hubUrl}</code>.
          {state.snapshotAt
            ? ` It last copied the menu ${new Date(state.snapshotAt).toLocaleString()}.`
            : ' It has not copied the menu yet — leave it online for a few minutes.'}
        </p>
      )}

      {/* Inside the same `enabled` gate as everything above: a shop that cannot run a
          hub has no op-log to recover, and offering the upload would only confuse. */}
      <HubRecovery />
    </section>
  );
}
