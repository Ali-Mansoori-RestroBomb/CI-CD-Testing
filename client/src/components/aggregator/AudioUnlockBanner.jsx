import useAudioUnlock from '../../hooks/useAudioUnlock.js';

export default function AudioUnlockBanner() {
  const { unlocked, unlock } = useAudioUnlock();
  if (unlocked) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 rounded-lg bg-yellow-50 border border-yellow-300 p-3 shadow-lg">
      <p className="text-sm text-yellow-900 mb-2">Click to enable new-order sound alerts.</p>
      <button onClick={unlock} className="px-3 py-1 bg-yellow-600 text-white rounded">Enable</button>
    </div>
  );
}
