import Badge from '../../../components/ui/Badge.jsx';
import { STATE_LABEL, STATE_VARIANT, KIND_LABEL, dueText, inr, ymdOf } from './billState.js';

/**
 * "Still unpaid from earlier months" — open bills due before this month. The
 * month switcher only reaches this month and next, so without this list an
 * old overdue bill could not be found (or paid) from the page. `todayFor(row)`
 * gives the row's own today (a chain branch's timezone). Renders nothing when
 * there are no rows.
 */
export default function EarlierUnpaid({ rows = [], todayFor, onSelect }) {
  if (!rows.length) return null;
  return (
    <section aria-labelledby="bills-earlier-heading" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-4">
      <h2 id="bills-earlier-heading" className="mb-2 text-sm font-semibold text-red-800">Still unpaid from earlier months</h2>
      <ul className="divide-y divide-red-100 rounded-lg border border-red-100 bg-white">
        {rows.map((o) => {
          const due = dueText(o, todayFor?.(o));
          return (
            <li key={o._id}>
              <button type="button" onClick={() => onSelect?.(o)} className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-gray-50">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{o.billName}</p>
                  <p className="text-xs text-gray-500">
                    {KIND_LABEL[o.kind] || o.kind}
                    {o.branchName ? ` · ${o.branchName}` : ''}
                    {' · '}{ymdOf(o.dueDate)}
                    {due ? ` · ${due}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-semibold text-gray-900">{inr(o.amount)}</span>
                  <Badge variant={STATE_VARIANT[o.state]}>{STATE_LABEL[o.state]}</Badge>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
