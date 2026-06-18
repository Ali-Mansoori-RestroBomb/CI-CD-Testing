import { statusColor } from './useSpotMapData.js';
import { PlusIcon, ReceiptIcon } from './spotIcons.jsx';

const rupee = (n) => `₹${Math.round(Number(n) || 0)}`;

export default function RunningOrderSheet({ table, onAddItems, onBill, onClose }) {
  const c = statusColor(table.status);
  return (
    <div className="fixed inset-0 z-40 flex items-end sm:items-center sm:justify-center bg-black/30" onClick={onClose}>
      <div className="bg-white w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4" style={{ background: c.tint }}>
          <div>
            <div className="text-2xl font-black">Spot {table.tableNumber}</div>
            {table.customerName && <div className="text-xs text-gray-500">{table.customerName}</div>}
          </div>
          <div className="text-white font-extrabold text-xs px-3 py-1.5 rounded-full" style={{ background: c.border }}>{c.label.toUpperCase()}</div>
        </div>
        <div className="px-4 py-3 flex justify-between text-lg font-black"><span>Running total</span><span>{rupee(table.runningTotal)}</span></div>
        <div className="flex gap-2 p-3 border-t border-gray-100">
          <button onClick={onAddItems} className="flex-[2] flex items-center justify-center gap-2 bg-blue-600 text-white rounded-xl py-4 text-base font-extrabold"><PlusIcon className="w-5 h-5" /> Add items</button>
          <button onClick={onBill} className="flex-1 flex flex-col items-center gap-1 bg-gray-100 rounded-xl py-3 text-sm font-extrabold"><ReceiptIcon className="w-5 h-5" /> Bill</button>
        </div>
      </div>
    </div>
  );
}
