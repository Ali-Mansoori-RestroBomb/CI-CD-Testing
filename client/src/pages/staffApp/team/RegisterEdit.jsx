import { useEffect, useState } from 'react';
import { staffApp, serverError } from '../../../api/staffApp.js';

const STATUSES = [
  ['present', 'Present'], ['absent', 'Absent'], ['half_day', 'Half day'], ['week_off', 'Week off'], ['leave', 'Leave'],
];
const field = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2';

/** Fix one person's row in today's register (the dashboard's attendance-day API; manager only). */
export default function RegisterEdit({ person, ymd, onDone, onCancel }) {
  const [row, setRow] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    staffApp.team.register.getDay(ymd)
      .then((d) => {
        if (!live) return;
        const e = (d.entries || []).find((x) => String(x.staffId) === String(person.staffId));
        if (!e) setError('This person is not on today\'s register');
        else setRow({ status: e.status, inTime: e.inTime || '', outTime: e.outTime || '', leaveType: e.leaveType || 'casual', leavePaid: e.leavePaid !== false });
      })
      .catch((err) => { if (live) setError(serverError(err, 'Could not load the register')); });
    return () => { live = false; };
  }, [ymd, person.staffId]);

  async function save(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      // The server clears leaveType/leavePaid on any non-leave row, and a leave row must carry both.
      const leave = row.status === 'leave' ? { leaveType: row.leaveType, leavePaid: row.leavePaid } : {};
      await staffApp.team.register.patchDay(ymd, [{
        staffId: person.staffId, status: row.status, inTime: row.inTime || null, outTime: row.outTime || null, ...leave,
      }]);
      onDone();
    } catch (err) {
      setError(serverError(err, 'Could not save that — try again'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-3 rounded-xl bg-white p-4 shadow-sm">
      <p className="font-medium text-slate-900">Fix {person.name}'s record</p>
      {row && (
        <>
          <label className="block text-sm">Status
            <select aria-label="Status" value={row.status} onChange={(e) => setRow({ ...row, status: e.target.value })} className={field}>
              {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          {row.status === 'leave' && (
            <>
              <label className="block text-sm">Leave type
                <select aria-label="Leave type" value={row.leaveType} onChange={(e) => setRow({ ...row, leaveType: e.target.value })} className={field}>
                  {['casual', 'sick', 'earned', 'other'].map((t) => <option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={row.leavePaid} onChange={(e) => setRow({ ...row, leavePaid: e.target.checked })} /> Paid leave
              </label>
            </>
          )}
          <label className="block text-sm">In
            <input type="time" aria-label="In" value={row.inTime} onChange={(e) => setRow({ ...row, inTime: e.target.value })} className={field} />
          </label>
          <label className="block text-sm">Out
            <input type="time" aria-label="Out" value={row.outTime} onChange={(e) => setRow({ ...row, outTime: e.target.value })} className={field} />
          </label>
        </>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onCancel} className="rounded-lg bg-slate-100 py-3 text-slate-700">Cancel</button>
        <button type="submit" disabled={busy || !row} className="rounded-lg bg-slate-900 py-3 text-white disabled:opacity-50">Save</button>
      </div>
    </form>
  );
}
