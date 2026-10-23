import { useCallback, useEffect, useState } from 'react';
import { staffApp, serverError } from '../../../api/staffApp.js';
import { useStaffSession } from '../StaffSessionContext.js';
import NotSwitchedOn from '../NotSwitchedOn.jsx';
import MarkForSomeone from './MarkForSomeone.jsx';
import RegisterEdit from './RegisterEdit.jsx';

const GROUPS = [
  { title: 'In', statuses: ['in', 'out'] },
  { title: 'Not in', statuses: ['not_in'] },
  { title: 'Leave', statuses: ['leave'] },
  { title: 'Week off', statuses: ['week_off'] },
];

// Local date parts: toISOString() is UTC and names the wrong day in an IST morning. The register's
// own day is the server's business-date; this is the date the dashboard would open for "today".
const todayYmd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function Row({ p, me, onMark, onFix }) {
  const late = p.status === 'in' || p.status === 'out' ? (!p.timing?.onTimeIn && p.timing?.lateMinutes > 0 ? p.timing.lateMinutes : 0) : 0;
  const mine = String(p.staffId) === String(me.id);
  const markKind = p.status === 'not_in' ? 'in' : p.status === 'in' ? 'out' : null;
  return (
    <li className="rounded-xl bg-white p-3 shadow-sm">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate font-medium text-slate-900">{p.name}</p>
          <p className="text-xs capitalize text-slate-500">
            {p.role}{p.inTime ? ` · in ${p.inTime}` : ''}{p.outTime ? ` · out ${p.outTime}` : ''}
          </p>
        </div>
        {late > 0 && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">{late} min late</span>}
      </div>
      {!mine && (markKind || me.role === 'manager') && (
        <div className="mt-2 flex gap-4 text-sm">
          {markKind && <button type="button" onClick={() => onMark(p, markKind)} className="font-medium text-slate-900 underline">{markKind === 'in' ? 'Mark in' : 'Mark out'}</button>}
          {me.role === 'manager' && <button type="button" onClick={() => onFix(p)} className="text-slate-600 underline">Fix record</button>}
        </div>
      )}
    </li>
  );
}

export default function TeamTodayPage() {
  const { me } = useStaffSession();
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');
  const [action, setAction] = useState(null); // { type: 'mark', person, kind } | { type: 'fix', person }
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try { setPeople((await staffApp.team.today()).people || []); setError(''); } catch (err) { setError(serverError(err, 'Could not load the team')); }
  }, []);
  useEffect(() => { if (me.sections?.hr) load(); }, [me.sections?.hr, load]);

  if (!me.sections?.hr) return <NotSwitchedOn />;

  const finish = (msg = '') => { setAction(null); setMessage(msg); load(); };

  if (action?.type === 'mark') {
    return (
      <div className="p-4">
        <MarkForSomeone person={action.person} kind={action.kind} onCancel={() => setAction(null)} onDone={(r) => finish(r.message)} />
      </div>
    );
  }
  if (action?.type === 'fix') {
    return <div className="p-4"><RegisterEdit person={action.person} ymd={todayYmd()} onCancel={() => setAction(null)} onDone={() => finish()} /></div>;
  }
  if (!people) return <p className="p-6 text-slate-500">{error || 'Loading…'}</p>;

  return (
    <div className="space-y-4 p-4">
      {message && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">{message}</p>}
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {GROUPS.map((g) => {
        const rows = people.filter((p) => g.statuses.includes(p.status));
        return (
          <section key={g.title}>
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{g.title} ({rows.length})</h2>
            {rows.length === 0 ? <p className="text-sm text-slate-500">Nobody.</p> : (
              <ul className="space-y-2">
                {rows.map((p) => (
                  <Row key={p.staffId} p={p} me={me} onMark={(person, kind) => { setMessage(''); setAction({ type: 'mark', person, kind }); }} onFix={(person) => { setMessage(''); setAction({ type: 'fix', person }); }} />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
