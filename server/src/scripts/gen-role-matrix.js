/**
 * Regenerate src/config/roleMatrix.js from the route files, and copy it to the
 * client so both halves describe the same system.
 *
 * Run after changing a route's guard: `npm run gen:role-matrix`.
 * The roleMatrix test fails until you do, which is the point.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deriveRoleMatrix } from '../config/deriveRoleMatrix.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER_OUT = path.resolve(HERE, '../config/roleMatrix.js');
const CLIENT_OUT = path.resolve(HERE, '../../../client/src/config/roleMatrix.js');

const { modules, features } = deriveRoleMatrix();
const j = (o) => JSON.stringify(o, null, 2).replace(/"([a-z][a-z0-9-]*)":/g, (m, k) => (/^[a-z][a-z0-9]*$/.test(k) ? `${k}:` : m));

const file = `/**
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
export const ROLE_MATRIX = ${j(modules)};

/** The same, one level down: what each role can reach FEATURE by feature. */
export const FEATURE_MATRIX = ${j(features)};

/**
 * The permission keys a member of this role effectively holds today.
 *
 * Whole-module key when the role reaches every feature in it; otherwise the
 * individual feature keys. A feature key cannot over-grant for a built-in role:
 * permissions only RESTRICT, so the role's own gate still refuses any write it
 * never allowed.
 */
export function permissionsForRole(role) {
  const out = [];
  for (const [modKey, byFeature] of Object.entries(FEATURE_MATRIX)) {
    // An unknown role has no entry at all — treat that as 'none', or it reads
    // as "reaches everything" and the panel would grant a stranger the lot.
    const levels = Object.entries(byFeature).map(([f, byRole]) => [f, byRole[role] || 'none']);
    const reachable = levels.filter(([, l]) => l !== 'none');
    if (!reachable.length) continue;
    if (ROLE_MATRIX[modKey][role] === 'full') out.push(modKey);
    else for (const [f] of reachable) out.push(\`\${modKey}:\${f}\`);
  }
  return out;
}
`;

fs.writeFileSync(SERVER_OUT, file);
fs.writeFileSync(CLIENT_OUT, file);
console.log('roleMatrix.js regenerated (server + client)');
