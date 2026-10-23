import { dueInstantMs, todayYmd } from './opsRecurrence.service.js';

/**
 * judgeDay - PURE. One business date's Ops items in, per-person outcomes out
 * (spec "2. Outcomes"). No models, no clock, no I/O: the day-close job feeds it
 * and writes the result, so every blame rule here is testable without a DB.
 *
 *   items       workItem shapes from opsCompliance (+ flagHistory, submittedAt,
 *               dueYmd, dueTime, templateId, processId, category)
 *   roster      [{ staffId, name, role }] - already employed-on-ymd and active
 *   attendance  Map<staffIdString, 'present'|'weekly_off'|'leave'|'absent'>
 */
const EXCUSED = new Set(['weekly_off', 'leave', 'absent']);

const isLate = (item) => {
  if (item.source !== 'task') return false; // checklist lines are done or missed
  if (item.submittedAt) {
    const due = dueInstantMs(item.dueYmd || item.ymd, item.dueTime);
    if (due != null) return new Date(item.submittedAt).getTime() > due;
  }
  return item.onTime === false;
};

export function judgeDay({ ymd, items = [], roster = [], attendance = new Map(), restaurantId }) {
  const rid = String(restaurantId);
  const byId = new Map(roster.map((p) => [String(p.staffId), p]));
  const out = [];

  const row = (item, over) => ({
    restaurantId,
    ymd,
    itemKey: item.key,
    source: item.source,
    label: item.label || '',
    category: item.category || '',
    templateId: item.templateId || null,
    processId: item.processId || null,
    staffId: null,
    staffName: '',
    role: null,
    outcome: 'missed',
    unowned: false,
    flagNo: 0,
    photoUrls: [],
    doneAt: null,
    ...over,
  });

  const person = (item, p, outcome, extra = {}) => row(item, {
    staffId: p.staffId, staffName: p.name || '', role: p.role || null, outcome, ...extra,
  });

  for (const item of items) {
    if (item.state === 'never_fired') continue; // the system's job, not a person's

    const done = item.state === 'done';
    const doerId = item.doerId == null ? null : String(item.doerId);
    const byOwner = doerId === rid;
    // `late` uses the FINAL submission time: a resubmission after the due time makes it late.
    const doneOutcome = isLate(item) ? 'late' : 'done';
    const doneExtra = {
      photoUrls: item.photoUrls || [],
      doneAt: item.submittedAt || item.doneAt || null,
    };

    // A reviewer's flag is charged to whoever had submitted the work AT THAT
    // moment (flagHistory[i].submitterId), not the latest submitter, and only
    // on the day the flag happened. These rows are in addition to the item's
    // own row.
    (item.flagHistory || []).forEach((f, i) => {
      const flagYmd = todayYmd('Asia/Kolkata', new Date(f.at));
      if (flagYmd !== ymd) return;
      const subId = f.submitterId != null ? String(f.submitterId) : doerId;
      if (!subId || subId === rid) return;
      const sub = byId.get(subId) || { staffId: subId, name: f.submitterName || item.doerName, role: null };
      out.push(person(item, sub, 'sent_back', { flagNo: i + 1 }));
    });

    // The item's own row belongs to its own business date. A task due earlier
    // but flagged today is loaded only for its sent_back rows above.
    if (item.ymd !== ymd) continue;

    if (done && byOwner) continue; // owner work is charged to nobody

    const a = item.assignee;
    const role = a?.role || null;
    const unowned = () => row(item, { outcome: 'missed', unowned: true, role });

    if (a?.staffId) { // assigned to a person
      const p = byId.get(String(a.staffId));
      if (done) {
        if (p) { out.push(person(item, p, doneOutcome, doneExtra)); continue; }
        // assignee not employed that day: credit whoever really did it
        if (doerId) {
          const d = byId.get(doerId) || { staffId: doerId, name: item.doerName, role: null };
          out.push(person(item, d, doneOutcome, doneExtra));
        }
        continue;
      }
      if (p && !EXCUSED.has(attendance.get(String(p.staffId)))) out.push(person(item, p, 'missed'));
      else out.push(unowned()); // not employed, or off that day: no one to charge
      continue;
    }

    if (done) { // role or unassigned: whoever did it
      if (!doerId) continue;
      const p = byId.get(doerId) || { staffId: doerId, name: item.doerName, role: null };
      out.push(person(item, p, doneOutcome, doneExtra));
      continue;
    }

    const charged = a?.kind === 'role' && a.role
      ? roster.filter((p) => p.role === a.role && !EXCUSED.has(attendance.get(String(p.staffId))))
      : [];
    if (charged.length) for (const p of charged) out.push(person(item, p, 'missed'));
    else out.push(unowned());
  }
  return out;
}
