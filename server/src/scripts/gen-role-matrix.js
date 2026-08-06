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

const body = JSON.stringify(deriveRoleMatrix(), null, 2).replace(/"([a-z]+)":/g, '$1:');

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
export const ROLE_MATRIX = ${body};

/** The permission keys a member of this role effectively holds today. */
export function permissionsForRole(role) {
  const out = [];
  for (const [modKey, byRole] of Object.entries(ROLE_MATRIX)) {
    const level = byRole[role];
    if (level === 'full') out.push(modKey);
    else if (level === 'choose') out.push(\`\${modKey}:view\`);
  }
  return out;
}
`;

fs.writeFileSync(SERVER_OUT, file);
fs.writeFileSync(CLIENT_OUT, file);
console.log('roleMatrix.js regenerated (server + client)');
