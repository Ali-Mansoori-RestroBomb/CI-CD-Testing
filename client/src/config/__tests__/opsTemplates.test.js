// Task 7 brief, Step 1 — verbatim except for the describe wrapper. Imports
// the REAL `appliesOn` from the server package (a cross-package import
// already proven live on this branch — a reviewer mutated
// opsRecurrence.service.js itself and watched a client test go red on it,
// task-1's dispatch log). A re-implementation of the rule here would prove
// nothing: it would only ever check this file's own copy of the logic
// against itself.

import { describe, test, expect } from 'vitest';

import { OPS_TEMPLATES } from '../opsTemplates.js';
import { appliesOn } from '../../../../server/src/services/opsRecurrence.service.js';

describe('OPS_TEMPLATES', () => {
  // Five fixed calendar dates: 2026-08-14 (Fri), 2026-08-15 (Sat),
  // 2026-09-01 (Tue), 2026-02-28 (Sat, last day of a non-leap February),
  // 2026-12-31 (Thu). Between them these cover weekdays {Tue, Thu, Fri, Sat}
  // and month-days {1, 14, 15, 28, 31} — every `daily` task fires on all
  // five trivially, but `closing-routine`'s weekly deep clean
  // (`{ kind: 'weekly', daysOfWeek: [2] }`, Tuesday) fires on EXACTLY ONE of
  // them (2026-09-01) and no other. If every template's tasks were `daily`
  // this test would pass no matter which five dates were picked — the deep
  // clean is what makes the date list itself load-bearing, not decorative.
  test.each(OPS_TEMPLATES)('every task in "$name" can actually fire', (tpl) => {
    const dates = ['2026-08-14', '2026-08-15', '2026-09-01', '2026-02-28', '2026-12-31'];
    for (const t of tpl.tasks) {
      expect(dates.some((d) => appliesOn(t.recurrence, d))).toBe(true);
    }
  });

  test.each(OPS_TEMPLATES)('every task in "$name" points at one of its own sections', (tpl) => {
    const keys = new Set(tpl.categories.map((c) => c.key));
    for (const t of tpl.tasks) expect(keys.has(t.category)).toBe(true);
  });

  test('the full-day template wires the four reachable signals', () => {
    const full = OPS_TEMPLATES.find((t) => t.id === 'full-day');
    const sources = full.tasks.map((t) => t.autoSource).filter(Boolean).sort();
    expect(sources).toEqual(['day_closed', 'expense_recorded', 'stock_submitted', 'waste_logged']);
  });

  // Not in the brief's Step 1 listing, but the same rule the brief states in
  // prose ("Do NOT set `aggregator_live` on anything") deserves its own
  // assertion — the signals test above only proves the four reachable ones
  // are present, not that the unreachable fifth one is absent from every
  // template, not just `full-day`.
  test('no template task uses the unreachable aggregator_live signal', () => {
    for (const tpl of OPS_TEMPLATES) {
      for (const t of tpl.tasks) expect(t.autoSource).not.toBe('aggregator_live');
    }
  });

  // Same reasoning as OpsBuilder.jsx's own rule (module docblock, task-2's
  // AUTO_SOURCES table): a task the system ticks by itself can never be
  // hand-ticked, so requiring a photo or note from a person on it is a
  // requirement nobody can ever satisfy.
  test('every task carrying an autoSource requires no hand proof', () => {
    for (const tpl of OPS_TEMPLATES) {
      for (const t of tpl.tasks) {
        if (t.autoSource) expect(t.proof).toBe('none');
      }
    }
  });

  test('every task references a category key that is unique within its own template', () => {
    for (const tpl of OPS_TEMPLATES) {
      const keys = tpl.categories.map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });
});
