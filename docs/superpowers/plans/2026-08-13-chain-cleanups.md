# Chain Cleanups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove `GroupsPage`'s dark-mode classes, and turn four permission keys that govern nothing into an enforced invariant.

**Architecture:** Two independent cleanups. The second replaces a guard that checks one hardcoded key with one that iterates every key, using the `collectMountedPaths` route-stack walker already in the repo.

**Tech Stack:** Node 22 + Express 4 (ESM), `node:test`; React 18 + Vite + Tailwind, vitest.

## Global Constraints

- Server is ES modules — `import`/`export`, never `require`.
- Server tests: `node:test` + `node:assert/strict`, run from `server/` as `node --test <path>`.
- Client tests: from `client/`, `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run <path>`. There is no `test` npm script in `client/`.
- Do NOT run the server's full `npm test` — it hangs for pre-existing reasons.
- The client suite has ~16 pre-existing failures unrelated to this work. Establish which files fail BEFORE changing anything, and compare against that.
- No `dark:` Tailwind classes anywhere. No emoji — inline `<svg>` only.
- The four hollow keys are exactly: `marketing:campaigns`, `marketing:content`, `marketing:events`, `marketing:broadcast`. `reports:export` is **correct** — it is conjunctive by design.

---

### Task 1: Remove `GroupsPage`'s dark-mode classes

**Files:**
- Modify: `client/src/pages/superadmin/GroupsPage.jsx`
- Test: `client/src/pages/superadmin/__tests__/noDarkClasses.test.jsx` (create)

**Interfaces:** none — presentational only.

- [ ] **Step 1: Prove every `dark:` is paired before deleting any**

Run from the repo root:

```bash
grep -o 'class[Nn]ame="[^"]*dark:[^"]*"' client/src/pages/superadmin/GroupsPage.jsx
```

For each match, confirm a light counterpart of the SAME property sits on the same
element: `bg-*` beside `dark:bg-*`, `text-*` beside `dark:text-*`, `border-*` beside
`dark:border-*`, `divide-*` beside `dark:divide-*`.

If ANY `dark:` class has no light counterpart, STOP and report it — deleting it would
leave the element unstyled, which is worse than the bug being fixed. Do not invent a
light colour to pair it with; report and wait.

- [ ] **Step 2: Write the failing guard**

Create `client/src/pages/superadmin/__tests__/noDarkClasses.test.jsx`:

```jsx
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

/**
 * tailwind.config.js has no `darkMode` key, so Tailwind uses its `media`
 * default: a `dark:` class fires off the OPERATING SYSTEM's colour scheme
 * inside a shell that is light-only. A superadmin on a dark-mode Mac gets
 * white text on white panels.
 */
const DIR = path.resolve(__dirname, '..');

describe('superadmin pages carry no dark: classes', () => {
  it('finds the pages it is meant to be checking', () => {
    // Without this, the guard passes vacuously if the directory ever moves.
    const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.jsx'));
    expect(files.length).toBeGreaterThan(5);
    expect(files).toContain('GroupsPage.jsx');
  });

  it('has no dark: variant in any superadmin page', () => {
    const offenders = fs
      .readdirSync(DIR)
      .filter((f) => f.endsWith('.jsx'))
      .map((f) => [f, fs.readFileSync(path.join(DIR, f), 'utf8')])
      .filter(([, src]) => /\bdark:/.test(src))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});
```

- [ ] **Step 3: Run it, expect FAIL**

From `client/`: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/pages/superadmin/__tests__/noDarkClasses.test.jsx`
Expected: the second test FAILS listing `GroupsPage.jsx`; the first PASSES.

- [ ] **Step 4: Delete the dark half of every pair**

Remove each `dark:*` class from `GroupsPage.jsx`, leaving its light counterpart and the
surrounding whitespace tidy. Change nothing else — no restructuring, no colour changes to
the light classes.

- [ ] **Step 5: Run it, expect PASS**

Same command. Expected: 2 passed.

- [ ] **Step 6: Confirm the page still renders**

From `client/`: `npx vitest run src/pages/superadmin` — compare against the pre-existing
failure list captured before starting. No NEW failures.

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/superadmin/GroupsPage.jsx client/src/pages/superadmin/__tests__/noDarkClasses.test.jsx
git commit -m "fix(chain): drop GroupsPage's dark: classes, which fire off the OS into a light-only shell"
```

---

### Task 2: Mark the four hollow keys, and refuse to store them

**Files:**
- Modify: `server/src/config/groupModules.js`
- Modify: `client/src/config/groupModules.js`
- Modify: `client/src/components/owner/ModuleAccessPicker.jsx`
- Modify: `client/src/config/__tests__/groupModules.test.js`
- Test: `server/src/config/groupModulesComingSoon.test.js` (create)

**Interfaces:**
- Produces: a `comingSoon: true` property on module segment and action entries in both `GROUP_MODULES` mirrors.
- Produces: `sanitizeGroupPermissions` drops any `comingSoon` key.

- [ ] **Step 1: Write the failing server test**

Create `server/src/config/groupModulesComingSoon.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GROUP_MODULES,
  ALL_GROUP_PERMISSION_KEYS,
  sanitizeGroupPermissions,
} from './groupModules.js';

const HOLLOW = [
  'marketing:campaigns',
  'marketing:content',
  'marketing:events',
  'marketing:broadcast',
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

test('a real key that merely looks similar is untouched', () => {
  assert.deepEqual(sanitizeGroupPermissions(['marketing:reviews']), ['marketing:reviews']);
});
```

- [ ] **Step 2: Run it, expect FAIL**

From `server/`: `node --test src/config/groupModulesComingSoon.test.js`
Expected: FAIL — `comingSoonKeys()` returns `[]`.

- [ ] **Step 3: Mark the keys in the server config**

In `server/src/config/groupModules.js`, in the `marketing` module, add `comingSoon: true`
to the `campaigns`, `content` and `events` segments and to the `broadcast` action. Add a
comment above the marketing module:

```js
  // `comingSoon` marks a key that governs NO mounted route. An owner ticking it
  // would believe they granted something; they granted nothing. The guard in
  // groupModulesGovernance.test.js computes the hollow set from the live router
  // and asserts it matches these marks exactly, so a fifth one fails the build.
```

- [ ] **Step 4: Make `sanitizeGroupPermissions` drop them**

Replace the body of `sanitizeGroupPermissions` in `server/src/config/groupModules.js`:

```js
/** Every key marked `comingSoon` — grantable in shape, backed by nothing. */
const COMING_SOON_KEYS = new Set(
  GROUP_MODULES.flatMap((m) => [
    ...(m.segments || []).filter((s) => s.comingSoon).map((s) => `${m.key}:${s.key}`),
    ...(m.actions || []).filter((a) => a.comingSoon).map((a) => `${m.key}:${a.key}`),
  ]),
);

/** Drop anything that is not a real key, and de-duplicate. */
export function sanitizeGroupPermissions(input) {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set(ALL_GROUP_PERMISSION_KEYS);
  const clean = [
    ...new Set(
      input
        .map((k) => String(k ?? '').trim())
        // A permission for a feature that does not exist should be something
        // the database cannot hold, not merely something the UI declines to
        // offer — the UI is not the only writer.
        .filter((k) => valid.has(k) && !COMING_SOON_KEYS.has(k)),
    ),
  ];
  return clean.length ? clean : undefined;
}
```

- [ ] **Step 5: Run it, expect PASS**

From `server/`: `node --test src/config/groupModulesComingSoon.test.js`
Expected: PASS, 5 tests.

- [ ] **Step 6: Mirror the flag on the client**

Add the same `comingSoon: true` to `campaigns`, `content`, `events` and `broadcast` in
`client/src/config/groupModules.js`.

- [ ] **Step 7: Make the mirror drift guard carry the flag**

In `client/src/config/__tests__/groupModules.test.js`, extend `shape()` so a `comingSoon`
that drifted between the two copies is caught — it currently projects only key, label,
segments and actions:

```js
const shape = (mods) =>
  mods.map((m) => ({
    key: m.key,
    label: m.label,
    // `comingSoon` rides in the projection because a flag set on one side only
    // would silently re-open the tick in the UI while the server kept dropping
    // it — the exact class of drift this file exists to catch.
    segments: m.segments.map((s) => `${s.key}|${s.label}|${s.comingSoon ? 'soon' : ''}`),
    actions: (m.actions || []).map((a) => `${a.key}|${a.label}|${a.comingSoon ? 'soon' : ''}`),
  }));
```

- [ ] **Step 8: Disable the tick in the picker**

In `client/src/components/owner/ModuleAccessPicker.jsx`, both the segment map (~line 102)
and the action map (~line 123) render a `<label>` wrapping a checkbox. For an entry with
`comingSoon`, render the checkbox `disabled`, never checked, and append a *Coming soon*
note. Match the file's existing palette (`text-gray-700`, `text-gray-800`) — use
`text-gray-400` for the disabled row and a `text-[10px] uppercase tracking-wide` badge for
the note. No emoji.

- [ ] **Step 9: Write the client test**

Append to `client/src/config/__tests__/groupModules.test.js` — or create
`client/src/components/owner/__tests__/moduleAccessPickerComingSoon.test.jsx` — a test
that renders `<ModuleAccessPicker scope="group" value={[]} onChange={fn} />`, and asserts
the Campaigns checkbox is disabled while the Reviews checkbox is not.

- [ ] **Step 10: Run both suites**

```bash
cd server && node --test src/config/groupModulesComingSoon.test.js src/config/groupModules.test.js
cd ../client && source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config src/components/owner
```

- [ ] **Step 11: Bite-test the drift guard**

Remove `comingSoon: true` from `campaigns` in the CLIENT mirror only. Re-run the client
`src/config` suite — the mirror guard MUST fail. Restore, confirm green. Report both.

- [ ] **Step 12: Commit**

```bash
git add server/src/config/groupModules.js server/src/config/groupModulesComingSoon.test.js client/src/config/groupModules.js client/src/config/__tests__/groupModules.test.js client/src/components/owner/ModuleAccessPicker.jsx client/src/components/owner/__tests__/
git commit -m "fix(chain): four permission keys govern nothing — mark them, and refuse to store them"
```

---

### Task 3: The guard the old one claimed to be

**Files:**
- Create: `server/src/config/groupModulesGovernance.test.js`
- Modify: `server/src/config/groupModules.test.js` — replace the misnamed test

**Interfaces:** none — a test-only invariant.

- [ ] **Step 1: Write the guard**

Create `server/src/config/groupModulesGovernance.test.js`:

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { collectMountedPaths } from './routeCoverage.js';
import {
  GROUP_MODULES,
  ALL_GROUP_PERMISSION_KEYS,
  canAccessGroupPath,
} from './groupModules.js';

const METHODS = ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'];
const OID = '605c5f4e8f1b2c3d4e5f6a7b';

/**
 * Path parameters are NOT interchangeable placeholders. `:report` carries
 * MEANING to the matcher — it is compared against report names — so testing
 * `/group/reports/export/:report` literally reports `reports:export` as hollow
 * when it is in fact correct. Ids do not carry meaning; report names do.
 */
const SUBSTITUTIONS = {
  ':report': ['sales', 'expenses', 'discounts', 'offers', 'leaderboard', 'payments'],
  ':type': ['daily', 'monthly'],
  ':rid': [OID],
  ':mid': [OID],
  ':tid': [OID],
  ':expenseId': [OID],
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

function concretePaths() {
  return collectMountedPaths(app, '/api/v1/group')
    .map((p) => p.slice('/api/v1'.length))
    .flatMap(expand);
}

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
 * 1. The shell bootstrap paths (/group/me, /group/resume) are open to
 *    EVERYONE. Without the `[]` comparison every key scores a floor of 15
 *    path/method pairs and nothing ever looks hollow — the first version of
 *    this computation reported zero hollow keys against a config with four.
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
  // Asserting only that the hollow list is empty passes vacuously when
  // collectMountedPaths returns [] — the guard would report success while
  // checking nothing. Express internals change; a blind guard is worse than
  // no guard.
  const raw = collectMountedPaths(app, '/api/v1/group').map((p) => p.slice('/api/v1'.length));
  assert.ok(raw.length >= 30, `walker found only ${raw.length} group paths`);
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
    `Hollow keys and coming-soon marks disagree.\n` +
      `  computed hollow: ${hollow.join(', ') || '(none)'}\n` +
      `  marked soon:     ${markedComingSoon().join(', ') || '(none)'}`,
  );
});
```

- [ ] **Step 2: Run it, expect PASS**

From `server/`: `node --test src/config/groupModulesGovernance.test.js`
Expected: PASS, 4 tests. If the last one fails, the marks and the routes genuinely
disagree — read the message and fix the config, not the test.

- [ ] **Step 3: Bite-test it three ways**

Each mutation, then restore and re-confirm green. Report all three outcomes.

1. **A fifth unbacked key:** add `{ key: 'loyalty', label: 'Loyalty' }` (no `comingSoon`)
   to the `marketing` segments. The last test MUST fail naming `marketing:loyalty`.
2. **A mark with no cause:** add `comingSoon: true` to `marketing:reviews`, which has a
   real route. The last test MUST fail — a mark that is not earned is also drift.
3. **The walker goes blind:** change the prefix in `concretePaths` to
   `/api/v1/nonexistent`. The first test MUST fail, not the last.

If a mutation leaves everything green, the guard is not checking what its name says —
report it rather than moving on.

- [ ] **Step 4: Replace the misnamed test**

In `server/src/config/groupModules.test.js`, the test named
`'no hollow ticks: every key governs at least one real path'` has a one-line body checking
one hardcoded key. Rename it to what it actually does and point at the real guard:

```js
  test('an invalid key is dropped rather than stored', () => {
    // The real "no hollow ticks" invariant lives in
    // groupModulesGovernance.test.js, which computes the hollow set from the
    // live router and compares it against the comingSoon marks. This one only
    // checks that sanitize rejects a key that is not in the config at all.
    assert.equal(sanitizeGroupPermissions(['branches:view']), undefined);
  });
```

- [ ] **Step 5: Run the whole config suite**

From `server/`:
```bash
node --test src/config/groupModules.test.js src/config/groupModulesGovernance.test.js src/config/groupModulesComingSoon.test.js src/config/routeCoverage.test.js
```
Expected: all PASS.

- [ ] **Step 6: Confirm the app still links**

From `server/`: `node -e "import('./src/app.js').then(()=>console.log('LINK_OK'))"`
Expected: `LINK_OK`.

- [ ] **Step 7: Commit**

```bash
git add server/src/config/groupModulesGovernance.test.js server/src/config/groupModules.test.js
git commit -m "test(chain): compute the hollow-tick set from the live router instead of asserting one key"
```

---

## Final verification

- [ ] Server: `node --test src/config/groupModules.test.js src/config/groupModulesGovernance.test.js src/config/groupModulesComingSoon.test.js src/config/routeCoverage.test.js src/controllers/groupMarketingRoutes.test.js`
- [ ] Client: `source ~/.nvm/nvm.sh && nvm use 22 && npx vitest run src/config src/components/owner src/pages/superadmin` — compare against the failure list captured before Task 1.
- [ ] `grep -rn "dark:" client/src/pages/superadmin/` returns nothing.
- [ ] App links: `node -e "import('./src/app.js').then(()=>console.log('LINK_OK'))"` from `server/`.
