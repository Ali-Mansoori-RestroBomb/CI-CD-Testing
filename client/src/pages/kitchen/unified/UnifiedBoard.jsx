import { useEffect, useMemo, useRef, useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { buildBoard } from './boardModel.js';
import useUnifiedKds from './useUnifiedKds.js';
import TicketCard from './TicketCard.jsx';
import ReadyStrip from './ReadyStrip.jsx';
import BatchStrip from './BatchStrip.jsx';
import useBoardFocus from './useBoardFocus.js';
import { boardTracker } from './kdsHealth.js';

export const CLOCK_MS = 15000;

export default function UnifiedBoard({
  orders, restaurantId, settings, railMode = false, autoFireBufferMinutes = 3,
  fetchOrders, updateStatus, readOnly = false, onReadOnlyTap, loading, error, isScreen = false,
}) {
  const [station, setStation] = useState('All');
  // The board's own clock: re-runs buildBoard every CLOCK_MS so a ready order
  // leaves the strip readyClearMinutes after readyAt without waiting for a
  // fetch (sockets only fire on change — a quiet kitchen never refetches).
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(id);
  }, []);
  const board = useMemo(
    () => buildBoard(orders, { settings, station, railMode, autoFireBufferMinutes, now }),
    [orders, settings, station, railMode, autoFireBufferMinutes, now],
  );
  // `orders` is handed to the hook only so it can prune stale errors/undo
  // offers for ids that have left the board (fix round 1 item 6) — it never
  // drives a fetch itself.
  const kds = useUnifiedKds({ restaurantId, fetchOrders, station, orders });
  const boardRef = useRef(null);
  useBoardFocus(boardRef, board.cards.map((c) => String(c.order._id)), { isScreen });
  const guard = (fn) => (...args) => (readOnly ? onReadOnlyTap?.() : fn(...args));

  return (
    <div className="p-3" ref={boardRef}>
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      {board.stations.length > 0 && (
        <div className="mb-3 flex gap-2" role="tablist">
          {['All', ...board.stations].map((s) => (
            <button key={s} type="button" role="tab" data-kds-nav={`tab:${s}`} aria-selected={station === s} onClick={() => setStation(s)}
              className={`min-h-[56px] rounded-lg px-5 font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 ${station === s ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-800'}`}>
              {s}
            </button>
          ))}
        </div>
      )}
      {/* Fix round 1 item 2: Served now runs through the board hook's own
          `serve`, which carries per-order pending + error, instead of
          `updateStatus` (whose errors land on the page banner). */}
      <ReadyStrip orders={board.ready} serveStep={settings?.serveStep === true}
        onServed={guard((o) => kds.serve(o))}
        undoable={(id) => !!kds.undo[id]}
        onUndo={guard((id) => kds.undoTap(id))}
        error={(id) => kds.errors[id]}
        servePending={(id) => !!kds.pending[id]}
        tracker={boardTracker} isScreen={isScreen} />
      {/* Both strips are always rendered (Make together whenever batching is
          on), each a fixed-height single row, so cards never shift down or up
          under an air-mouse pointer as orders enter and leave the strips. */}
      {settings?.batchSameItems === true && (
        <BatchStrip rows={board.batch} onMake={guard((entries, key) => kds.doneMany(entries, key))}
          pending={(key) => !!kds.batchPending[key]}
          tracker={boardTracker} isScreen={isScreen} />
      )}
      {!loading && board.cards.length === 0 && (
        <p className="py-16 text-center text-lg text-gray-400">Nothing to make</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {board.cards.map((card) => (
          <TicketCard
            key={card.order._id}
            card={card}
            tracker={boardTracker}
            isScreen={isScreen}
            pending={kds.pending[card.order._id]}
            error={kds.errors[card.order._id]}
            undoable={!!kds.undo[card.order._id]}
            onTapRow={guard((index) => kds.done(card.order, [index]))}
            onAllDone={guard(() => kds.done(card.order, 'all'))}
            onUndo={guard(() => kds.undoTap(card.order._id))}
          />
        ))}
      </div>
    </div>
  );
}
