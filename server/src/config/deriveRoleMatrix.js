import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MODULES, moduleForPath } from './modules.js';

/**
 * Work out, from the ACTUAL route files, what each built-in role can reach.
 *
 * The Access panel shows a member's current access with the right levels already
 * selected. Hand-writing that table would make it a guess, and a guess that
 * drifts is worse than nothing — an owner would trust a screen that lied about
 * who can do what. So it is derived from the routes, checked in as
 * roleMatrix.js, and a test re-derives it to prove the two still agree.
 *
 * Not used at request time; only by that test and the regeneration script.
 */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_DIR = path.resolve(HERE, '../routes');

/** Guard name → the roles it admits. Mirrors auth.middleware.js. */
export const GUARD_ROLES = {
  requireOwner: ['owner'],
  requireRestaurantOwner: ['owner'],
  requireOwnerOrManager: ['owner', 'manager'],
  requireOwnerOrAccountant: ['owner', 'accountant'],
  requireOrdersTableMap: ['owner', 'manager', 'supervisor'],
  requireKitchen: ['owner', 'manager', 'supervisor', 'kitchen'],
  requireCaptain: ['owner', 'manager', 'captain'],
  requireBilling: ['owner', 'manager', 'cashier'],
  requireTableMapOrBilling: ['owner', 'manager', 'supervisor', 'cashier'],
  requireReports: ['owner', 'manager', 'accountant'],
  requireExpenseAccess: ['owner', 'manager', 'cashier', 'accountant'],
  requireOrdersOps: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier'],
  requireStaffPushSubscribe: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'],
  requireRestaurant: ['owner', 'manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'],
};

export const BUILT_IN_ROLES = ['manager', 'supervisor', 'kitchen', 'cashier', 'captain', 'accountant'];

/**
 * @returns {{[module: string]: {[role: string]: 'none'|'choose'|'full'}}}
 *   'full'   the role has at least one write route in the area
 *   'choose' reads only
 *   'none'   cannot reach the area at all
 */
/**
 * Guard arrays a route file aliases locally, e.g.
 *   const gate = [requireOwnerOrManager, requireActivePlan, requirePlanFeature('x')];
 *
 * 45 routes use these. Reading only literal guard names made them invisible,
 * which silently scored them as ungoverned and under-reported what a role can
 * do — so the panel would have narrowed an accountant on save.
 */
function aliasRoles(src) {
  const out = {};
  const rx = /const\s+([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*)\]/g;
  let m;
  while ((m = rx.exec(src))) {
    const [, name, body] = m;
    const guards = Object.keys(GUARD_ROLES).filter((g) => new RegExp(`\\b${g}\\b`).test(body));
    if (guards.length) out[name] = guards;
  }
  return out;
}

/** Roles named directly in an inline requireRestaurantRole('owner','manager',…). */
function inlineRoles(tail) {
  const m = /requireRestaurantRole\(([^)]*)\)/.exec(tail);
  if (!m) return null;
  const roles = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
  return roles.length ? roles : null;
}

export function deriveRoleMatrix() {
  const unclassified = [];
  const seen = {};
  for (const m of MODULES) {
    seen[m.key] = {};
    for (const r of BUILT_IN_ROLES) seen[m.key][r] = { read: false, write: false };
  }

  for (const file of readdirSync(ROUTES_DIR).filter((f) => f.endsWith('.js'))) {
    const src = readFileSync(path.join(ROUTES_DIR, file), 'utf8');
    const aliases = aliasRoles(src);
    const rx = /router\.(get|post|patch|put|delete)\(\s*'([^']+)'([\s\S]*?)\);/g;
    let m;
    while ((m = rx.exec(src))) {
      const [, verb, routePath, tail] = m;
      const parts = routePath.split('/').filter(Boolean);
      // Only restaurant-scoped routes carry a role gate we can attribute.
      if (!parts.length || !parts[0].startsWith(':')) continue;
      // Resolve through the SAME function the request path uses at runtime, so
      // the derived table and the live gate can never disagree — including the
      // self-service exemptions (/staff/push-subscribe, /staff/names).
      const probe = `/rid/${parts.slice(1).join('/')}`;
      const mod = moduleForPath(probe);
      if (!mod) continue;

      const guards = Object.keys(GUARD_ROLES).filter((g) => new RegExp(`\\b${g}\\b`).test(tail));
      // …plus any locally aliased guard array the route spreads.
      for (const [name, gs] of Object.entries(aliases)) {
        if (new RegExp(`\\b${name}\\b`).test(tail)) guards.push(...gs);
      }
      const inline = inlineRoles(tail);

      if (!guards.length && !inline) {
        // Refuse to guess. A route we cannot classify would be scored as
        // ungoverned, quietly under-reporting what a role can do — and the
        // Access panel would then narrow that person the moment it is saved.
        unclassified.push(`${file}: ${verb.toUpperCase()} ${routePath}`);
        continue;
      }

      // Guards run in SERIES, so a role must satisfy every one of them.
      let allowed = inline ? new Set(inline) : null;
      for (const g of guards) {
        const set = new Set(GUARD_ROLES[g]);
        allowed = allowed === null ? set : new Set([...allowed].filter((r) => set.has(r)));
      }

      for (const r of BUILT_IN_ROLES) {
        if (!allowed.has(r)) continue;
        seen[mod][r].read = true;
        if (verb !== 'get') seen[mod][r].write = true;
      }
    }
  }

  if (unclassified.length) {
    throw new Error(
      `deriveRoleMatrix: ${unclassified.length} route(s) have no recognisable role guard.\n`
      + 'Add the guard to GUARD_ROLES, or give the route one. Guessing would make the\n'
      + 'Access panel under-report and silently narrow people on save.\n  '
      + unclassified.join('\n  ')
    );
  }

  const out = {};
  for (const m of MODULES) {
    out[m.key] = {};
    for (const r of BUILT_IN_ROLES) {
      const c = seen[m.key][r];
      out[m.key][r] = c.write ? 'full' : c.read ? 'choose' : 'none';
    }
  }
  return out;
}

/** The matrix as the permission keys a member of that role effectively holds. */
export function permissionsForRole(matrix, role) {
  const out = [];
  for (const [modKey, byRole] of Object.entries(matrix)) {
    const level = byRole[role];
    if (level === 'full') out.push(modKey);
    else if (level === 'choose') out.push(`${modKey}:view`);
  }
  return out;
}
