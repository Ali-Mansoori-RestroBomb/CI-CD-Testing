# Chain Cleanups — Design

**Date:** 2026-08-13
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Scope:** two cleanups that close out chain work before the six feature sub-projects

---

## Why these two together

Both are debt the chain console shipped with, and both are cheap. They are grouped
because neither justifies its own branch, not because they are related.

---

## 1 · `GroupsPage` dark-mode classes

`client/src/pages/superadmin/GroupsPage.jsx` carries **33 `dark:` variants**. It is the
only page under `client/src/pages/superadmin/` that uses them.

The app has **no `darkMode` key** in `tailwind.config.js`, so Tailwind falls back to its
`media` default: every `dark:` class fires off the *operating system's* colour scheme
inside a shell that is otherwise light-only. A superadmin on a dark-mode Mac gets white
text on white panels.

**Fix:** delete the `dark:` half of each pair.

Every variant sampled is paired with a light class on the same element
(`bg-white dark:bg-neutral-900`, `text-neutral-900 dark:text-neutral-100`,
`border-neutral-300 dark:border-neutral-700`), so removing the dark half leaves a working
light style rather than an unstyled element. **All 33 must be confirmed paired before
deletion** — an unpaired `dark:`-only class would leave its element with no styling at
all, which is a worse bug than the one being fixed.

No behaviour changes, so no new test. The guard is the existing `dark:` grep, extended to
cover the superadmin directory.

---

## 2 · Hollow permission ticks

### What is actually wrong

`server/src/config/groupModules.js` declares module segments and action keys that a chain
owner can grant to an executive. **Four of them govern no route at all:**

| Key | Declared as |
|---|---|
| `marketing:campaigns` | Campaigns |
| `marketing:content` | Content calendar |
| `marketing:events` | Events |
| `marketing:broadcast` | Send campaigns to customers |

The first three are segments with no endpoints behind them. The fourth is the *action* key
for those segments — hollow because the feature it modifies does not exist.

An owner ticking any of these believes they granted something. They granted nothing. The
inverse error — believing you *restricted* something you did not — is the one the module
system exists to prevent, and this is the same class of lie pointed the other way.

### Why the existing guard missed it

Two guards sit in `server/src/config/groupModules.test.js`:

- **`no hollow ticks: every key governs at least one real path`** — its entire body is
  `assert.equal(sanitizeGroupPermissions(['branches:view']), undefined)`. It checks **one
  hardcoded key**. The name describes a guard that was never written.
- **`DRIFT GUARD: every mounted group route resolves to a module`** — runs the *other*
  direction. It catches a route with no permission. It structurally cannot catch a
  permission with no route.

So the asymmetry is the bug: one direction is guarded, the other is named-but-not-guarded.

### The fix

**a. Mark the four keys.** Add `comingSoon: true` to those segments and that action in
**both** `groupModules.js` mirrors (server and `client/src/config/`). Extend the client
mirror drift guard's `shape()` helper to carry the flag — it currently projects only
`key`, `label`, `segments` and `actions`, so a `comingSoon` that drifted between the two
copies would go unnoticed, which is precisely the failure that guard exists to catch.

**b. Refuse to store them.** `sanitizeGroupPermissions` drops a `comingSoon` key. A
permission for a feature that does not exist should be something the database cannot
hold, not merely something the UI declines to offer.

**c. Show them honestly.** `ModuleAccessPicker.jsx` renders a `comingSoon` segment
disabled, labelled *Coming soon*.

**d. Write the guard the existing one claims to be.** Iterate **every** key in
`ALL_GROUP_PERMISSION_KEYS` and assert each governs at least one mounted path, with
`comingSoon` keys as the only permitted exception — and assert that exception set matches
the computed hollow set **exactly**, so a fifth unbacked permission fails the build
instead of shipping.

### Three things that make the guard wrong if missed

Each of these was hit while computing the real list, and each produced a confidently
wrong answer.

**1. Subtract what an empty tick list already opens.** The shell bootstrap paths
(`/group/me`, `/group/me/password`, `/group/resume`) are open to everyone. A naive
`canAccessGroupPath([key], path, method)` scores every key a floor of 15 path/method
pairs, so **nothing ever looks hollow** — the first version of this probe reported zero
hollow keys. A key governs a path only when it opens something `[]` does not.

**2. Substitute realistic path parameters.** `collectMountedPaths` returns
`/group/reports/export/:report`, and the `:report` segment carries **meaning** to the
matcher — it is compared against report names. Tested against the literal placeholder,
`reports:export` reports as hollow. Tested against `/group/reports/export/sales` it is
correctly governed. The existing drift guard's `.replace(/:[a-zA-Z]+/g, 'ID')` is fine for
*module resolution* but destroys *governance* checks. The guard needs a small substitution
table: `:report` → each report name, `:type` → each sales sub-type, and id-shaped params
→ a valid ObjectId string.

**3. Count conjunctive grants.** `reports:export` grants nothing alone **by design** — it
narrows an existing grant, so export requires the export key *and* the report's own key.
A guard testing keys only in isolation would fail on a correct key. The test is whether
`[other, key]` opens something `[other]` does not.

Miss (1) and the guard passes vacuously. Miss (2) or (3) and it fails on
`reports:export`, which is correct code.

---

## Testing

- **The guard is itself bite-tested**: add a fifth unbacked key to the module config and
  confirm the guard fails; remove a real route and confirm the guard fails; restore both.
  A guard this indirect is exactly the kind that passes while checking nothing —
  seventeen tests on this branch have done so.
- **The walker must be proven non-blind**, as the existing drift guard already does:
  assert a minimum mounted-path count and the presence of known golden paths, so an
  Express internals change degrades to a failure rather than a silent pass.
- `sanitizeGroupPermissions` drops each of the four keys and keeps every other.
- The client mirror drift guard fails when `comingSoon` is set on one side only.
- `ModuleAccessPicker` renders a `comingSoon` segment disabled and labelled; ticking it is
  not possible.
- `dark:` grep over `client/src/pages/superadmin/` returns nothing.

## Out of scope

Building campaigns, content or events. Marking them honestly is the fix; building them is
a product decision that overlaps the existing Marketing Kit tier and the marketing-calendar
work on another branch.
