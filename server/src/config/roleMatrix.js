/**
 * What each built-in role can actually reach, per area.
 *
 * DERIVED from the route files by deriveRoleMatrix.js — do not hand-edit. A
 * test re-derives it and fails if the two disagree, so this cannot quietly rot
 * as routes change. Regenerate with: npm run gen:role-matrix
 *
 * This is what makes the Access panel honest: opening it for a Kitchen member
 * shows the access Kitchen genuinely has, already selected, instead of a row of
 * Nones that imply they can do nothing.
 *
 *   full    the role has at least one write route in the area
 *   choose  reads only
 *   none    cannot reach the area at all
 */
export const ROLE_MATRIX = {
  orders: {
    manager: "full",
    supervisor: "full",
    kitchen: "full",
    cashier: "full",
    captain: "full",
    accountant: "none"
  },
  menu: {
    manager: "full",
    supervisor: "choose",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  inventory: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  reports: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "choose"
  },
  cash: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "full",
    captain: "none",
    accountant: "full"
  },
  guests: {
    manager: "full",
    supervisor: "choose",
    kitchen: "none",
    cashier: "choose",
    captain: "none",
    accountant: "none"
  },
  team: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  },
  settings: {
    manager: "full",
    supervisor: "none",
    kitchen: "none",
    cashier: "none",
    captain: "none",
    accountant: "none"
  }
};

/** The permission keys a member of this role effectively holds today. */
export function permissionsForRole(role) {
  const out = [];
  for (const [modKey, byRole] of Object.entries(ROLE_MATRIX)) {
    const level = byRole[role];
    if (level === 'full') out.push(modKey);
    else if (level === 'choose') out.push(`${modKey}:view`);
  }
  return out;
}
