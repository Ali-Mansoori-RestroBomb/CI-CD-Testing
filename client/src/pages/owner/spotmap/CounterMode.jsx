// client/src/pages/owner/spotmap/CounterMode.jsx
import { statusColor } from './useSpotMapData.js';
import ItemGridCart from './ItemGridCart.jsx';

export default function CounterMode({ restaurantId, menu, favorites, counterOrders, onPunched }) {
  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center gap-2 p-2.5 bg-white border-b border-gray-200 overflow-x-auto">
        <span className="text-[11px] font-extrabold text-gray-500 whitespace-nowrap">LIVE TOKENS</span>
        {counterOrders.map((o) => { const c = statusColor(o.status); return (
          <div key={o._id} className="rounded-lg px-2.5 py-1.5 min-w-[58px] text-center border-2" style={{ borderColor: c.border, background: c.tint }}>
            <div className="text-base font-black">{o.tokenNumber ? `T-${o.tokenNumber}` : o.orderNumber}</div>
            <div className="text-[10px] font-bold" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
          </div>
        ); })}
        {counterOrders.length === 0 && <span className="text-xs text-gray-400">none yet</span>}
      </div>
      <div className="flex-1 min-h-0">
        <ItemGridCart restaurantId={restaurantId} menu={menu} favorites={favorites} target={{ counter: true, isTakeaway: true }} onPunched={onPunched} />
      </div>
    </div>
  );
}
