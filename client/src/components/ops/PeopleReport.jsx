import { useEffect, useMemo, useRef, useState } from 'react';
import { getPeopleReport, downloadPeopleCsv } from '../../api/opsIncentives.js';

/**
 * Staff-wise Ops report: one row per person, worst completion first (the
 * server's order is kept), expandable into the day-by-day items behind the
 * numbers. Shared by the chain console (`scope = {}` + `branches`) and an
 * outlet's Ops page (`scope = { restaurantId }`).
 *
 * No `dark:` variants: the client Tailwind config has no `darkMode` key.
 */

const ymdLocal = (d) => d.toLocaleDateString('en-CA');
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymdLocal(d); };

const OUTCOME_LABEL = { done: 'Done', late: 'Late', missed: 'Missed', sent_back: 'Sent back' };
const OUTCOME_TONE = {
  done: 'bg-success-50 text-success-700',
  late: 'bg-warning-50 text-warning-800',
  missed: 'bg-danger-50 text-danger-700',
  sent_back: 'bg-gray-100 text-gray-700',
};

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const timeOf = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
};

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';

function Chevron({ open }) {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
      className={`shrink-0 text-gray-400 transition-transform ${open ? 'rotate-90' : ''}`}>
      <path d="M7 4l6 6-6 6" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3v10M6 9l4 4 4-4M4 16h12" />
    </svg>
  );
}

function Stat({ label, value, tone = 'text-gray-900' }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] uppercase tracking-wide text-gray-400">{label}</p>
      <p className={`text-sm font-medium ${tone}`}>{value}</p>
    </div>
  );
}

function PersonRow({ person, chain, open, onToggle }) {
  return (
    <li data-testid="people-row" className="border-t border-gray-100 first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-start gap-2 px-4 py-3 text-left focus:outline-none focus:ring-2 focus:ring-inset focus:ring-primary-500"
      >
        <Chevron open={open} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-medium text-gray-900">{person.name || 'Former staff'}</span>
            <span className="text-sm font-semibold text-gray-900">{typeof person.rate === 'number' ? `${person.rate}%` : '—'}</span>
          </span>
          <span className="block text-xs text-gray-500">
            {chain && person.branchName ? `${person.branchName} · ` : ''}{cap(person.role)}
          </span>
          <span className="mt-2 grid grid-cols-4 gap-2">
            <Stat label="Done" value={person.done} />
            <Stat label="Late" value={person.late} />
            <Stat label="Missed" value={person.missed} tone={person.missed ? 'text-danger-700' : undefined} />
            <Stat label="Sent back" value={person.sentBack} />
          </span>
          <span className="mt-2 grid grid-cols-3 gap-2">
            <Stat label="Penalties" value={inr(person.penalties)} />
            <Stat label="Incentives" value={inr(person.incentives)} />
            <Stat label="Unsettled" value={inr(person.unsettled)} />
          </span>
        </span>
      </button>

      {open && (
        <ul data-testid="people-items" className="space-y-2 border-t border-gray-100 bg-gray-50 px-4 py-3">
          {person.items.length === 0 && <li className="text-sm text-gray-500">Nothing in this range.</li>}
          {person.items.map((it, i) => (
            <li key={`${it.ymd}-${it.label}-${i}`} className="rounded-lg bg-white p-3 text-sm shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 font-medium text-gray-900">{it.label}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${OUTCOME_TONE[it.outcome] || 'bg-gray-100 text-gray-700'}`}>
                  {OUTCOME_LABEL[it.outcome] || it.outcome}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">
                {it.ymd}{it.doneAt ? ` · done ${timeOf(it.doneAt)}` : ''}
              </p>
              {(it.penalty > 0 || it.incentive > 0) && (
                <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
                  {it.penalty > 0 && (
                    <span className="text-danger-700">
                      Penalty <b>{inr(it.penalty)}</b>
                      {(it.caseAdjustments || [])
                        .filter((a) => a.effect === 'penalty')
                        .map((a) => (
                          <span key={a.caseId} className="ml-1 text-gray-500">
                            (Case: {a.caseId})
                          </span>
                        ))}
                    </span>
                  )}

                  {it.incentive > 0 && (
                    <span className="text-success-700">
                      Incentive <b>{inr(it.incentive)}</b>
                      {(it.caseAdjustments || [])
                        .filter((a) => a.effect === 'incentive')
                        .map((a) => (
                          <span key={a.caseId} className="ml-1 text-gray-500">
                            (Case: {a.caseId})
                          </span>
                        ))}
                    </span>
                  )}
                </div>
              )}
              {it.photoUrls?.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {it.photoUrls.map((u, k) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer" aria-label={`Open photo ${k + 1} full size`}>
                      <img src={u} alt="" loading="lazy" className="h-14 w-14 rounded-md border border-gray-200 object-cover" />
                    </a>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

export default function PeopleReport({ scope = {}, branches = null }) {
  const chain = !scope?.restaurantId;
  const [from, setFrom] = useState(() => daysAgo(7));
  const [to, setTo] = useState(() => daysAgo(1));
  const [branch, setBranch] = useState('');
  const [staffId, setStaffId] = useState('');
  const [outcome, setOutcome] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [downloading, setDownloading] = useState(false);
  // Everyone ever seen in this view, so narrowing to one person does not drop
  // the others from the picker.
  const [known, setKnown] = useState({});
  const seq = useRef(0);

  const params = useMemo(() => ({
    from, to,
    ...(chain && branch ? { restaurantId: branch } : {}),
    ...(staffId ? { staffId } : {}),
    ...(outcome ? { outcome } : {}),
  }), [from, to, chain, branch, staffId, outcome]);

  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true);
    setError('');
    getPeopleReport(scope, params)
      .then((d) => {
        if (mine !== seq.current) return;
        setData(d);
        setKnown((k) => {
          const next = { ...k };
          for (const p of d?.people || []) next[p.staffId] = p.name || 'Former staff';
          return next;
        });
      })
      .catch((err) => {
        if (mine !== seq.current) return;
        setData(null);
        setError(err?.response?.data?.error || 'Could not load the People report.');
      })
      .finally(() => { if (mine === seq.current) setLoading(false); });
  // `scope` is a fresh object per render in callers; key on the outlet id.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope?.restaurantId, params]);

  const handleCsv = async () => {
    setDownloading(true);
    try {
      const blob = await downloadPeopleCsv(scope, params);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ops-people-${from}-to-${to}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not download the CSV.');
    } finally {
      setDownloading(false);
    }
  };

  const people = data?.people || [];
  const unowned = data?.noOneToCharge || [];
  const empty = data && people.length === 0 && unowned.length === 0;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div>
          <label htmlFor="pr-from" className="block text-xs font-medium text-gray-600">From</label>
          <input id="pr-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="pr-to" className="block text-xs font-medium text-gray-600">To</label>
          <input id="pr-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={inputClass} />
        </div>
        {chain && (
          <div>
            <label htmlFor="pr-branch" className="block text-xs font-medium text-gray-600">Branch</label>
            <select id="pr-branch" value={branch} onChange={(e) => { setBranch(e.target.value); setStaffId(''); }} className={inputClass}>
              <option value="">All branches</option>
              {(branches || []).map((b) => <option key={b.restaurantId} value={b.restaurantId}>{b.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="pr-person" className="block text-xs font-medium text-gray-600">Person</label>
          <select id="pr-person" value={staffId} onChange={(e) => setStaffId(e.target.value)} className={inputClass}>
            <option value="">Everyone</option>
            {Object.entries(known).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="pr-outcome" className="block text-xs font-medium text-gray-600">Outcome</label>
          <select id="pr-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} className={inputClass}>
            <option value="">All</option>
            <option value="done">Done</option>
            <option value="late">Late</option>
            <option value="missed">Missed</option>
            <option value="sent_back">Sent back</option>
          </select>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleCsv}
          disabled={downloading}
          className="inline-flex items-center gap-1.5 rounded-lg bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50"
        >
          <DownloadIcon /> Download CSV
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg bg-danger-50 px-4 py-3 text-sm text-danger-700">{error}</p>}
      {loading && !data && <p className="text-sm text-gray-500">Loading...</p>}

      {empty && (
        <p className="rounded-xl border border-gray-200 bg-white px-4 py-6 text-center text-sm text-gray-500">
          Nothing judged in this range yet. Days are judged two days later.
        </p>
      )}

      {people.length > 0 && (
        <ul className={`overflow-hidden rounded-xl border border-gray-200 bg-white ${loading ? 'opacity-60' : ''}`}>
          {people.map((p) => (
            <PersonRow
              key={p.staffId}
              person={p}
              chain={chain}
              open={openId === p.staffId}
              onToggle={() => setOpenId(openId === p.staffId ? null : p.staffId)}
            />
          ))}
        </ul>
      )}

      {unowned.length > 0 && (
        <section data-testid="no-one-to-charge" className="rounded-xl border border-gray-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-gray-900">No one to charge</h3>
          <p className="mt-0.5 text-xs text-gray-500">Work nobody was on the hook for, so nobody is charged.</p>
          <ul className="mt-2 divide-y divide-gray-100">
            {unowned.map((u, i) => (
              <li key={`${u.ymd}-${u.label}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm">
                <span className="min-w-0 text-gray-800">{u.label}</span>
                <span className="text-xs text-gray-500">
                  {cap(u.role)} · {u.ymd} · {OUTCOME_LABEL[u.outcome] || u.outcome}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
