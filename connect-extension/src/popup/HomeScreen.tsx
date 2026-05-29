import type { SyncStatus } from '../shared/types';

function relative(ts: number | null): string {
  if (!ts) return 'never';
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} h ago`;
}

export default function HomeScreen({
  status, onSyncNow, onDisconnect,
}: {
  status: SyncStatus;
  onSyncNow: () => void;
  onDisconnect: () => void;
}) {
  return (
    <div style={{ padding: 16, width: 320, fontFamily: 'system-ui' }}>
      <h1 style={{ fontSize: 18, fontWeight: 600 }}>Connected</h1>
      <p style={{ fontSize: 13, color: '#475569', marginTop: 4 }}>Last synced: {relative(status.lastSyncedAt)}</p>
      {status.lastResult?.ok === false && (
        <p role="alert" style={{ color: '#b45309', fontSize: 12, marginTop: 8 }}>
          We couldn't sync automatically last time. Open Restrobomb to upload your file instead.
        </p>
      )}
      <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
        <button onClick={onSyncNow}>Sync now</button>
        <button onClick={onDisconnect}>Disconnect</button>
      </div>
    </div>
  );
}
