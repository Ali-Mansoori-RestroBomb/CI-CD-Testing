import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listKdsDevices } from '../../api/printAgent.js';

const POLL_MS = 60_000;
/** No screen paired: nothing can go down, so only re-check now and then. */
const IDLE_POLL_MS = 10 * 60_000;

/** "11:42 PM" today, "8 Oct, 11:42 PM" on any other day. */
export function lastSeenText(iso, now = new Date()) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === now.toDateString()) return time;
  return `${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${time}`;
}

const isHidden = () => typeof document !== 'undefined' && document.hidden === true;

/**
 * Tells the owner a kitchen screen is down while the store is open. A screen that
 * silently stopped (asleep, frozen, off the wifi) is otherwise found out by a
 * cook who says "it won't click". Renders nothing on any failure — a broken
 * status read must never put a scary banner on the dashboard.
 *
 * Polls every minute while a screen is paired, every 10 minutes while none is,
 * and not at all while the tab is hidden (it re-reads when the tab comes back).
 */
export default function KitchenScreensBanner({ load = listKdsDevices }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    let timer = null;
    let idle = false; // last read said no screen is paired
    const schedule = () => {
      clearTimeout(timer);
      if (!live || isHidden()) return;
      timer = setTimeout(tick, idle ? IDLE_POLL_MS : POLL_MS);
    };
    function tick() {
      load()
        .then((d) => { if (!live) return; idle = (d?.total ?? d?.devices?.length ?? 0) === 0; setData(d); })
        .catch(() => { if (live) setData(null); })
        .finally(schedule);
    }
    const onVisibility = () => {
      if (!live) return;
      if (isHidden()) { clearTimeout(timer); return; }
      tick();
    };
    tick();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisibility); };
  }, [load]);
  if (!data?.storeOpen) return null;
  const down = (data.devices || []).filter((d) => d.stale);
  const old = (data.devices || []).filter((d) => !d.stale && d.outdated);
  if (!down.length && !old.length) return null;
  return (
    <div role="alert" className="mb-4 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      {/* Keys carry the index: two rows can share a deviceId (a TV re-paired
          before the claim replaced its old row). */}
      {down.map((d, i) => (
        <p key={`${d.deviceId}:${i}`}>
          {d.lastSeenAt
            ? `Kitchen screen '${d.deviceLabel}' offline since ${lastSeenText(d.lastSeenAt)}`
            : `Kitchen screen '${d.deviceLabel}' has never connected`}
        </p>
      ))}
      {old.map((d, i) => <p key={`${d.deviceId}:${i}`}>{`Update the screen app on '${d.deviceLabel}'`}</p>)}
      <Link to="/settings/kitchen" className="font-semibold underline">Kitchen screens</Link>
    </div>
  );
}
