import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUP_MODULES,
  ALL_GROUP_PERMISSION_KEYS,
  sanitizeGroupPermissions,
} from './groupModules.js';

/**
 * The chain permission keys that govern no mounted route. Computed from
 * the live router by groupModulesGovernance.test.js; hardcoded here so the two
 * files have to agree independently rather than sharing one derivation that
 * could be wrong in both.
 *
 * `finance:purchases` joined this list with the chain supplier-credit slice:
 * the chain purchase ledger view it will govern is a later slice, so for now
 * it is grantable-in-shape and backed by nothing, same as the marketing four.
 */
const HOLLOW = [
  'finance:purchases',
  'marketing:broadcast',
  'marketing:campaigns',
  'marketing:content',
  'marketing:events',
];

/** Every key marked comingSoon, derived from the config rather than hardcoded. */
function comingSoonKeys() {
  const out = [];
  for (const m of GROUP_MODULES) {
    for (const s of m.segments || []) if (s.comingSoon) out.push(`${m.key}:${s.key}`);
    for (const a of m.actions || []) if (a.comingSoon) out.push(`${m.key}:${a.key}`);
  }
  return out.sort();
}

test('exactly the four unbacked keys are marked coming soon', () => {
  assert.deepEqual(comingSoonKeys(), [...HOLLOW].sort());
});

test('a coming-soon key is still a known key, so nothing else breaks', () => {
  // It stays in ALL_GROUP_PERMISSION_KEYS: the drift guard and the module
  // resolver both walk that list, and removing the key outright would make
  // the marketing module's own routes unresolvable.
  for (const k of HOLLOW) assert.ok(ALL_GROUP_PERMISSION_KEYS.includes(k), k);
});

test('a coming-soon key cannot be stored', () => {
  assert.equal(sanitizeGroupPermissions(['marketing:campaigns']), undefined);
  assert.equal(sanitizeGroupPermissions(['marketing:broadcast']), undefined);
});

test('it drops only the coming-soon keys, keeping the rest of the grant', () => {
  assert.deepEqual(
    sanitizeGroupPermissions(['marketing:view', 'marketing:campaigns', 'finance:pnl']),
    ['marketing:view', 'finance:pnl'],
  );
});

test('a real key in the same module is untouched', () => {
  assert.deepEqual(sanitizeGroupPermissions(['marketing:reviews']), ['marketing:reviews']);
});
