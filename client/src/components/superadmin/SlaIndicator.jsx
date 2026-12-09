const COLORS = {
  green: 'bg-emerald-500/10 text-emerald-600',
  yellow: 'bg-amber-500/10 text-amber-600',
  red: 'bg-red-500/10 text-red-600',
  done: 'bg-gray-100 text-gray-400',
};

export default function SlaIndicator({ sla }) {
  if (!sla) return null;
  const worst = sla.resolution.status === 'red' || sla.firstResponse.status === 'red'
    ? 'red'
    : sla.resolution.status === 'yellow' || sla.firstResponse.status === 'yellow'
      ? 'yellow'
      : sla.resolution.status === 'done' && sla.firstResponse.status === 'done'
        ? 'done'
        : 'green';

  const label = worst === 'done'
    ? 'Resolved'
    : worst === 'red'
      ? 'SLA breached'
      : worst === 'yellow'
        ? 'SLA at risk'
        : 'Within SLA';

  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${COLORS[worst]}`}>
      {worst !== 'done' && (
        <span className={`mr-1 h-1.5 w-1.5 rounded-full ${
          worst === 'red' ? 'bg-red-500' : worst === 'yellow' ? 'bg-amber-500' : 'bg-emerald-500'
        }`} />
      )}
      {label}
    </span>
  );
}
