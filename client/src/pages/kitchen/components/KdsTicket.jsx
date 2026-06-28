import Button from '../../../components/ui/Button.jsx';
import { getNextStatus } from '../kitchenUtils.js';

const SLA_BORDER = { green: 'border-green-300', amber: 'border-amber-400', red: 'border-red-500' };
const ACTION_LABEL = { preparing: 'Start', ready: 'Ready', served: 'Serve', out_for_delivery: 'Out', delivered: 'Done' };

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
    <div className={`rounded-xl border-2 ${border} bg-white p-3 shadow-sm`}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-xl font-bold text-gray-900">{ticketIdLabel(ticket, identifier)}</span>
        <span className="text-xs font-medium text-gray-500">{ticket.elapsedMin}m</span>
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
