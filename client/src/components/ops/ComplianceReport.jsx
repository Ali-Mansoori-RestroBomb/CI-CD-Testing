import { useState } from 'react';

/**
 * The compliance report — four views over one aggregation.
 *
 * Takes a report object and renders. It fetches nothing, because the outlet's
 * Report tab and the chain's branch drill-in both render THIS component; that
 * sharing is the whole point of one aggregation on the server.
 *
 * Two rules the layout exists to enforce:
 *   - every rate is shown beside the count it is over, so a 3-item person and
 *     a 40-item one are never silently compared;
 *   - rate, volume, on-time and flags are four separate columns. There is no
 *     composite score, because one number would be the fastest way to award
 *     the wrong person.
 */

/**
 * Which way the rate is heading. Rendered beside the headline, never instead
 * of it: a direction without a level says nothing, and a level without a
 * direction is the gap this closes.
 *
 * `null` renders nothing at all — under four scoreable days there is no trend
 * to draw, and an arrow would be inventing one.
 */
export function TrendArrow({ direction }) {
  if (!direction) return null;
  const spec = {
    up:   { d: 'M5 15l7-7 7 7', cls: 'text-success-600', label: 'Improving' },
    down: { d: 'M19 9l-7 7-7-7',  cls: 'text-danger-600',  label: 'Slipping' },
    flat: { d: 'M5 12h14',       cls: 'text-gray-400',    label: 'Steady' },
  }[direction];
  if (!spec) return null;
  return (
    <span data-testid="trend-direction" className={`inline-flex items-center gap-1 text-xs font-medium ${spec.cls}`}>
      <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d={spec.d} />
      </svg>
      {spec.label}
    </span>
  );
}

function Stat({ label, value, sub, testId, tone = 'gray' }) {
  const tones = {
    gray: 'text-gray-900',
    warn: 'text-warning-800',
  };
  return (
    <div data-testid={testId} className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tones[tone]}`}>{value}</p>
      {sub ? <p className="mt-0.5 text-xs text-gray-500">{sub}</p> : null}
    </div>
  );
}

/** Icon: a rosette, marking somebody who already holds an award. */
function IconAward() {
  return (
    <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <circle cx="12" cy="9" r="5" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 13.5L7.5 21l4.5-2.5L16.5 21 15 13.5" />
    </svg>
  );
}

/**
 * The award control for one person.
 *
 * Rendered only when the caller passed `onAward` — the outlet Report tab and
 * the chain drill-in share this component, and a caller who cannot award must
 * see no trace of awarding.
 *
 * Deliberately says nothing about the employee being told, because they are
 * not. Copy implying otherwise would make the record a lie the first time
 * somebody read it back.
 */
function AwardControl({ person, award, onAward }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');

  if (award) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-success-50 px-2 py-0.5 text-xs font-medium text-success-700">
        <IconAward /> Awarded
      </span>
    );
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="text-xs font-medium text-primary-600 underline">
        Award
      </button>
    );
  }

  return (
    <span className="flex items-center gap-2">
      <label htmlFor={`award-why-${person.staffId}`} className="sr-only">Why</label>
      <input
        id={`award-why-${person.staffId}`}
        type="text"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Why? (optional)"
        className="w-40 rounded-lg border border-gray-300 px-2 py-1 text-xs"
      />
      <button
        type="button"
        onClick={() => { onAward({ staffId: person.staffId, reason: reason.trim() }); setOpen(false); }}
        className="rounded-lg bg-primary-600 px-2 py-1 text-xs font-semibold text-white"
      >
        Save award
      </button>
      <button type="button" onClick={() => setOpen(false)} className="text-xs text-gray-500 underline">
        Cancel
      </button>
    </span>
  );
}

function RateRow({ name, done, owed, rate, note, trailing }) {
  const bar = typeof rate === 'number' ? rate : 0;
  return (
    <li className="py-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-sm font-medium text-gray-800">{name}</span>
        <span className="shrink-0 text-sm text-gray-600">
          {typeof rate === 'number' ? `${rate}%` : '—'}
          {/* The denominator, always. */}
          <span className="ml-2 text-xs text-gray-400">{done} of {owed}</span>
        </span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100">
        <div className="h-full rounded-full bg-primary-500" style={{ width: `${bar}%` }} />
      </div>
      {(note || trailing) ? (
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="min-w-0 truncate text-xs text-gray-500">{note}</p>
          {trailing}
        </div>
      ) : null}
    </li>
  );
}

function Section({ title, hint, testId, children }) {
  return (
    <section data-testid={testId} className="rounded-xl border border-gray-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
      {hint ? <p className="mt-0.5 text-xs text-gray-500">{hint}</p> : null}
      <div className="mt-2">{children}</div>
    </section>
  );
}

export default function ComplianceReport({ report, awards = null, onAward = null }) {
  if (!report) return null;
  const t = report.totals || {};
  const nothingDue = t.rate === null || t.rate === undefined;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div data-testid="headline" className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Completed</p>
          <p className="mt-1 flex items-baseline gap-2 text-2xl font-semibold text-gray-900">
            {nothingDue ? 'No work was due' : `${t.rate}%`}
            <TrendArrow direction={t.trendDirection} />
          </p>
          <p className="mt-0.5 text-xs text-gray-500">{nothingDue ? 'in this range' : `${t.done} of ${t.owed}`}</p>
        </div>
        {/*
          never_fired sits OUTSIDE the percentage on purpose. These are tasks
          fed by a system signal that never fired on a day that has ended — an
          outlet that never pauses Swiggy never resumes it, so counting them as
          misses puts a branch doing everything right at a permanent ceiling.
        */}
        <Stat
          label="Never fired"
          testId="never-fired"
          tone="warn"
          value={t.neverFired ?? 0}
          sub="system tasks, not counted in the rate"
        />
        <Stat
          label="On time"
          testId="on-time"
          value={t.onTimeOf ? `${t.onTime} of ${t.onTimeOf}` : '—'}
          sub="jobs with a due time"
        />
        <Stat
          label="Sent back"
          testId="flagged"
          value={t.flagged ?? 0}
          sub={`${t.resubmissions ?? 0} redone`}
        />
      </div>

      <p className="text-xs text-gray-500">
        {report.from} to {report.to} · {t.bySource?.checklist ?? 0} checklist · {t.bySource?.task ?? 0} assigned
        {t.autoDone ? ` · ${t.autoDone} done by the system` : ''}
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Who is keeping up" hint="Worst first. The count beside each rate is what it is over." testId="people">
          {report.people?.length ? (
            <ul className="divide-y divide-gray-100">
              {report.people.map((p) => (
                <RateRow
                  key={p.staffId}
                  name={p.name || 'Unnamed'}
                  done={p.done}
                  owed={p.owed}
                  rate={p.rate}
                  note={p.missed?.length ? `Missed: ${p.missed.slice(0, 3).join(', ')}` : ''}
                  trailing={onAward ? (
                    <AwardControl
                      person={p}
                      award={(awards || []).find((a) => String(a.staffId) === String(p.staffId))}
                      onAward={onAward}
                    />
                  ) : null}
                />
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">Nobody has work attributed to them in this range.</p>}
        </Section>

        <Section title="Which task fails most" hint="A line that always fails is usually a badly written one, not a bad person." testId="tasks">
          {report.tasks?.length ? (
            <ul className="divide-y divide-gray-100">
              {report.tasks.map((k) => (
                <RateRow key={k.key} name={k.label || 'Untitled'} done={k.done} owed={k.owed} rate={k.rate} />
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">Nothing was due in this range.</p>}
        </Section>

        <Section title="Unclaimed" hint="Assigned to a role, and nobody picked it up. Not blamed on any one person." testId="unclaimed">
          {report.unclaimed?.length ? (
            <ul className="divide-y divide-gray-100">
              {report.unclaimed.map((u) => (
                <li key={u.role} className="flex items-baseline justify-between gap-3 py-2 text-sm">
                  <span className="font-medium capitalize text-gray-800">{u.role}</span>
                  <span className="text-gray-600">{u.count}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">Nothing went unclaimed.</p>}
        </Section>

        <Section title="Day by day" hint="Drift shows here before it hardens." testId="trend">
          {report.trend?.length ? (
            <ul className="divide-y divide-gray-100">
              {report.trend.map((d) => (
                <RateRow key={d.ymd} name={d.ymd} done={d.done} owed={d.owed} rate={d.rate} />
              ))}
            </ul>
          ) : <p className="text-sm text-gray-500">No days with work in this range.</p>}
        </Section>
      </div>

      <Section title="Photo proof" hint="Every photo in the range, so they can be reviewed together." testId="photos">
        {report.photos?.length ? (
          <ul className="grid gap-2 sm:grid-cols-2">
            {report.photos.map((p, i) => (
              <li key={`${p.url}-${i}`} className="flex items-center justify-between gap-3 rounded-lg border border-gray-100 px-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate font-medium text-gray-800">{p.label}</span>
                  <span className="block text-xs text-gray-500">{p.ymd}{p.doerName ? ` · ${p.doerName}` : ''}</span>
                </span>
                <a href={p.url} target="_blank" rel="noreferrer" className="shrink-0 text-xs text-primary-600 underline">View</a>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-gray-500">No photos in this range.</p>}
      </Section>
    </div>
  );
}
