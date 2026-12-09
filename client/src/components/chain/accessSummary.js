import { GROUP_MODULES } from '../../config/groupModules.js';

/**
 * What an executive can actually DO, in words.
 *
 * The Team screen exists to answer one question — who can do what — and it
 * used to answer it with a number ("Branches: 2"). To find out whether your
 * CFO could approve expenses you had to open the editor and read a tick grid.
 * A list of people you cannot read is a worse tool than a spreadsheet.
 *
 * Deliberately DERIVED from the same GROUP_MODULES the picker and the server
 * share, rather than a hand-written map: a fourth copy of the permission
 * vocabulary would drift from the other three, and this one is the copy the
 * owner reads when deciding whether someone has too much.
 */

/** The one power worth calling out by name, because it moves money. */
const APPROVE_KEY = 'finance:approve';

/**
 * @param {string[]} permissions the member's chain ticks
 * @returns {{ label: string, full: boolean }[]} one entry per area they reach
 */
export function accessAreas(permissions) {
  const perms = Array.isArray(permissions) ? permissions : [];
  const areas = [];

  for (const mod of GROUP_MODULES) {
    const full = perms.includes(mod.key);
    const partial = !full && perms.some((p) => p.startsWith(`${mod.key}:`));
    if (!full && !partial) continue;

    // "Reports" reads better than "Reports (partial)" when they hold most of
    // it; the distinction that matters to an owner is full vs some, so say
    // exactly that rather than inventing a percentage.
    areas.push({ key: mod.key, label: mod.label, full });
  }
  return areas;
}

/** Do they hold the power to approve chain expenses? */
export function canApproveExpenses(permissions) {
  const perms = Array.isArray(permissions) ? permissions : [];
  return perms.includes(APPROVE_KEY) || perms.includes('finance');
}

/**
 * The branches they can open, by NAME.
 *
 * Falls back to the id only when a branch has been detached — the same
 * degradation the audit timeline uses, and for the same reason: a name the
 * owner recognises beats an identifier they do not.
 */
export function branchLabels(memberBranches, chainBranches) {
  return (memberBranches || []).map((g) => {
    const rid = String(g.restaurantId?._id || g.restaurantId || '');
    const match = (chainBranches || []).find((b) => String(b.restaurantId) === rid);
    return {
      id: rid,
      name: match?.name || rid,
      viewOnly: g.access === 'view',
    };
  });
}
