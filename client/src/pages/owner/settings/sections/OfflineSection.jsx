import { useEffect, useState } from 'react';
import { useConnectionStore } from '../../../../store/connectionStore.js';
import { deviceLabel, ensureDeviceLabel } from '../../../../services/offlineDeviceLabel.js';
import { syncNow } from '../../../../services/offlineSync.js';
import HubSection from '../../../../components/owner/settings/HubSection.jsx';

function Stat({ label, value, tone = 'default' }) {
  const tones = { green: 'text-green-600', amber: 'text-amber-600', default: 'text-surface-900' };
  return (
    <div className="rounded-lg border border-surface-200 p-3">
      <div className="text-xs text-surface-500">{label}</div>
      <div className={`text-lg font-semibold ${tones[tone] || tones.default}`}>{value}</div>
    </div>
  );
}

const btn = 'rounded-lg border border-surface-300 px-3 py-1.5 text-sm font-medium hover:bg-surface-50 disabled:opacity-40 disabled:cursor-not-allowed';

export default function OfflineSection() {
  const online = useConnectionStore((s) => s.online);
  const unsynced = useConnectionStore((s) => s.unsyncedCount);
  const forcedOffline = useConnectionStore((s) => s.forcedOffline);
  const setForcedOffline = useConnectionStore((s) => s.setForcedOffline);
  const [label, setLabel] = useState(null);
  const [busy, setBusy] = useState(false);

  const refresh = async () => { try { setLabel(await deviceLabel()); } catch { /* ignore */ } };
  useEffect(() => { refresh(); }, [online, unsynced]);

  return (
    <div className="space-y-4">
      <p className="text-sm text-surface-600">
        Take orders, print KOT/bills over Bluetooth, and settle even when the internet is down.
        Everything saves on this device and syncs automatically when you reconnect. Orders taken
        offline are labelled with this device's letter (for example A-3) and get their real order
        number when they sync, so the day's numbering never jumps.
      </p>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Status" value={online ? 'Online' : 'Offline'} tone={online ? 'green' : 'amber'} />
        <Stat label="Unsynced orders" value={unsynced} tone={unsynced ? 'amber' : 'default'} />
        <Stat label="This device" value={label ?? '—'} tone={label ? 'default' : 'amber'} />
        <Stat label="Saved on" value="This device" />
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button" className={btn} disabled={!online || busy || !unsynced}
          onClick={async () => { setBusy(true); await syncNow(); setBusy(false); refresh(); }}
        >
          Sync now
        </button>
        <button
          type="button" className={btn} disabled={!online || busy}
          onClick={async () => { setBusy(true); await ensureDeviceLabel(); await refresh(); setBusy(false); }}
        >
          Register this device
        </button>
        <button
          type="button" className={btn}
          onClick={() => setForcedOffline(!forcedOffline)}
        >
          {forcedOffline ? 'Go back online' : 'Simulate offline (test)'}
        </button>
      </div>

      <p className="text-xs text-surface-400">
        Reserved numbers are provisioned while you&rsquo;re online so offline orders never collide with
        the cloud. If you run out mid-outage, orders are still saved and get their numbers on sync.
      </p>

      <HubSection />
    </div>
  );
}
