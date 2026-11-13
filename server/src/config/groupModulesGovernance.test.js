import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import {
  GROUP_MODULES,
  ALL_GROUP_PERMISSION_KEYS,
  canAccessGroupPath,
} from './groupModules.js';

/**
 * The invariant the neighbouring drift guard cannot express.
 *
 * `groupModules.test.js` asserts every mounted ROUTE resolves to a module —
 * it catches a route nobody governs. This asserts the inverse: every KEY
 * governs a route. Without it, a permission can promise a feature that does
 * not exist, which is how marketing:campaigns, :content, :events and
 * :broadcast shipped as ticks an owner could grant to no effect.
 */

const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];
const OID = '605c5f4e8f1b2c3d4e5f6a7b';

/**
 * Path parameters are NOT interchangeable placeholders. `:report` carries
 * MEANING to the matcher — it is compared against report names — so testing
 * `/group/reports/export/:report` literally reports `reports:export` as hollow
 * when it is in fact correct. Ids carry no meaning; report names do.
 */
const SUBSTITUTIONS = {
  ':report': ['sales', 'expenses', 'discounts', 'offers', 'leaderboard', 'payments'],
  ':type': ['daily', 'monthly'],
  ':rid': [OID],
  ':mid': [OID],
  ':tid': [OID],
  ':id': [OID],
  ':expenseId': [OID],
  ':taskId': [OID],
  ':ruleId': [OID],
  ':caseId': [OID],
};

function expand(pathname) {
  let out = [pathname];
  for (const [param, values] of Object.entries(SUBSTITUTIONS)) {
    const next = [];
    for (const p of out) {
      if (p.includes(param)) next.push(...values.map((v) => p.replace(param, v)));
      else next.push(p);
    }
    out = next;
  }
  return out;
}

const rawPaths = () =>
  collectMountedPaths(app, '/api/v1/group').map((p) => p.slice('/api/v1'.length));

const concretePaths = () => rawPaths().flatMap(expand);

function markedComingSoon() {
  const out = [];
  for (const m of GROUP_MODULES) {
    for (const s of m.segments || []) if (s.comingSoon) out.push(`${m.key}:${s.key}`);
    for (const a of m.actions || []) if (a.comingSoon) out.push(`${m.key}:${a.key}`);
  }
  return out.sort();
}

/**
 * A key GOVERNS a path when holding it opens something that not holding it
 * would leave shut. Two subtleties, each of which silently breaks this:
 *
 * 1. The shell bootstrap paths (/group/me, /group/me/password, /group/resume)
 *    are open to EVERYONE. Without the `[]` comparison every key scores a
 *    floor of 15 path/method pairs and nothing ever looks hollow — the first
 *    version of this computation reported ZERO hollow keys against a config
 *    that had four.
 * 2. Some keys grant nothing ALONE by design. `reports:export` narrows an
 *    existing grant: export needs the export key AND the report's own key.
 *    Testing keys only in isolation fails on correct code.
 */
function governsSomething(key, paths) {
  for (const p of paths) {
    for (const m of METHODS) {
      if (canAccessGroupPath([key], p, m) && !canAccessGroupPath([], p, m)) return true;
      for (const other of ALL_GROUP_PERMISSION_KEYS) {
        if (other === key) continue;
        if (canAccessGroupPath([other, key], p, m) && !canAccessGroupPath([other], p, m)) {
          return true;
        }
      }
    }
  }
  return false;
}

test('the route walker is not blind', () => {
  // Asserting only that the hollow list matches passes vacuously when
  // collectMountedPaths returns [] — every key would look hollow, and if the
  // marks happened to be empty too the guard would report success while
  // checking nothing. Express internals change; a blind guard is worse than
  // no guard.
  const raw = rawPaths();
  assert.ok(raw.length >= 30, `walker found only ${raw.length} group paths — it has gone blind`);
  for (const golden of [
    '/group/summary',
    '/group/finance/pnl',
    '/group/offers',
    '/group/reports/export/:report',
  ]) {
    assert.ok(raw.includes(golden), `walker lost a known route: ${golden}`);
  }
});

test('substitution reaches the paths whose parameters carry meaning', () => {
  const paths = concretePaths();
  assert.ok(paths.includes('/group/reports/export/sales'), 'no concrete export path');
  assert.ok(!paths.some((p) => p.includes(':')), 'a parameter survived substitution');
});

test('a conjunctive key is not mistaken for a hollow one', () => {
  // reports:export is the proof case: nothing alone, everything in company.
  const paths = concretePaths();
  assert.equal(canAccessGroupPath(['reports:export'], '/group/reports/export/sales', 'GET'), false);
  assert.equal(
    canAccessGroupPath(['reports:sales', 'reports:export'], '/group/reports/export/sales', 'GET'),
    true,
  );
  assert.equal(governsSomething('reports:export', paths), true);
});

test('NO HOLLOW TICKS: every key governs a real path, or is marked coming soon', () => {
  const paths = concretePaths();
  const hollow = ALL_GROUP_PERMISSION_KEYS.filter((k) => !governsSomething(k, paths)).sort();
  assert.deepEqual(
    hollow,
    markedComingSoon(),
    'Hollow keys and coming-soon marks disagree.\n' +
      `  computed hollow: ${hollow.join(', ') || '(none)'}\n` +
      `  marked soon:     ${markedComingSoon().join(', ') || '(none)'}\n` +
      '  A key in the first list only: it governs nothing — build the route or mark it.\n' +
      '  A key in the second list only: it now has a route — drop the comingSoon flag.',
  );
});
