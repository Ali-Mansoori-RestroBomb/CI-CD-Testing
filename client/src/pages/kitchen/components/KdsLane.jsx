import KdsTicket from './KdsTicket.jsx';

export default function KdsLane({ lane, onAdvance }) {
  return (
    <section className="flex min-w-[16rem] flex-1 flex-col">
      <header className="mb-2 flex items-center justify-between border-b border-gray-200 pb-1">
        <h3 className={`text-sm font-semibold uppercase tracking-wide ${lane.isPrimary ? 'text-primary-700' : 'text-gray-600'}`}>
          {lane.label}
        </h3>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{lane.count}</span>
      </header>
      {lane.tickets.length === 0 ? (
        <p className="mt-4 text-center text-sm text-gray-400">No orders</p>
      ) : (
        <div className="space-y-3">
          {lane.tickets.map((t) => (
            <KdsTicket key={t.id} ticket={t} identifier={lane.identifier} onAdvance={onAdvance} />
          ))}
        </div>
      )}
    </section>
  );
}
