import useAudioUnlock from '../../hooks/useAudioUnlock.js';

/**
 * `inline`: render in the page flow (full width) instead of floating in the
 * bottom-right corner. The unified kitchen board uses it — floating, it sat on top
 * of whichever ticket landed in that corner, so on a two-column TV the last order's
 * buttons could not be tapped until someone pressed Enable.
 */
export default function AudioUnlockBanner({ inline = false }) {
  const { unlocked, unlock } = useAudioUnlock();
  if (unlocked) return null;
  if (inline) {
    return (
      <div data-testid="audio-unlock-inline" className="mb-3 flex items-center justify-between gap-3 rounded-lg border border-yellow-300 bg-yellow-50 px-4 py-2">
        <p className="text-sm text-yellow-900">Turn on new-order sound alerts.</p>
        <button type="button" onClick={unlock} className="min-h-[56px] rounded-lg bg-yellow-600 px-5 font-semibold text-white">Enable</button>
      </div>
    );
  }
  // Clears the owner Help launcher (SupportChatWidget): on phones that sits above the
  // bottom bar at 4.75rem + safe area, so this goes higher there; md+ keeps bottom-20.
  return (
    <div className="fixed bottom-[calc(8.5rem+env(safe-area-inset-bottom))] md:bottom-20 right-4 z-50 rounded-lg bg-yellow-50 border border-yellow-300 p-3 shadow-lg">
      <p className="text-sm text-yellow-900 mb-2">Click to enable new-order sound alerts.</p>
      <button onClick={unlock} className="px-3 py-1 bg-yellow-600 text-white rounded">Enable</button>
    </div>
  );
}
