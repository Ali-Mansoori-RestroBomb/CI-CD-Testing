import { useEffect, useState } from 'react';
import { staffApp, serverError } from '../../api/staffApp.js';
import { useStaffSession } from './StaffSessionContext.js';
import NotSwitchedOn from './NotSwitchedOn.jsx';

const TABS = ['Attendance', 'Money', 'Payslips'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const monthOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

function dayNote(d) {
  const t = d.timing || {};
  if (d.status === 'leave') return `Leave${d.leaveType ? ` (${d.leaveType})` : ''}`;
  if (d.status && d.status !== 'present') return d.status.replace(/_/g, ' ');
  if (!d.inTime) return 'Present';
  return `${d.inTime}${d.outTime ? ` to ${d.outTime}` : ''} — ${t.onTimeIn || !t.lateMinutes ? 'on time' : `${t.lateMinutes} min late`}`;
}

function Attendance() {
  const [month, setMonth] = useState(monthOf());
  const [days, setDays] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setDays(null);
    staffApp.attendance(month).then((r) => setDays(r.days)).catch((e) => setError(serverError(e, 'Could not load attendance')));
  }, [month]);
  const [y, m] = month.split('-').map(Number);
  const shift = (delta) => setMonth(monthOf(new Date(y, m - 1 + delta, 1)));
  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="px-3 py-1 text-slate-700">&lsaquo;</button>
        <span className="font-medium">{MONTHS[m - 1]} {y}</span>
        <button type="button" aria-label="Next month" onClick={() => shift(1)} disabled={month >= monthOf()} className="px-3 py-1 text-slate-700 disabled:opacity-30">&rsaquo;</button>
      </div>
      {error && <p className="text-red-600">{error}</p>}
      {days && days.length === 0 && <p className="text-slate-600">No days to show.</p>}
      <ul className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm">
        {(days || []).slice().reverse().map((d) => (
          <li key={d.ymd} className="flex justify-between gap-3 px-4 py-3 text-sm">
            <span className="text-slate-500">{d.ymd.slice(8)} {MONTHS[Number(d.ymd.slice(5, 7)) - 1]}</span>
            <span className="text-right text-slate-900">{dayNote(d)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Money() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { staffApp.money().then(setData).catch((e) => setError(serverError(e, 'Could not load'))); }, []);
  if (!data) return <p className="text-slate-500">{error || 'Loading…'}</p>;
  return (
    <div>
      <p className="mb-3 text-slate-700">Advance balance: <span className="font-semibold">{inr(data.advanceBalance)}</span></p>
      {data.rows.length === 0 && <p className="text-slate-600">Nothing recorded.</p>}
      <ul className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm">
        {data.rows.map((r, i) => (
          <li key={i} className="px-4 py-3 text-sm">
            <div className="flex justify-between">
              <span className="font-medium capitalize text-slate-900">{r.kind}{r.status && r.status !== 'approved' ? ` (${r.status})` : ''}</span>
              <span className={r.kind === 'penalty' ? 'text-red-700' : 'text-slate-900'}>{r.kind === 'penalty' ? '-' : ''}{inr(r.amount)}</span>
            </div>
            <div className="text-xs text-slate-500">{String(r.date).slice(0, 10)}</div>
            {r.reason && <div className="mt-1 text-slate-700">{r.reason}</div>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Payslips() {
  const [runs, setRuns] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { staffApp.payslips().then((r) => setRuns(r.runs)).catch((e) => setError(serverError(e, 'Could not load'))); }, []);
  if (!runs) return <p className="text-slate-500">{error || 'Loading…'}</p>;
  if (!runs.length) return <p className="text-slate-600">No payslips yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 rounded-xl bg-white shadow-sm">
      {runs.map((r) => (
        <li key={r.runId} className="flex justify-between px-4 py-3 text-sm">
          <span>{MONTHS[r.month - 1]} {r.year}</span>
          <span className="font-medium">{inr(r.netPay)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function RecordsPage() {
  const { me } = useStaffSession();
  const [tab, setTab] = useState('Attendance');
  if (!me.sections?.hr) return <NotSwitchedOn />;
  return (
    <div className="space-y-4 p-4">
      <div className="flex gap-2">
        {TABS.map((t) => (
          <button
            key={t} type="button" onClick={() => setTab(t)}
            className={`rounded-full px-4 py-2 text-sm ${tab === t ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}
          >{t}</button>
        ))}
      </div>
      {tab === 'Attendance' && <Attendance />}
      {tab === 'Money' && <Money />}
      {tab === 'Payslips' && <Payslips />}
    </div>
  );
}
