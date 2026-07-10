import Button from '../../../components/ui/Button.jsx';
import { getNextStatus } from '../kitchenUtils.js';

const SLA_BORDER = { green: 'border-green-300', amber: 'border-amber-400', red: 'border-red-500' };
const SLA_TEXT = { green: 'text-green-700', amber: 'text-amber-700', red: 'text-red-600' };
const ACTION_LABEL = { preparing: 'Start', ready: 'Ready', served: 'Serve', out_for_delivery: 'Out', delivered: 'Done' };

/** Predicted finish time, shown only when the server returned a prediction (Smart mode). */
function EtaBadge({ ticket }) {
  if (ticket.etaSource !== 'predicted') return null;
  const cls = SLA_TEXT[ticket.sla] || 'text-gray-600';
  const label = ticket.remainingMin > 0 ? `~${ticket.remainingMin}m left` : 'due now';
  const isEstimate = ticket.etaConfidence === 'low' || ticket.etaConfidence === 'insufficient_data';
  return (
    <span className={`text-sm font-bold ${cls}`}>
      {label}
      {isEstimate && <span className="font-normal text-gray-400"> · est</span>}
    </span>
  );
}

function ticketIdLabel(ticket, identifier) {
  if (identifier === 'token') {
    return ticket.tokenNumber != null ? `#${ticket.tokenNumber}` : (ticket.orderNumber || '—');
  }
  if (identifier === 'table' || identifier === 'room') {
    return ticket.tableNumber != null ? `T${ticket.tableNumber}` : (ticket.orderNumber || '—');
  }
  return ticket.orderNumber || '—';
}

export default function KdsTicket({ ticket, identifier, onAdvance }) {
  const next = getNextStatus(ticket.status, ticket.orderType);
  const border = SLA_BORDER[ticket.sla] || 'border-gray-200';
  return (
    <div className={`rounded-xl border-2 ${ticket.isNext ? 'border-primary-500 shadow-md' : border} bg-white p-3 shadow-sm`}>
      {(ticket.isNext || ticket.batchLabel || (ticket.queueRank && ticket.queueRank >= 2)) && (
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {ticket.isNext && (
            <span className="rounded-md bg-primary-600 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white">
              Make next
            </span>
          )}
          {!ticket.isNext && ticket.queueRank >= 2 && (
            <span className="rounded-md border border-gray-200 bg-gray-50 px-2 py-0.5 text-[10px] font-bold text-gray-500">
              #{ticket.queueRank}
            </span>
          )}
          {ticket.batchLabel && (
            <span className="rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[10px] font-bold text-violet-700">
              {ticket.batchLabel}
            </span>
          )}
        </div>
      )}
      <div className="mb-1 flex items-start justify-between">
        <span className="text-xl font-bold text-gray-900">{ticketIdLabel(ticket, identifier)}</span>
        <div className="flex flex-col items-end leading-tight">
          <EtaBadge ticket={ticket} />
          <span className="text-xs font-medium text-gray-500">
            {ticket.elapsedMin}m{ticket.etaSource === 'predicted' ? ' in' : ''}
          </span>
        </div>
      </div>
      <ul className="mb-3 space-y-0.5 text-sm text-gray-700">
        {(ticket.items || []).slice(0, 6).map((it, i) => (
          <li key={i}>×{it.quantity} {it.name}</li>
        ))}
        {(ticket.items || []).length > 6 && (
          <li className="text-xs text-gray-400">+{ticket.items.length - 6} more</li>
        )}
      </ul>
      {next && (
        <Button size="sm" className="w-full" onClick={() => onAdvance(ticket.id, next)}>
          {ACTION_LABEL[next] || next}
        </Button>
      )}
    </div>
  );
}
