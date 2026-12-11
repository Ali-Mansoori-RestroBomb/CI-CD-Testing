import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getOrderTimeline } from '../../../../../api/purchasingV2.js';
import { fmt } from '../format.js';

const VIA = { whatsapp: 'WhatsApp', email: 'email', manual: 'hand' };
const BILLED = { none: 'Not billed yet', partial: 'Partly billed', invoiced: 'Fully billed' };
const BILL_STATUS = { draft: 'draft', review: 'to review', posted: 'posted', voided: 'voided', failed: 'could not read', extracting: 'reading' };
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function describe(e) {
  switch (e.kind) {
    case 'created': return 'Order created';
    case 'sent': return e.via ? `Sent on ${VIA[e.via] || e.via}` : 'Sent';
    case 'confirmed': return e.expectedDeliveryAt ? `Supplier confirmed, due ${new Date(e.expectedDeliveryAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}` : 'Supplier confirmed';
    case 'received': {
      const what = (e.lines || []).map((l) => `${l.name}: ${fmt(l.arrived)} ${l.unit} arrived${l.damaged ? `, ${fmt(l.damaged)} damaged` : ''}`).join(' · ') || 'Delivery received';
      return e.beforeTracking ? `Received earlier: ${what}` : what;
    }
    case 'payment': return `Paid ${rupees(e.amount)} ${e.mode || ''}`.trim();
    default: return '';
  }
}

/** What happened to a purchase order, in order (spec §5.5 #12). */
export default function PoTimeline({ rid, poId }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    getOrderTimeline(rid, poId)
      .then(({ data: d }) => { if (alive) { setData(d); setError(''); } })
      .catch(() => { if (alive) setError('Could not load the order history'); });
    return () => { alive = false; };
  }, [rid, poId]);

  if (error) return <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>;
  if (!data) return null;
  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-wide text-slate-500">Timeline</p>
        <span className="text-xs text-slate-600">{BILLED[data.invoiceStatus]}</span>
      </div>
      <ol className="mt-2 space-y-2">
        {data.events.map((e, i) => (
          <li key={`${e.kind}-${i}`} className="text-sm">
            <p className="text-xs text-slate-500">{when(e.at)}</p>
            {e.kind === 'bill' ? (
              <Link to={`/inventory/bills?bill=${e.billId}`} className="text-sky-700 underline">
                Bill {e.invoiceNumber || '(no number)'} · {rupees(e.grandTotal)} · {BILL_STATUS[e.status] || e.status}
              </Link>
            ) : <p>{describe(e)}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}
