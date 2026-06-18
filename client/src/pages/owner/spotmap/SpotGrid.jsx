// client/src/pages/owner/spotmap/SpotGrid.jsx
import { statusColor } from './useSpotMapData.js';
import { PlusIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;
const KEY = ['free', 'preparing', 'ready', 'pending_bill', 'takeaway'];

export default function SpotGrid({ tables, counterOrders, onTapSpot, onNewTakeaway, onTapToken }) {
  return (
    <div>
      {/* always-visible colour key */}
      <div className="flex gap-3 flex-wrap items-center bg-white border border-gray-200 rounded-lg px-3 py-2 mb-3 text-xs font-bold">
        <span className="text-gray-500">KEY:</span>
        {KEY.map((s) => { const c = statusColor(s); return (
          <span key={s} className="flex items-center gap-1"><span className="w-3 h-3 rounded-sm" style={{ background: c.dot }} /> {c.label}</span>
        ); })}
      </div>

      <div className="grid grid-cols-4 gap-2.5">
        {tables.map((t) => { const c = statusColor(t.status); const occupied = t.status && t.status !== 'free'; return (
          <button key={t.tableId} onClick={() => onTapSpot(t)} className="text-left rounded-xl bg-white border-2 p-3 min-h-[84px]" style={{ borderColor: '#e5e7eb', borderTopWidth: 7, borderTopColor: c.border, background: c.tint }}>
            <div className="text-[22px] font-black text-gray-900">{t.tableNumber}</div>
            <div className="text-xs font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
            {occupied && (t.runningTotal != null) && <div className="text-xs text-gray-600 mt-0.5">{rupee(t.runningTotal)}</div>}
            {occupied && t.customerName && <div className="text-[11px] text-gray-400">{t.customerName}</div>}
          </button>
        ); })}
      </div>

      {/* takeaway / token lane */}
      <div className="mt-3.5 rounded-xl bg-orange-50 border-2 border-dashed border-orange-300 p-2.5">
        <div className="text-xs font-extrabold text-orange-700 tracking-wide">TAKEAWAY / TOKENS</div>
        <div className="flex gap-2 mt-2 flex-wrap">
          {counterOrders.map((o) => { const c = statusColor(o.status); return (
            <button key={o._id} onClick={() => onTapToken(o)} className="rounded-lg px-3 py-2 min-w-[70px] text-center border-2" style={{ borderColor: c.border, background: c.tint }}>
              <div className="text-[11px]" style={{ color: c.text }}>TOKEN</div>
              <div className="text-xl font-black">{o.tokenNumber ? `T-${o.tokenNumber}` : o.orderNumber}</div>
              <div className="text-[11px] font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
            </button>
          ); })}
          <button onClick={onNewTakeaway} className="rounded-lg px-3 py-2 min-w-[70px] bg-green-600 text-white flex flex-col items-center justify-center font-extrabold">
            <PlusIcon className="w-6 h-6" /><span className="text-[11px]">NEW</span>
          </button>
        </div>
      </div>
    </div>
  );
}
