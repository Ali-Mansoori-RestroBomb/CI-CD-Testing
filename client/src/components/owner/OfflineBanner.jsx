import { useConnectionStore } from '../../store/connectionStore.js';

/** Sticky full-width banner shown whenever the app is offline. */
export default function OfflineBanner() {
  const online = useConnectionStore((s) => s.online);
  const unsynced = useConnectionStore((s) => s.unsyncedCount);
  if (online) return null;
  return (
    <div className="sticky top-0 z-[60] flex items-center justify-center gap-2 bg-amber-500 px-4 py-1.5 text-center text-xs font-semibold text-white sm:text-sm">
      <span className="inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-white" />
      Offline — saving on this device{unsynced ? ` · ${unsynced} unsynced` : ''}. It&rsquo;ll sync when you&rsquo;re back online.
    </div>
  );
}
