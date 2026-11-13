/** Wall-clock 'HH:mm' in the shop's zone (IST — the Ops day and every `dueBy` are IST). */
export function hmIST(date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  return `${get('hour')}:${get('minute')}`;
}

/**
 * Today's board from GET /ops/today: entries grouped by section, each in one of
 * `done` (flagged `late` when ticked after the section's dueBy), `overdue` (not done and now is
 * past dueBy; '' = no deadline, never overdue) or `waiting`. `now` is injected.
 */
export function groupBoard(runs, now = new Date()) {
  const nowHm = hmIST(now);
  const sections = new Map();
  for (const run of runs || []) {
    for (const e of run.entries || []) {
      const key = e.category || '';
      if (!sections.has(key)) sections.set(key, { key, label: e.categoryLabel || e.category || 'Other', dueBy: e.dueBy || '', done: [], overdue: [], waiting: [] });
      const sec = sections.get(key);
      const item = { ...e, processName: run.processName };
      if (e.status === 'done') {
        const late = !!e.dueBy && !!e.doneAt && hmIST(new Date(e.doneAt)) > e.dueBy;
        sec.done.push({ ...item, late, doneHm: e.doneAt ? hmIST(new Date(e.doneAt)) : '' });
      } else if (e.dueBy && nowHm > e.dueBy) sec.overdue.push(item);
      else sec.waiting.push(item);
    }
  }
  return [...sections.values()];
}
