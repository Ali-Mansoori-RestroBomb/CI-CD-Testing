export default function StockBadge({ menuItemId, stockMap }) {
  const info = stockMap[menuItemId];
  if (!info || info.stockRemaining == null) return null;
  if (info.stockRemaining <= 0) return <span className="ml-1 inline-block rounded bg-red-100 px-1 text-[10px] font-bold text-red-700">SOLD OUT</span>;
  if (info.stockRemaining < 5) return <span className="ml-1 inline-block rounded bg-amber-100 px-1 text-[10px] font-bold text-amber-700">{info.stockRemaining} left</span>;
  return null;
}
