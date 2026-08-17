// client/src/pages/owner/spotmap/FlashHome.jsx
//
// Flash POS home — what Fast POS renders when settings.fastOrderMode === 'takeaway'.
// There is no spot grid because there are no tables; the counter works two lanes:
//
//   OPEN TABS      unpaid tokens — tap to add a round, label, void or settle
//   PAID · WAITING paid, not yet collected — tap to reprint or mark collected
//
// Built responsive from the start (this screen has no legacy desktop markup to
// preserve) in the language of the approved Fast POS mobile premium redesign:
// warm canvas, white cards with soft layered shadows, tabular tight numerals,
// ≥44px targets, calm press motion, inline SVG only — never emoji.
import { splitFlashLanes } from './flashLanes.js';
import { elapsedLabel, isOverdue, intakeChannel } from './useSpotMapData.js';

const CARD =
  'relative flex flex-col items-start rounded-2xl bg-white p-3 text-left ' +
  'shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)] ' +
  'transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 ' +
  'min-h-[92px] cursor-pointer';

const LANE_HEADER =
  'sticky top-0 z-10 -mx-1 mb-1.5 bg-[#f6f6f4]/90 px-1 py-1 text-xs font-bold uppercase ' +
  'tracking-wide text-slate-500 backdrop-blur';

const GRID = 'grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4';

/** Kitchen state of a paid token — colour AND words, never colour alone. */
function paidState(status) {
  if (status === 'ready') return { label: 'READY', color: '#2563eb' };
  return { label: 'MAKING', color: '#d97706' };
}

function ElapsedPill({ startedAt, now, overdue }) {
  if (!startedAt) return null;
  return (
    <span
      className={`pointer-events-none absolute bottom-1.5 right-1.5 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none tabular-nums ${
        overdue ? 'bg-red-600 text-white' : 'border border-slate-200 bg-white/90 text-slate-500'
      }`}
    >
      {elapsedLabel(startedAt, now)}
    </span>
  );
}

function NewOrderButton({ onNew }) {
  return (
    <button
      type="button"
      onClick={onNew}
      className="min-h-[52px] w-full rounded-2xl bg-gradient-to-b from-blue-600 to-blue-700 px-6 py-3.5 text-base font-extrabold text-white shadow-md transition hover:from-blue-700 hover:to-blue-800 active:scale-[0.99] motion-reduce:transition-none"
    >
      + New order
    </button>
  );
}

export default function FlashHome({
  orders,
  now,
  tableLimitMin = 30,
  prepBufferMin = 5,
  onNew,
  onOpenTab,
  onOpenPaid,
  deliveryTiles = null,
  deliveryCount = 0,
}) {
  const { openTabs, paidWaiting } = splitFlashLanes(orders);
  const nothingLive = openTabs.length === 0 && paidWaiting.length === 0 && deliveryCount === 0;

  if (nothingLive) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-5 p-8">
        <div className="text-center">
          <div className="text-lg font-black text-slate-900">Flash POS</div>
          <div className="mt-1 text-sm text-slate-500">Every order gets a token — pay now, or keep an open tab.</div>
        </div>
        <div className="w-full max-w-xs">
          <NewOrderButton onNew={onNew} />
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Pinned at the TOP: the /pos floating tab bar already owns the bottom edge. */}
      <div className="shrink-0 p-3">
        <NewOrderButton onNew={onNew} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto bg-[#f6f6f4] p-3">
        {openTabs.length > 0 && (
          <section className="mb-4">
            <p className={LANE_HEADER}>Open tabs · {openTabs.length}</p>
            <div className={GRID}>
              {openTabs.map((o) => {
                const startedAt = o.createdAt ? new Date(o.createdAt).getTime() : null;
                const overdue = startedAt ? isOverdue(startedAt, now, o.prepMinutes, tableLimitMin, prepBufferMin) : false;
                const channel = intakeChannel(o.intake);
                const rounds = Number(o.roundSeq) || 1;
                return (
                  <button
                    key={o._id}
                    type="button"
                    onClick={() => onOpenTab(o)}
                    aria-label={`Open token ${o.tokenNumber ?? o.orderNumber} — tap to add items or settle`}
                    className={`${CARD} ${overdue ? 'snake-border border border-red-400' : ''}`}
                  >
                    <span className="flex w-full items-start justify-between gap-1">
                      <span className="text-2xl font-black tabular-nums tracking-tight text-slate-900">
                        {o.tokenNumber ? `#${o.tokenNumber}` : o.orderNumber}
                      </span>
                      {rounds > 1 && (
                        <span className="rounded-full bg-slate-900 px-1.5 py-0.5 text-[10px] font-black leading-none text-white">
                          R{rounds}
                        </span>
                      )}
                    </span>
                    {channel && (
                      <span
                        className="mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-wide"
                        style={{ background: channel.bg, color: channel.fg, border: `1px solid ${channel.border}` }}
                      >
                        {channel.label}
                      </span>
                    )}
                    <span className="w-full truncate text-xs text-slate-600">{o.customerName || 'Walk-in'}</span>
                    <span className="mt-1 text-sm font-bold tabular-nums text-slate-800">
                      ₹{Number(o.total ?? 0).toFixed(0)}
                    </span>
                    <ElapsedPill startedAt={startedAt} now={now} overdue={overdue} />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {paidWaiting.length > 0 && (
          <section className="mb-4">
            <p className={LANE_HEADER}>Paid · waiting · {paidWaiting.length}</p>
            <div className={GRID}>
              {paidWaiting.map((o) => {
                const startedAt = o.createdAt ? new Date(o.createdAt).getTime() : null;
                const state = paidState(o.status);
                return (
                  <button
                    key={o._id}
                    type="button"
                    onClick={() => onOpenPaid(o)}
                    aria-label={`Paid token ${o.tokenNumber ?? o.orderNumber} — ${state.label.toLowerCase()}`}
                    className={CARD}
                    style={{ boxShadow: `inset 3px 0 0 ${state.color}, 0 1px 2px rgba(12,10,9,0.05), 0 10px 22px -16px rgba(12,10,9,0.35)` }}
                  >
                    <span className="text-2xl font-black tabular-nums tracking-tight text-slate-900">
                      {o.tokenNumber ? `#${o.tokenNumber}` : o.orderNumber}
                    </span>
                    <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wide" style={{ color: state.color }}>
                      <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: state.color }} aria-hidden="true" />
                      {state.label}
                    </span>
                    <span className="w-full truncate text-xs text-slate-600">{o.customerName || 'Walk-in'}</span>
                    <ElapsedPill startedAt={startedAt} now={now} overdue={false} />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {deliveryCount > 0 && deliveryTiles && (
          <section>
            <p className={`${LANE_HEADER} text-blue-600`}>Delivery · {deliveryCount}</p>
            {deliveryTiles}
          </section>
        )}
      </div>
    </div>
  );
}
