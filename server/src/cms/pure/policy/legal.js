/** Legal-page policy (Decision 7 of Plan 3): each page carries its own "last updated" date. */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function legalDate(content) {
  const value = typeof content?.updated === 'string' ? content.updated : '';
  // Date.parse guards toISOString(), which throws on an invalid date; the
  // startsWith refuses a day that does not exist (2026-02-30 rolls over to
  // 2 March).
  const real = ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  return real ? [] : [{ rule: 'legal_date', path: 'updated', message: 'must be the date it was last changed, written YYYY-MM-DD — for example 2026-08-16' }];
}

export const LEGAL_POLICIES = [legalDate];
