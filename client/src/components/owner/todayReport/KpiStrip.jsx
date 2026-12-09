/**
 * KPI strip for Today's Report — restro layout.
 * 5 tiles: Revenue, Orders, AOV, Covers, Cancelled.
 * Each tile is the minimum operational metric owners scan every 15 minutes.
 */

const formatMoney = (n) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN')}`);
const formatInt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));

function Tile({ label, value, hint, tone = 'default' }) {
  const toneClasses =
    tone === 'danger'
      ? 'border-rose-200 bg-rose-50/60'
      : 'border-gray-100 bg-white';
  // Premium soft shadow on mobile; default tiles drop the border, danger keeps its rose ring.
  const premiumMobile =
    tone === 'danger'
      ? 'max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]'
      : 'max-md:border-0 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]';
  const valueTone = tone === 'danger' ? 'text-rose-700' : 'text-gray-900';
  return (
    <div className={`rounded-2xl border ${toneClasses} p-4 shadow-card max-md:p-3 ${premiumMobile}`}>
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500 max-md:text-[10px]">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums tracking-tight break-words max-md:text-[19px] ${valueTone}`}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-gray-500 max-md:text-[11px]">{hint}</p>}
    </div>
  );
}

export default function KpiStrip({ totals, labels, isLive = true }) {
  const t = totals || {};
  const aovLabel = labels?.aov || 'AOV';
  const aov = t.orders ? t.revenue / t.orders : 0;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      <Tile label="Revenue" value={formatMoney(t.revenue || 0)} hint={isLive ? 'Incl. in-flight orders' : undefined} />
      <Tile label="Orders" value={formatInt(t.orders || 0)} />
      <Tile label={aovLabel} value={t.orders ? formatMoney(Math.round(aov)) : '—'} />
      <Tile
        label="Covers"
        value={t.coversEstimate ? formatInt(t.coversEstimate) : '—'}
        hint={t.coversEstimate ? 'Party size sum' : 'No dine-in sessions'}
      />
      <Tile
        label="Cancelled"
        value={formatInt(t.cancelled || 0)}
        hint={t.cancelledAmount ? `${formatMoney(t.cancelledAmount)} voided` : (isLive ? 'None today' : 'None')}
        tone={t.cancelled > 0 ? 'danger' : 'default'}
      />
    </div>
  );
}
