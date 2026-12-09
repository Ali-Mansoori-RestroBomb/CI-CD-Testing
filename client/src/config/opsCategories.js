/**
 * Mirrors server/src/services/opsCategory.service.js's key-generation rule
 * and section cap — the SERVER is the source of truth and enforces both
 * (`categoryProblem` in opsProcess.controller.js refuses a save over the cap
 * or with a task pointing at a key that does not exist); this copy exists
 * only so the builder (CategoryEditor.jsx) can mint a stable key the instant
 * "Add section" is clicked and hide the Add control once a process is
 * already at the cap, without a round trip to find out.
 *
 * Not imported directly from the server file for the same reason
 * OpsBuilder.jsx's own AUTO_SOURCES mirror isn't: this is a client bundle,
 * and that file lives in the server package. A drift guard
 * (__tests__/opsCategories.test.js) imports the real server module — which
 * a vitest/node environment CAN do, unlike the browser bundle — and checks
 * this copy against it directly rather than by inspection.
 */

export const MAX_CATEGORIES = 12;

/** A URL-ish slug of the label, unique against `taken`. Keep in lockstep with
 *  `categoryKeyFor` in server/src/services/opsCategory.service.js — the two
 *  must produce identical output for identical input, since the server is
 *  what actually persists (and validates) whatever key this mints. */
export function categoryKeyFor(label, taken = []) {
  const base =
    String(label ?? '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      // A label of only punctuation or emoji slugs to '' — an empty key would
      // make every task in that category unreachable, so fall back.
      || 'section';
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.includes(candidate)) return candidate;
  }
}
