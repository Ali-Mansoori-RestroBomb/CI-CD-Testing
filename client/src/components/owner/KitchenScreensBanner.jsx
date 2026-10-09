import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { listKdsDevices } from '../../api/printAgent.js';

const POLL_MS = 60_000;
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/**
 * Tells the owner a kitchen screen is down while the store is open. A screen that
 * silently stopped (asleep, frozen, off the wifi) is otherwise found out by a
 * cook who says "it won't click". Renders nothing on any failure — a broken
 * status read must never put a scary banner on the dashboard.
 */
export default function KitchenScreensBanner({ load = listKdsDevices }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let live = true;
    const tick = () => load().then((d) => { if (live) setData(d); }).catch(() => { if (live) setData(null); });
    tick();
    const id = setInterval(tick, POLL_MS);
    return () => { live = false; clearInterval(id); };
  }, [load]);
  if (!data?.storeOpen) return null;
  const down = (data.devices || []).filter((d) => d.stale);
  const old = (data.devices || []).filter((d) => !d.stale && d.outdated);
  if (!down.length && !old.length) return null;
  return (
    <div role="alert" className="mb-4 space-y-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      {down.map((d) => (
        <p key={d.deviceId}>
          {d.lastSeenAt
            ? `Kitchen screen '${d.deviceLabel}' offline since ${time(d.lastSeenAt)}`
            : `Kitchen screen '${d.deviceLabel}' has never connected`}
        </p>
      ))}
      {old.map((d) => <p key={d.deviceId}>{`Update the screen app on '${d.deviceLabel}'`}</p>)}
      <Link to="/settings/kitchen" className="font-semibold underline">Kitchen screens</Link>
    </div>
  );
}
