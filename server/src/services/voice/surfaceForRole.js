/**
 * Contract C3 — role is the surface.
 *
 * Which grammar a voice utterance is matched against ('floor' | 'kitchen') is
 * decided by WHO is speaking (`req.user.role`), never by which endpoint the
 * audio arrived on. Before this, the surface was hardcoded per endpoint, so a
 * chef on the app got the captain's grammar. Agreed once, read everywhere —
 * every voice path resolves its surface through this function.
 *
 * Spec: docs/superpowers/plans/2026-10-08-chotu-diwali-team-plan.md §4 (C3).
 */
export const ROLE_SURFACE = Object.freeze({
  owner: 'floor',
  manager: 'floor',
  supervisor: 'floor',
  captain: 'floor',
  cashier: 'floor',
  kitchen: 'kitchen',
});

/**
 * @param {string} role  req.user.role
 * @param {{ fallback?: 'floor'|'kitchen'|null }} [opts]
 *   Used only for a role C3 does not name (a custom role, a device principal).
 *   A C3 role always wins over it.
 * @returns {'floor'|'kitchen'|null}
 */
export function surfaceForRole(role, { fallback = null } = {}) {
  return Object.hasOwn(ROLE_SURFACE, role) ? ROLE_SURFACE[role] : fallback;
}
