import { useMemo, useState } from 'react';
import Alert from '../../../components/ui/Alert.jsx';
import { buildBoard } from './boardModel.js';
import useUnifiedKds from './useUnifiedKds.js';
import TicketCard from './TicketCard.jsx';
import ReadyStrip from './ReadyStrip.jsx';
import BatchStrip from './BatchStrip.jsx';

export default function UnifiedBoard({
  orders, restaurantId, settings, railMode = false, autoFireBufferMinutes = 3,
  fetchOrders, updateStatus, readOnly = false, onReadOnlyTap, loading, error,
}) {
  const [station, setStation] = useState('All');
  const board = useMemo(
    () => buildBoard(orders, { settings, station, railMode, autoFireBufferMinutes }),
    [orders, settings, station, railMode, autoFireBufferMinutes],
  );
  const kds = useUnifiedKds({ restaurantId, fetchOrders, station });
  const guard = (fn) => (...args) => (readOnly ? onReadOnlyTap?.() : fn(...args));

  return (
    <div className="p-3">
      {error && <Alert variant="error" className="mb-3">{error}</Alert>}
      {board.stations.length > 0 && (
        <div className="mb-3 flex gap-2" role="tablist">
          {['All', ...board.stations].map((s) => (
            <button key={s} type="button" role="tab" aria-selected={station === s} onClick={() => setStation(s)}
              className={`min-h-[56px] rounded-lg px-5 font-semibold focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400 ${station === s ? 'bg-gray-900 text-white' : 'bg-gray-100 text-gray-800'}`}>
              {s}
            </button>
          ))}
        </div>
      )}
      <ReadyStrip orders={board.ready} serveStep={settings?.serveStep === true}
        onServed={guard((o) => updateStatus(o._id, 'served', o.version))}
        undoable={(id) => !!kds.undo[id]}
        onUndo={guard((id) => kds.undoTap(id))} />
      <BatchStrip rows={board.batch} onMake={guard((entries) => kds.doneMany(entries))} />
      {!loading && board.cards.length === 0 && (
        <p className="py-16 text-center text-lg text-gray-400">Nothing to make</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {board.cards.map((card) => (
          <TicketCard
            key={card.order._id}
            card={card}
            pending={!!kds.pending[card.order._id]}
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
