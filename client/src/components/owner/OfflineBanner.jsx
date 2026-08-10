import { useConnectionStore } from '../../store/connectionStore.js';

/**
 * Connection state, and anything the device could not send.
 *
 * The stuck row matters as much as the offline one: an op we have stopped
 * retrying used to leave no trace at all once the device was back online, so a
 * spot it had frozen looked like an unexplainable fault. Whoever is standing at
 * the counter should be able to see that this device is holding something.
 */
export default function OfflineBanner() {
  const online = useConnectionStore((s) => s.online);
  const unsynced = useConnectionStore((s) => s.unsyncedCount);
  const stuck = useConnectionStore((s) => s.stuckCount);

  if (online && !stuck) return null;

  if (!online) {
    return (
      <div className="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-center text-xs font-semibold text-white sm:text-sm">
        <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-white" />
        Offline — saving on this device{unsynced ? ` · ${unsynced} unsynced` : ''}. It&rsquo;ll sync when you&rsquo;re back online.
      </div>
    );
  }

  return (
    <div className="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-danger-600 px-4 py-1.5 text-center text-xs font-semibold text-white sm:text-sm">
      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 9v4M12 17h.01" />
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      </svg>
      {stuck === 1 ? '1 action on this device could not be saved' : `${stuck} actions on this device could not be saved`} — show this to support.
    </div>
  );
}
