import OpsRun from '../models/OpsRun.js';
import OpsTask from '../models/OpsTask.js';
import { isValidYmd, todayYmd, dueInstantMs } from './opsRecurrence.service.js';

/**
 * Compliance — one aggregation, two groupings.
 *
 * The per-outlet Report tab and the COO's cross-branch ranking come from this
 * same code: the chain view IS the outlet view run per branch. Building them
 * apart would mean building them twice, and they would disagree within a month.
 *
 * Everything above `loadComplianceItems` is PURE. That is the point — every
 * counting rule below decides whether a number is honest, and a rule that can
 * only be exercised against a live Mongo is a rule that does not get tested.
 */

/** Beyond this a range needs pre-aggregation; pretending otherwise ships a
 *  screen that times out on a chain with a year of history. */
export const RANGE_MAX_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/** IST, the business clock the rest of ops runs on (OpsRun.date, todayYmd). */
const BUSINESS_TZ = 'Asia/Kolkata';

function ymdToUtcMs(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/** What is wrong with a requested range, as one sentence, or null. */
export function rangeProblem(from, to) {
  if (!isValidYmd(from) || !isValidYmd(to)) return 'Give both dates as YYYY-MM-DD.';
  const a = ymdToUtcMs(from);
  const b = ymdToUtcMs(to);
  if (a > b) return 'The start date must be before the end date.';
  // Inclusive: 2026-05-21..2026-08-18 is 90 days, not 89.
  const days = Math.round((b - a) / DAY_MS) + 1;
  if (days > RANGE_MAX_DAYS) return `Choose a range of ${RANGE_MAX_DAYS} days or fewer.`;
  return null;
}

/**
 * One thing that was owed on one day, from either source.
 *
 * The shared shape is what lets a person's reliability be one number rather
 * than two that have to be reconciled by whoever is reading the screen.
 */
function workItem(over) {
  return {
    source: 'checklist', ymd: '', key: '', label: '',
    assignee: null, proof: 'none',
    state: 'pending', auto: false,
    doerId: null, doerName: '', photoUrls: [],
    onTime: null, flagged: false, resubmissions: 0,
    // Day-close judging (additive): the report ignores these.
    flagHistory: [], submittedAt: null, dueYmd: '', dueTime: '',
    templateId: null, processId: null, category: '',
    ...over,
  };
}

/**
 * `never_fired`: fed by a system signal, still pending, and its business day
 * has ENDED.
 *
 * The "has ended" half is what makes this honest rather than cosmetic. Today's
 * un-fired auto task is ordinary `pending` — it may still fire this evening.
 * Only a past day can produce never_fired.
 *
 * And it applies ONLY to signal-fed work. A person who did not do their job is
 * never excused by it.
 */
function checklistState(entry, ymd, today) {
  if (entry.status === 'done') return 'done';
  if (entry.autoSource && ymd < today) return 'never_fired';
  return 'pending';
}

export function normaliseRunEntries(runs = [], today = todayYmd()) {
  const out = [];
  for (const run of runs) {
    for (const e of run.entries || []) {
      out.push(workItem({
        source: 'checklist',
        ymd: run.date,
        key: String(e.taskId || ''),
        label: e.label || '',
        assignee: e.assignee || null,
        proof: e.proof || 'none',
        state: checklistState(e, run.date, today),
        auto: Boolean(e.auto),
        doerId: e.doneBy || null,
        doerName: e.doneByName || '',
        // `photoUrls` since 9T-24; a run ticked before that holds only the
        // single `photoUrl`. The report speaks in lists either way.
        photoUrls: Array.isArray(e.photoUrls) && e.photoUrls.length ? e.photoUrls : (e.photoUrl ? [e.photoUrl] : []),
        submittedAt: e.doneAt || null,
        dueYmd: run.date,
        processId: run.processId || null,
        category: e.category || '',
      }));
    }
  }
  return out;
}

/**
 * Was it handed in by the time it was due?
 *
 * `dueYmd` + `dueTime` are LOCAL to the outlet (IST); `submittedAt` is a UTC
 * instant. Comparing them without the offset would mark everything after 18:30
 * IST late for a task due at midnight.
 *
 * Returns null when there is no due time — no promise was made, so none was
 * broken, and folding that into "late" would invent a failure.
 */
function taskOnTime(task) {
  if (!task.dueTime || !task.submittedAt) return null;
  const dueUtcMs = dueInstantMs(task.dueYmd, task.dueTime);
  if (dueUtcMs == null) return null;
  return new Date(task.submittedAt).getTime() <= dueUtcMs;
}

/**
 * One entry per reviewer flag, naming who had submitted the work AT THAT
 * moment: the actor of the most recent `submitted` entry before the flag. A
 * flag is charged to that person, not to whoever resubmits afterwards.
 */
export function buildFlagHistory(history = []) {
  const ordered = [...history].sort((a, b) => new Date(a.at) - new Date(b.at));
  const out = [];
  let last = null;
  for (const h of ordered) {
    if (h.action === 'submitted') last = h;
    else if (h.action === 'flagged') {
      out.push({
        at: h.at,
        submitterId: last?.actor?.userId || null,
        submitterName: last?.actor?.name || '',
      });
    }
  }
  return out;
}

export function normaliseTasks(tasks = [], today = todayYmd()) {
  return tasks.map((t) => {
    const history = t.history || [];
    const submissions = history.filter((h) => h.action === 'submitted').length;
    return workItem({
      source: 'task',
      ymd: t.dueYmd,
      key: String(t._id || ''),
      label: t.title || '',
      assignee: t.assignee || null,
      proof: t.proof || 'none',
      // A task has no autoSource, so it can never be never_fired: nothing
      // excuses an undone job. `flagged` is pending because it is actionable
      // again — that is what makes a flag a transition rather than an ending.
      state: (t.status === 'submitted' || t.status === 'accepted') ? 'done' : 'pending',
      auto: false,
      doerId: t.submittedBy?.userId || null,
      doerName: t.submittedBy?.name || '',
      photoUrls: t.photoUrls || [],
      onTime: taskOnTime(t),
      // Remembered even after it was fixed: a task that had to be sent back
      // once is a different fact from one that never did.
      flagged: t.status === 'flagged' || history.some((h) => h.action === 'flagged'),
      resubmissions: Math.max(0, submissions - 1),
      flagHistory: buildFlagHistory(history),
      submittedAt: t.submittedAt || null,
      dueYmd: t.dueYmd,
      dueTime: t.dueTime || '',
      templateId: t.templateId || null,
    });
  });
}

/** Whole-number percent, or null when nothing was owed. 0% reads as total
 *  failure; null reads as "nothing was due", which is the truth. */
function pct(done, owed) {
  return owed > 0 ? Math.round((done / owed) * 100) : null;
}

/**
 * Who a work item belongs to.
 *
 * - Named assignee -> that person, done or not.
 * - Role, and done -> whoever did it.
 * - Role, not done -> UNCLAIMED, tagged with the role.
 *
 * The last line is the one that matters: an individual who was never named
 * must not be blamed for work the whole role was asked to do. It also means a
 * person who only picks up role work sits at 100% — correct, they did
 * everything they touched — which is exactly why the report shows volume
 * beside every rate and never collapses them into one score.
 */
function ownerOf(it) {
  const a = it.assignee || {};
  if (a.kind === 'staff' && a.staffId) return { staffId: String(a.staffId), name: it.doerName || '' };
  if (it.state === 'done' && it.doerId) return { staffId: String(it.doerId), name: it.doerName || '' };
  return null;
}

/**
 * Which way a run of daily rates is heading: 'up' | 'down' | 'flat' | null.
 *
 * A COO reading 72% cannot tell 72%-and-climbing from 72%-and-sliding, and
 * that difference is the whole reason to open the screen.
 *
 * Compares the MEDIAN of the first half against the second, not the first day
 * against the last and not the mean. The mean is not robust here: one bad
 * Tuesday sitting in the first half drags that half down and the run reads as
 * a recovery it never had. A median ignores the outlier and reports what the
 * typical day did.
 *
 * Returns null under four scoreable days: 'flat' is a claim, null is an
 * admission, and drawing an arrow off three days would be inventing
 * information. Days where nothing was owed carry no rate and are skipped
 * entirely — counting them as zero would manufacture a decline out of a
 * holiday.
 */
export const TREND_MIN_DAYS = 4;
const TREND_FLAT_BAND = 5;          // percentage points either way

export function trendDirection(trend = []) {
  const rated = trend.filter((d) => typeof d?.rate === 'number');
  if (rated.length < TREND_MIN_DAYS) return null;
  const mid = Math.floor(rated.length / 2);
  const median = (rows) => {
    const xs = rows.map((d) => d.rate).sort((a, b) => a - b);
    const m = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[m] : (xs[m - 1] + xs[m]) / 2;
  };
  const delta = median(rated.slice(mid)) - median(rated.slice(0, mid));
  if (delta > TREND_FLAT_BAND) return 'up';
  if (delta < -TREND_FLAT_BAND) return 'down';
  return 'flat';
}

export function buildComplianceReport({ items = [], from, to }) {
  // never_fired is owed by nobody. Excluded from EVERY denominator below —
  // totals, people, tasks and the daily trend.
  const owedItems = items.filter((i) => i.state !== 'never_fired');
  const doneItems = owedItems.filter((i) => i.state === 'done');

  const people = new Map();
  const unclaimed = new Map();
  for (const it of owedItems) {
    const who = ownerOf(it);
    if (!who) {
      const role = it.assignee?.role || 'unassigned';
      const row = unclaimed.get(role) || { role, count: 0, labels: [] };
      row.count += 1;
      if (!row.labels.includes(it.label)) row.labels.push(it.label);
      unclaimed.set(role, row);
      continue;
    }
    const row = people.get(who.staffId) || { staffId: who.staffId, name: who.name, owed: 0, done: 0, missed: [] };
    if (who.name && !row.name) row.name = who.name;
    row.owed += 1;
    if (it.state === 'done') row.done += 1;
    else if (!row.missed.includes(it.label)) row.missed.push(it.label);
    people.set(who.staffId, row);
  }

  const tasks = new Map();
  for (const it of owedItems) {
    const row = tasks.get(it.key) || { key: it.key, label: it.label, source: it.source, owed: 0, done: 0 };
    row.owed += 1;
    if (it.state === 'done') row.done += 1;
    tasks.set(it.key, row);
  }

  const days = new Map();
  for (const it of owedItems) {
    const row = days.get(it.ymd) || { ymd: it.ymd, owed: 0, done: 0 };
    row.owed += 1;
    if (it.state === 'done') row.done += 1;
    days.set(it.ymd, row);
  }

  // One row PER PHOTO, not per task — the point is reviewing the photographs,
  // and a task with three of them is three things to look at.
  const photos = [];
  for (const it of items) {
    for (const url of it.photoUrls || []) {
      photos.push({ url, label: it.label, ymd: it.ymd, doerName: it.doerName, source: it.source });
    }
  }

  const judgeable = owedItems.filter((i) => i.onTime !== null);

  const trend = [...days.values()]
    .map((d) => ({ ...d, rate: pct(d.done, d.owed) }))
    .sort((a, b) => (a.ymd < b.ymd ? -1 : 1));

  return {
    from,
    to,
    totals: {
      owed: owedItems.length,
      done: doneItems.length,
      rate: pct(doneItems.length, owedItems.length),
      neverFired: items.length - owedItems.length,
      autoDone: doneItems.filter((i) => i.auto).length,
      trendDirection: trendDirection(trend),
      onTime: judgeable.filter((i) => i.onTime).length,
      onTimeOf: judgeable.length,
      flagged: owedItems.filter((i) => i.flagged).length,
      resubmissions: owedItems.reduce((n, i) => n + i.resubmissions, 0),
      bySource: {
        checklist: owedItems.filter((i) => i.source === 'checklist').length,
        task: owedItems.filter((i) => i.source === 'task').length,
      },
    },
    // Worst first: this screen is opened to find the problem, not to admire
    // the people who are fine.
    people: [...people.values()]
      .map((p) => ({ ...p, rate: pct(p.done, p.owed) }))
      .sort((a, b) => a.rate - b.rate || b.owed - a.owed),
    unclaimed: [...unclaimed.values()].sort((a, b) => b.count - a.count),
    tasks: [...tasks.values()]
      .map((t) => ({ ...t, rate: pct(t.done, t.owed) }))
      .sort((a, b) => a.rate - b.rate || b.owed - a.owed),
    trend,
    photos,
  };
}

/**
 * Both sources for one outlet over a range, normalised into work items.
 *
 * `restaurantId` is in the FILTER of both queries, never a post-filter: another
 * outlet's rows must MISS, not match-then-be-dropped.
 */
export async function loadComplianceItems(restaurantId, from, to, today = todayYmd()) {
  const [runs, tasks] = await Promise.all([
    OpsRun.find({ restaurantId, date: { $gte: from, $lte: to } }).lean(),
    OpsTask.find({ restaurantId, dueYmd: { $gte: from, $lte: to } }).lean(),
  ]);
  return [...normaliseRunEntries(runs, today), ...normaliseTasks(tasks, today)];
}

/** The default window the screens open on. */
export function defaultRange(today = todayYmd()) {
  const to = today;
  const from = new Date(ymdToUtcMs(today) - 29 * DAY_MS).toISOString().slice(0, 10);
  return { from, to };
}
