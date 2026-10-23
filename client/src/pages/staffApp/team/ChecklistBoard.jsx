import { useEffect, useState } from 'react';
import { staffApp, serverError } from '../../../api/staffApp.js';
import { groupBoard } from './opsBoard.js';

/** The outlet's checklist for today, read-only: what is done, overdue, or still waiting, by section. `now` is for tests. */
export default function ChecklistBoard({ now }) {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    staffApp.team.ops.board().then((d) => { if (live) setRuns(d.runs || []); }).catch((err) => { if (live) { setError(serverError(err, 'Could not load the checklist')); setRuns([]); } });
    return () => { live = false; };
  }, []);
  if (!runs) return <p className="text-slate-500">Loading…</p>;
  const sections = groupBoard(runs, now);
  return (
    <div className="space-y-5">
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {sections.length === 0 && !error && <p className="text-slate-600">No checklist today.</p>}
      {sections.map((s) => (
        <section key={s.key} aria-label={s.label}>
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">
            {s.label}{s.dueBy ? ` · by ${s.dueBy}` : ''}
          </h2>
          <ul className="space-y-2">
            {s.overdue.map((e) => (
              <li key={`${e.processName}-${e.taskId}`} className="flex justify-between rounded-xl bg-red-50 p-3 text-sm">
                <span className="text-slate-900">{e.label}</span><span className="font-medium text-red-700">Overdue</span>
              </li>
            ))}
            {s.waiting.map((e) => (
              <li key={`${e.processName}-${e.taskId}`} className="flex justify-between rounded-xl bg-white p-3 text-sm shadow-sm">
                <span className="text-slate-900">{e.label}</span><span className="text-slate-500">Waiting</span>
              </li>
            ))}
            {s.done.map((e) => (
              <li key={`${e.processName}-${e.taskId}`} className="rounded-xl bg-white p-3 text-sm shadow-sm">
                <div className="flex justify-between"><span className="text-slate-900">{e.label}</span><span className="font-medium text-green-700">Done</span></div>
                <div className="text-xs text-slate-500">{e.doneByName || 'Someone'}{e.doneHm ? ` at ${e.doneHm}` : ''}{e.late ? ' · late' : ''}</div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
