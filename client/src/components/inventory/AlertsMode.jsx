import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import Card from '../ui/Card.jsx';
import Button from '../ui/Button.jsx';

function daysUntil(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const diff = d.getTime() - Date.now();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

function Section({ title, tone, emptyText, children }) {
  const bar =
    tone === 'red'
      ? 'border-red-200'
      : tone === 'amber'
        ? 'border-amber-200'
        : 'border-gray-200';
  return (
    <Card padding="none" className={`border ${bar}`}>
      <div className="border-b border-gray-100 px-4 py-3">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      </div>
      {children || <div className="px-4 py-6 text-sm text-gray-400">{emptyText}</div>}
    </Card>
  );
}

function BelowParRow({ row }) {
  const deficit = Math.max(0, (row.minimumStock || 0) - (row.currentStock || 0));
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-gray-900">{row.name}</div>
        <div className="text-xs text-gray-500">
          {row.currentStock || 0} / {row.minimumStock || 0} {row.unit}
          {deficit > 0 && (
            <span className="ml-2 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-700">
              short {deficit} {row.unit}
            </span>
          )}
        </div>
      </div>
      <Link
        to="/inventory?legacy=true&tab=daily-stock"
        className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
      >
        Create PO
      </Link>
    </li>
  );
}

function ExpiringRow({ row }) {
  const dleft = daysUntil(row.expiryDate);
  const tone = dleft != null && dleft <= 1 ? 'text-red-700 bg-red-50' : 'text-amber-700 bg-amber-50';
  return (
    <li className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-gray-900">{row.name}</div>
        <div className="text-xs text-gray-500">
          {row.currentStock || 0} {row.unit}
          {dleft != null && (
            <span className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>
              {dleft <= 0 ? 'expired' : `${dleft}d left`}
            </span>
          )}
        </div>
      </div>
      <Link
        to="/offers"
        className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
      >
        Run offer
      </Link>
    </li>
  );
}

export default function AlertsMode({ rows }) {
  const belowPar = useMemo(
    () =>
      (rows || []).filter(
        (r) => (r.minimumStock || 0) > 0 && (r.currentStock || 0) < r.minimumStock
      ),
    [rows]
  );

  const expiring = useMemo(() => {
    return (rows || []).filter((r) => {
      const d = daysUntil(r.expiryDate);
      return d !== null && d <= 3;
    });
  }, [rows]);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Section
        title={`Below par (${belowPar.length})`}
        tone={belowPar.length ? 'red' : 'gray'}
        emptyText="Nothing below minimum stock."
      >
        {belowPar.length > 0 && (
          <ul className="divide-y divide-gray-100">
            {belowPar.map((r) => (
              <BelowParRow key={r._id} row={r} />
            ))}
          </ul>
        )}
      </Section>

      <Section
        title={`Expiring ≤ 3 days (${expiring.length})`}
        tone={expiring.length ? 'amber' : 'gray'}
        emptyText="No ingredients expiring soon."
      >
        {expiring.length > 0 && (
          <ul className="divide-y divide-gray-100">
            {expiring.map((r) => (
              <ExpiringRow key={r._id} row={r} />
            ))}
          </ul>
        )}
      </Section>

      <div className="md:col-span-2 text-xs text-gray-500">
        Need deeper drill-down?{' '}
        <Link to="/inventory?legacy=true" className="font-medium text-primary-600 hover:underline">
          Open legacy alerts page →
        </Link>
      </div>
    </div>
  );
}
