import { STATE_DOT, STATE_LABEL, STATE_VARIANT, KIND_LABEL, dueText, inr, ymdOf } from './billState.js';
import Badge from '../../../components/ui/Badge.jsx';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Month grid (Mon-first) plus the list under it. Presentational: rows come in,
 * `onSelect(occurrence)` goes out. `branchName` on a row (chain view) is shown.
 */
export default function BillCalendar({ month, occurrences, todayYmd, onSelect }) {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDay = {};
  for (const o of occurrences) (byDay[ymdOf(o.dueDate)] ||= []).push(o);
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];

  return (
    <div>
      <div className="grid grid-cols-7 gap-px text-center text-xs text-gray-500" aria-hidden>
        {DOW.map((d) => <div key={d} className="py-1">{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-px rounded-lg border border-gray-200 bg-gray-200 overflow-hidden">
        {cells.map((d, i) => {
          if (!d) return <div key={`e${i}`} className="min-h-[3rem] bg-gray-50" />;
          const ymd = `${month}-${String(d).padStart(2, '0')}`;
          const list = byDay[ymd] || [];
          return (
            <div key={ymd} className={`min-h-[3rem] bg-white p-1 text-xs ${ymd === todayYmd ? 'ring-2 ring-inset ring-primary-500' : ''}`}>
              <span className="text-gray-700">{d}</span>
              <div className="mt-1 flex flex-wrap gap-0.5">
                {list.map((o) => (
                  <span key={o._id} data-testid="bill-dot" title={`${o.billName}: ${STATE_LABEL[o.state]}`} className={`h-2 w-2 rounded-full ${STATE_DOT[o.state] || 'bg-gray-400'}`} />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {occurrences.length === 0 ? (
        <p className="mt-4 text-sm text-gray-500">No bills due this month.</p>
      ) : (
        <ul className="mt-4 divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white">
          {occurrences.map((o) => (
            <li key={o._id}>
              <button type="button" onClick={() => onSelect?.(o)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{o.billName}</p>
                  <p className="text-xs text-gray-500">
                    {KIND_LABEL[o.kind] || o.kind}
                    {o.branchName ? ` · ${o.branchName}` : ''}
                    {' · '}{ymdOf(o.dueDate)}
                    {dueText(o, todayYmd) ? ` · ${dueText(o, todayYmd)}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-semibold text-gray-900">{inr(o.amount)}</span>
                  <Badge variant={STATE_VARIANT[o.state]}>{STATE_LABEL[o.state]}</Badge>
                  {o.state === 'paid' && o.expenseApproval === 'pending' && <Badge variant="warning">Awaiting approval</Badge>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
