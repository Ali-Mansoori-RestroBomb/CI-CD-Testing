import { useState } from 'react';
import KdsLane from './components/KdsLane.jsx';
import Alert from '../../components/ui/Alert.jsx';

export default function KdsBoard({ plan, loading, error, onAdvance, labels }) {
  const [focus, setFocus] = useState('all');

  if (error) return <Alert variant="error" className="mb-6">{error}</Alert>;
  if (loading && !plan) return <p className="py-20 text-center text-gray-400">Loading board…</p>;
  if (!plan) return null;

  const lanes = focus === 'all' ? plan.lanes : plan.lanes.filter((l) => l.key === focus);
  const totalTickets = plan.lanes.reduce((sum, l) => sum + l.count, 0);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold text-gray-900">{labels?.kitchen || 'Kitchen'}</h1>
        <div className="flex flex-wrap gap-2">
          <FocusChip active={focus === 'all'} onClick={() => setFocus('all')} label="All" />
          {plan.lanes.map((l) => (
            <FocusChip key={l.key} active={focus === l.key} onClick={() => setFocus(l.key)} label={l.label} />
          ))}
        </div>
      </div>

      {Array.isArray(plan.alerts) && plan.alerts.length > 0 && (
        <div className="mb-4 space-y-2">
          {plan.alerts.map((a) => (
            <div
              key={a.id}
              role="status"
              className={`flex items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-medium ${
                a.severity === 'urgent'
                  ? 'border-red-200 bg-red-50 text-red-700'
                  : 'border-amber-200 bg-amber-50 text-amber-800'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 3 2 20h20z" />
                <path d="M12 9v5M12 17.5v.5" />
              </svg>
              {a.message}
            </div>
          ))}
        </div>
      )}

      {totalTickets === 0 ? (
        <p className="py-20 text-center text-gray-400">All caught up — no active orders.</p>
      ) : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {lanes.map((lane) => (
            <KdsLane key={lane.key} lane={lane} onAdvance={onAdvance} />
          ))}
        </div>
      )}
    </div>
  );
}

function FocusChip({ active, onClick, label }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
        active ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
      }`}
    >
      {label}
    </button>
  );
}
