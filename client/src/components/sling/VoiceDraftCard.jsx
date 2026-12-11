// client/src/components/sling/VoiceDraftCard.jsx
// The order being taken by voice, on every device this person is signed in on. Read-only:
// the order is changed by speaking, and it stays out of the way of the screen beneath.
import { useEffect } from 'react';
import { useVoiceDraftStore } from '../../store/voiceDraftStore.js';
import { refreshDraft } from '../../pages/owner/voice/serverDraft.js';

const POLL_MS = 4000;

export default function VoiceDraftCard({ restaurantId }) {
  const draft = useVoiceDraftStore((s) => s.draft);

  useEffect(() => {
    if (!restaurantId) return undefined;
    const load = () => { if (document.visibilityState === 'visible') refreshDraft(restaurantId); };
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [restaurantId]);

  if (!draft) return null;
  const count = draft.lines.reduce((sum, l) => sum + l.qty, 0);
  return (
    <div
      role="status"
      aria-label={`Voice order, table ${draft.tableNumber}`}
      className="pointer-events-none fixed left-4 top-20 z-30 w-56 rounded-xl border border-gray-200 bg-white p-3 text-sm shadow-lg"
    >
      <div className="flex items-center justify-between font-semibold text-gray-800">
        <span>Table {draft.tableNumber}</span>
        <span className="text-xs font-medium text-gray-500">{count} item{count === 1 ? '' : 's'}</span>
      </div>
      {draft.lines.length ? (
        <ul className="mt-2 space-y-1 text-gray-700">
          {draft.lines.map((l) => (
            <li key={l.lineId} className="flex gap-2">
              <span className="font-medium">{l.qty}</span>
              <span className="min-w-0 break-words">{l.name}{l.variantLabel ? ` (${l.variantLabel})` : ''}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-gray-500">Boliye, kya order hai?</p>
      )}
    </div>
  );
}
