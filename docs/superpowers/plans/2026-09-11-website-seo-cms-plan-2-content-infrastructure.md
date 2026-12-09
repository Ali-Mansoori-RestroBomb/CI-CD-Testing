# Website SEO CMS — Plan 2: Content-Editing Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build everything a page needs before its copy can move into the CMS — schema-described content, a validator that keeps editors to copy and safe lists, the editorial policy engine, a schema-driven editor form, preview builds on a separate site, and schema migrations — so each cutover wave (Plans 3–5) only has to write its pages' schemas, reshape their data and flip them.

**Architecture:** Page schemas are plain-data descriptors in `server/src/cms/pure/schemas/`, built with helpers from `pure/fields.js`. `pure/validate.js` checks content at two levels (shape on save, complete on submit) against the page's live content, and `pure/pageCheck.js` adds SEO rules and `pure/policy/` content policy for approve and every build. `sitePage.service.js` gains content saves, a preview build on submit, and a migration pass. `SiteBuild` gains a `kind`; the runner publishes preview builds into `website/preview` (never `current`) with analytics off, a banner, `noindex` and a disallow-all `robots.txt`. The website's prebuild snapshot fetches `?mode=live|preview`, checks schema versions, and runs the same `checkPage`; pages read content through `getPage(route)`, which returns CMS content or the code export with tokens resolved. The dashboard renders any schema with `<SchemaForm>`.

**Tech Stack:** Node 24 ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server` + `supertest` (server), Next.js 16 static export (`output: 'export'`), React 19 + Vite + Vitest + Testing Library + happy-dom (client).

**Spec:** `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md`

**This is Plan 2 of 5.** Plan 1 (SEO foundations) is complete on this branch. Plans 3–5 are the cutover waves; after Task 1 of this plan, wave 1 is `/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog`.

## Global Constraints

- All work happens in the worktree `/Users/swatitiwari/Desktop/restrobomb-crm` on branch `feature/website-cms-crm`. Never touch `/Users/swatitiwari/Desktop/restrobomb`.
- Leave the pre-existing uncommitted change to `website/scripts/migrate-blog-to-cms.test.mjs` alone; never stage it. Never run `git stash`, `git checkout -- <file>`, `git reset` or `git clean`.
- `server/src/cms/pure/` files import nothing from outside `server/src/cms/pure/` (enforced by `purity.test.js`, which also scans subdirectories). No `node:` imports there either.
- Website files that plain Node imports (tests, scripts, anything under `lib/` or `data/` a test reaches) use explicit `.js` extensions on relative imports.
- Website tests must live at `website/lib/*.test.js` — `npm test` runs `node --test lib/*.test.js` and nothing else.
- Non-test website source must not contain a `₹` figure other than `₹6,500` (`website/lib/pricing.test.js` sweeps `app`, `components`, `data`, `lib`). **Price is not editable in the CMS.**
- A page schema is plain data. The only function it may carry is `migrate(content, fromVersion)`, which `serializeSchema` drops before the schema is sent to the editor.
- Validation levels (spec, "Validation and policy"): **shape** blocks every draft save; **complete** (shape + required + list `min`) blocks submit; **policy** (complete + SEO rules + content policy) blocks approve and every live build, and is warnings-only in a preview build.
- Editors change copy and safe lists. A locked value must equal live; a fixed list keeps live's length and order. The server refuses anything else.
- Violations use the API shape `{ rule, field, message }`. SEO fields keep their bare names (`metaTitle`…). Content fields are `content.<path>`, with paths written `hero.title`, `categories[2].questions[0].a`. Status codes: shape failures 400, policy failures 422, stale `draftRevision` 409.
- Tokens: `{priceFrom}`, `{pricePeriod}`, `{priceLine}`, `{outletsLive}` anywhere; `{competitorName}` on `/vs/*` only; a schema lists the tokens it permits, and any other token is a validation error.
- A preview build never touches `website/current`. `SITE_PREVIEW=1` makes every page `noindex, nofollow`, drops the Plausible and GA4 scripts, shows a fixed "PREVIEW — not live" banner, and `robots.txt` disallows everything. `claimNextBuild` claims a pending live build before any pending preview build.
- Permissions: `content` = save, submit, discard, request a preview. `content_publish` (and `root`) = also approve, reject. Reuse `canPublish` from `server/src/services/blogPost.service.js`.
- Commit after every task with a Conventional Commit message ending in:
  ```
  Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01TbRi2agHxTu6BRVj3qQ4fe
  ```

**Test commands** (this environment):
- server, from `server/`: `node --test <file> [<file> …]` — pass files or globs, never a bare directory (`node --test src/cms/pure/` fails here; `node --test src/cms/pure/*.test.js src/cms/pure/**/*.test.js` works).
- website, from `website/`: `npm test`.
- client, from `client/`: `npx vitest run <files or dirs>`. Never run the full client `npm test` — it hangs in this environment. `npx vitest run src/pages/superadmin src/layouts` has 4 failures on the base commit that this plan does not touch (`finderInsights/format.test.js`, `GroupLayout.test.jsx`, `OwnerLayout.notifications.test.jsx` ×3); any other failure is yours.

## Decisions this plan makes beyond the spec

Each is the smallest choice that lets the spec's design work; each is marked where it lands.

1. **Schemas and page-specific policy arrive with their waves.** Plan 2 ships the schema registry (`SCHEMAS`) and the per-schema policy registry (`POLICIES`) empty, and proves the machinery with test fixtures. A page's schema can only be written in the same change that reshapes its data (the spec's per-wave step 1), and its policy rules port with it. The two site-wide sweeps from `pricing.test.js` — no `₹` figure but `PRICE_FROM`, no "full pricing is published" boast — ship now, because they already apply to every page. *(Tasks 4, 5)*
2. **A free list whose items carry a locked field can be reordered and trimmed, not grown.** Such items point at code (an `id`, an `art` key); an editor-made item would point at nothing. Each draft item must match exactly one live item on its locked keys. A locked field inside a free list must sit directly on the item — `list()` throws at schema definition otherwise, because nothing deeper could be matched to its live value. *(Tasks 2, 3, 15)*
3. **`SitePage.draftSavedAt`** is stamped on every save and restore. A preview is stale when the draft was saved after its build started; `draftRevision` cannot say that, because transitions bump it too. *(Task 9)*
4. **`GET /superadmin/cms/build/latest` returns the latest live build as `build` and the latest preview build as `preview`.** Showing the newest build of any kind would let a failed preview hide a failed live build, and the card's "the site is still showing the previous version" line is only true of live builds. *(Tasks 10, 17)*
5. **The runner writes the preview `robots.txt`.** `website/public/robots.txt` is a static file the export copies verbatim; the runner overwrites `out/robots.txt` with a disallow-all for preview builds before publishing. *(Task 7)*
6. **Blog submit queues a preview build.** The spec's posts feed adds `in_review` posts in preview mode and the blog editor shows the preview link while a post is `in_review`; nothing would build that preview otherwise. In preview, the website's post gate still blocks unsafe markup in a body and only warns about the rest. *(Tasks 8, 10)*
7. **The service's schema and registry lookups are swappable in tests** (`_setContentRulesForTests`), the same way `content.js` exposes `_resetSnapshotForTests`. No page has cut over and no schema exists yet, so content editing can only be exercised with fixtures. *(Task 9)*
8. **A live build clears `SITE_PREVIEW` and sets `CMS_MODE=live` in the child's environment explicitly**, so a stray variable on the runner can never turn a live build into a preview. *(Task 7)*

## File Structure

**Server — pure rules (`server/src/cms/pure/`)**
- `fields.js` (new) — field-descriptor helpers `text`, `textarea`, `url`, `image`, `group`, `list`, `locked`; `FIELD_TYPES`.
- `validate.js` (new) — `validateContent({ schema, content, live, route, level })`, `sameValue`, `lockedKeys`.
- `schemas/index.js` (new) — `SCHEMAS` (empty), `schemaFor`, `serializeSchema`, `migrateContent`, `schemaProblems`.
- `policy/strings.js` (new) — `contentStrings(schema, content)`.
- `policy/index.js` (new) — `SITEWIDE` rules, `POLICIES` (empty), `checkContent`.
- `pageCheck.js` (new) — `checkPage(...)`, `contentViolation(...)`: one call for submit, approve and the prebuild.
- `tokens.js` (modify) — `tokenProblems(text, route, allowed)` learns a schema's token list.
- `siteRoutes.js` (modify) — Home and Pricing move to wave 1.

**Server — store, queue, runner**
- `models/SiteBuild.js` (modify) — `kind`, `pageId`.
- `services/siteBuild.service.js` (modify) — per-kind coalescing, live-first claiming, `latestBuild({ kind })`.
- `services/siteBuildTarget.js` (new) — where a build of each kind publishes, its env, `finalizeOutput`.
- `scripts/site-build-runner.js` (modify) — uses the target; marks pages built after a live build.
- `models/SitePage.js` (modify) — `previewBuildId`, `draftSavedAt`.
- `services/sitePage.service.js` (modify) — content saves, submit → preview, approve runs `checkPage`, `requestPreview`, `previewBuildFor`, `contentSchemaFor`, `markPagesBuilt`, `migrateAllPages`.
- `scripts/migrate-site-content.js` (new) — deploy-time migration.
- `utils/previewUrl.js` (new) — the preview site's URL for a path.
- `controllers/sitePages.controller.js`, `routes/cms.routes.js` (modify) — schema + preview in `GET /pages/:id`, `POST /pages/:id/preview`.
- `controllers/cms.controller.js` (modify) — blog submit queues a preview; `getPost` carries `previewUrl`; latest build per kind.
- `routes/cmsBuild.routes.js` (modify) — `?mode=live|preview` on `/pages` and `/posts`.

**Website**
- `scripts/fetch-cms-snapshot.mjs` (modify) — `CMS_MODE`, schema-version check, `checkPage`, integrity checks, warnings.
- `lib/integrity.js` (new) — website-only code-integrity checks by schema key (empty).
- `lib/codeContent.js` (new) — route → code content export (empty).
- `lib/content.js` (modify) — `getPage(route)`, `resolveContentTokens`.
- `lib/cms.js` (modify) — posts feed in preview mode; `assertPublishable(posts, { preview })`.
- `lib/preview.js` (new) — `isPreview()`.
- `lib/seo/meta.js` (modify) — preview forces `noindex, nofollow`.
- `app/layout.js` (modify), `components/site/PreviewBanner.jsx` (new) — banner, analytics off, root robots in preview.

**Client**
- `pages/superadmin/SchemaForm.jsx` (new) — the schema-driven form.
- `pages/superadmin/pageEditorState.js` (new) — `previewState`, `contentChanges`.
- `pages/superadmin/StaticPageEditorPage.jsx` (modify) — Content tab edits, content diff, preview status.
- `api/sitePages.js` (modify) — `requestPreview`.
- `pages/superadmin/SiteBuildCard.jsx`, `pages/superadmin/BlogEditorPage.jsx` (modify) — preview status; blog preview link.

**Docs**
- `docs/RUNBOOK-website-content-cms-deploy.md` (new), `CLAUDE.md` (modify), spec (modify, Task 1).

---

### Task 1: Home and Pricing cut over in wave 1

**Files:**
- Modify: `server/src/cms/pure/siteRoutes.js:18-19`, `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md` (section "Cutover")
- Test: `server/src/cms/pure/siteRoutes.test.js`

**Interfaces:**
- Produces: `routeEntry('/').wave === 1`, `routeEntry('/pricing').wave === 1`. The Static Pages editor already reads `entry.wave` for its "becomes editable in wave N" note, so nothing else changes.

The owner asked for the two pages they change most to become editable first. `/chotu` and `@shared` (nav, footer, demo form, templates) stay in wave 3.

- [ ] **Step 1: Write the failing test**

Append inside `describe('siteRoutes', ...)` in `server/src/cms/pure/siteRoutes.test.js`:

```js
  test('home and pricing cut over in wave 1; chotu and the shared blocks stay in wave 3', () => {
    assert.equal(routeEntry('/').wave, 1);
    assert.equal(routeEntry('/pricing').wave, 1);
    assert.equal(routeEntry('/chotu').wave, 3);
    assert.equal(routeEntry('@shared').wave, 3);
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/cms/pure/siteRoutes.test.js`
Expected: FAIL — `3 !== 1` on the `/` assertion.

- [ ] **Step 3: Move the two routes**

In `server/src/cms/pure/siteRoutes.js`, change `wave: 3` to `wave: 1` on exactly these two lines and nothing else:

```js
  { route: '/', label: 'Home', group: 'Core', schemaKey: 'home', contentSource: 'code', wave: 1, sitemap: { priority: 1.0, changeFrequency: 'weekly' } },
  { route: '/pricing', label: 'Pricing', group: 'Core', schemaKey: 'pricing', contentSource: 'code', wave: 1, sitemap: { priority: 0.9, changeFrequency: 'weekly' } },
```

- [ ] **Step 4: Update the spec's cutover table**

In `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md`, section "## Cutover", replace the three table rows (the lines starting `| 1 |`, `| 2 |`, `| 3 |`) with:

```markdown
| 1 | `/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog` index copy | hero accents → `titleAccent`; book-demo reassurance to data; `PRICE_LINE` → token; `journeys.js` string keys; `Hero.jsx` captions and the pricing page's inline copy to data |
| 2 | `/for/*`, `/vs/*`, `/features/{qr-ordering,kitchen-display,inventory,analytics}`, `/features/ai-engine`, `/roi-calculator` | `SHARED_FAQS` → token; ROI and ai-engine inline copy to data |
| 3 | `/chotu`, `@shared` | Chotu, Nav, Footer, DemoForm and template copy to data |
```

and add this paragraph directly under the table:

```markdown
Home and Pricing moved from wave 3 to wave 1 on 2026-09-11 at the owner's
request: they are the pages changed most often. Their Nav and Footer are
`@shared`, which stays in wave 3, so wave 1 does not depend on it.
```

- [ ] **Step 5: Run the pure suite**

Run: `cd server && node --test src/cms/pure/*.test.js`
Expected: PASS, every test.

- [ ] **Step 6: Commit**

```bash
git add server/src/cms/pure/siteRoutes.js server/src/cms/pure/siteRoutes.test.js docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md
git commit -m "feat(cms): home and pricing become editable in the first wave"
```

---

### Task 2: Field descriptors

**Files:**
- Create: `server/src/cms/pure/fields.js`
- Test: `server/src/cms/pure/fields.test.js`

**Interfaces:**
- Produces:
  - `text({ max = 200, optional = false }) → { type: 'text', max, optional }`
  - `textarea({ max = 2000, optional = false }) → { type: 'textarea', max, optional }`
  - `url({ optional = false }) → { type: 'url', optional }`
  - `image({ optional = false }) → { type: 'image', optional }`
  - `group(fields) → { type: 'group', fields }`
  - `list({ item, min = 0, max = null, fixed = false }) → { type: 'list', item, min, max, fixed }`
  - `locked() → { type: 'locked' }`
  - `FIELD_TYPES` — the seven type names.
  - Every helper throws on a malformed call (see Decision 2 for the free-list rule).

- [ ] **Step 1: Write the failing test**

`server/src/cms/pure/fields.test.js`:

```js
// A schema is developer-owned code, so a malformed one must stop the server
// at import rather than surface later as a form nobody can save.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { text, textarea, url, image, group, list, locked, FIELD_TYPES } from './fields.js';

describe('field descriptors', () => {
  test('each helper returns plain data with its defaults', () => {
    assert.deepEqual(text(), { type: 'text', max: 200, optional: false });
    assert.deepEqual(textarea({ max: 300, optional: true }), { type: 'textarea', max: 300, optional: true });
    assert.deepEqual(url(), { type: 'url', optional: false });
    assert.deepEqual(image({ optional: true }), { type: 'image', optional: true });
    assert.deepEqual(locked(), { type: 'locked' });
    assert.deepEqual(list({ item: text() }), { type: 'list', item: { type: 'text', max: 200, optional: false }, min: 0, max: null, fixed: false });
  });

  test('a whole schema survives a JSON round trip — it holds no functions', () => {
    const fields = group({
      hero: group({ title: text({ max: 80 }), sub: textarea({ max: 300 }) }),
      faqs: list({ min: 1, item: group({ q: text(), a: textarea() }) }),
      tabs: list({ fixed: true, item: group({ frame: locked(), label: text({ max: 30 }) }) }),
    });
    assert.deepEqual(JSON.parse(JSON.stringify(fields)), fields);
  });

  test('FIELD_TYPES names all seven', () => {
    assert.deepEqual([...FIELD_TYPES].sort(), ['group', 'image', 'list', 'locked', 'text', 'textarea', 'url']);
  });

  test('malformed calls throw', () => {
    assert.throws(() => text({ max: 0 }), /max/);
    assert.throws(() => textarea({ max: 1.5 }), /max/);
    assert.throws(() => group({}), /at least one field/);
    assert.throws(() => group({ title: 'text' }), /"title"/);
    assert.throws(() => list({}), /item/);
    assert.throws(() => list({ item: text(), min: -1 }), /min/);
    assert.throws(() => list({ item: text(), min: 3, max: 2 }), /max/);
  });

  test('a free list may key its items on a locked field directly on the item', () => {
    assert.doesNotThrow(() => list({ item: group({ id: locked(), title: text() }) }));
    assert.doesNotThrow(() => list({ item: locked() }));
  });

  test('a free list refuses a locked field anywhere deeper than the item', () => {
    assert.throws(
      () => list({ item: group({ title: text(), meta: group({ art: locked() }) }) }),
      /directly on the item/,
    );
    assert.throws(
      () => list({ item: group({ steps: list({ fixed: true, item: group({ frame: locked(), label: text() }) }) }) }),
      /directly on the item/,
    );
  });

  test('a fixed list may hold locked fields at any depth — its items match live by position', () => {
    assert.doesNotThrow(() => list({ fixed: true, item: group({ title: text(), meta: group({ art: locked() }) }) }));
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/cms/pure/fields.test.js`
Expected: FAIL — `Cannot find module '.../fields.js'`.

- [ ] **Step 3: Implement**

`server/src/cms/pure/fields.js`:

```js
/**
 * Field descriptors for page schemas (pure/schemas/). Every helper returns
 * plain data — no functions — so the server can send a schema to the editor
 * as JSON and the dashboard builds its form from it (spec, "Page schemas").
 *
 * The helpers throw on a malformed call. A schema is developer-owned code;
 * a mistake in one should stop the server at import, not surface later as a
 * form that can never be saved.
 */

export const FIELD_TYPES = ['text', 'textarea', 'url', 'image', 'group', 'list', 'locked'];

function positive(n, what) {
  if (!Number.isInteger(n) || n < 1) throw new Error(`${what} must be a whole number of at least 1`);
  return n;
}

const isField = (f) => FIELD_TYPES.includes(f?.type);

function containsLocked(field) {
  if (field.type === 'locked') return true;
  if (field.type === 'group') return Object.values(field.fields).some(containsLocked);
  if (field.type === 'list') return containsLocked(field.item);
  return false;
}

export function text({ max = 200, optional = false } = {}) {
  return { type: 'text', max: positive(max, 'text max'), optional: optional === true };
}

export function textarea({ max = 2000, optional = false } = {}) {
  return { type: 'textarea', max: positive(max, 'textarea max'), optional: optional === true };
}

/** An internal path (/…) or an https:// address. */
export function url({ optional = false } = {}) {
  return { type: 'url', optional: optional === true };
}

/** An https:// address, set through the dashboard's existing upload path. */
export function image({ optional = false } = {}) {
  return { type: 'image', optional: optional === true };
}

export function group(fields) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
    throw new Error('group() needs an object of at least one field');
  }
  for (const [key, field] of Object.entries(fields)) {
    if (!isField(field)) throw new Error(`group field "${key}" is not a field descriptor`);
  }
  return { type: 'group', fields };
}

/**
 * `fixed: true` locks length and order: editors change wording only, and
 * each item is matched to the live item at the same position. A free list
 * (add, remove, reorder) whose items point at code must key them on a
 * locked field directly on the item — the validator matches draft items to
 * live ones by it — so a locked field any deeper is refused here.
 */
export function list({ item, min = 0, max = null, fixed = false } = {}) {
  if (!isField(item)) throw new Error('list() needs an item descriptor');
  if (!Number.isInteger(min) || min < 0) throw new Error('list min must be a whole number of at least 0');
  if (max !== null && (!Number.isInteger(max) || max < Math.max(min, 1))) {
    throw new Error('list max must be a whole number no smaller than min');
  }
  if (fixed !== true) {
    const deeper = item.type === 'group'
      ? Object.values(item.fields).some((f) => f.type !== 'locked' && containsLocked(f))
      : item.type === 'list' && containsLocked(item);
    if (deeper) {
      throw new Error('In a free list, a locked field must sit directly on the item: nothing deeper can be matched to its live value');
    }
  }
  return { type: 'list', item, min, max, fixed: fixed === true };
}

/** Any JSON value the code owns (an id, an art key, a frame). Shown, never edited. */
export function locked() {
  return { type: 'locked' };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && node --test src/cms/pure/fields.test.js src/cms/pure/purity.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/cms/pure/fields.js server/src/cms/pure/fields.test.js
git commit -m "feat(cms): field descriptors that page schemas are built from"
```

---

### Task 3: The content validator

**Files:**
- Create: `server/src/cms/pure/validate.js`
- Modify: `server/src/cms/pure/tokens.js` (`tokenProblems` gains `allowed`)
- Test: `server/src/cms/pure/validate.test.js`, `server/src/cms/pure/tokens.test.js` (append)

**Interfaces:**
- Consumes: descriptors from Task 2; `tokenProblems`, `findTokens` from `tokens.js`.
- Produces:
  - `validateContent({ schema, content, live = null, route = '', level = 'shape' | 'complete' }) → { errors: [{ rule, path, message }], content: normalized | null }`. `message` is a predicate fragment ("is required", "is 45 characters; the limit is 20") that callers prefix with the path.
  - Rules: `bad_type`, `multiline`, `too_long`, `required`, `bad_token`, `bad_url`, `bad_image`, `unknown_field`, `too_many`, `too_few`, `fixed_list`, `locked_changed`.
  - `sameValue(a, b) → boolean` (structural equality of JSON values), `lockedKeys(item) → string[]`.
  - `tokenProblems(text, route, allowed?)` — with an `allowed` array, a known token not in it is refused with "`{name}` is not available on this page."

Normalization the validator performs on the content it returns: `text` is trimmed; `textarea` has `\r\n`/`\r` turned into `\n` and is trimmed; a missing string field becomes `''`; a missing list `[]`; a missing group `{}` with its fields filled; a locked value the draft omitted is copied from live.

- [ ] **Step 1: Write the failing tests**

Append to `server/src/cms/pure/tokens.test.js`, inside its top-level `describe` block:

```js
  test('with a page\'s token list, a known token the page does not allow is refused', () => {
    assert.deepEqual(tokenProblems('From {priceFrom}', '/faq', ['priceFrom']), []);
    assert.match(tokenProblems('{outletsLive} outlets', '/faq', ['priceFrom'])[0], /not available on this page/);
    // Scope still applies first: {competitorName} off /vs/ says why.
    assert.match(tokenProblems('{competitorName}', '/faq', ['competitorName'])[0], /\/vs\//);
    // Without a list, behaviour is unchanged (SEO fields use this).
    assert.deepEqual(tokenProblems('{outletsLive}', '/faq'), []);
  });
```

`server/src/cms/pure/validate.test.js`:

```js
// The validator is what keeps editors to copy and safe lists: structure stays
// developer-owned. Every rule has a passing and a failing case here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { validateContent, sameValue, lockedKeys } from './validate.js';
import { text, textarea, url, image, group, list, locked } from './fields.js';

const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: group({
      title: text({ max: 20 }),
      sub: textarea({ max: 50, optional: true }),
      cta: url({ optional: true }),
      art: image({ optional: true }),
    }),
    faqs: list({ min: 1, max: 3, item: group({ q: text({ max: 40 }), a: textarea({ max: 100 }) }) }),
    tabs: list({ fixed: true, item: group({ frame: locked(), label: text({ max: 20 }) }) }),
    cards: list({ item: group({ id: locked(), title: text({ max: 30 }) }) }),
  },
};

const LIVE = {
  hero: { title: 'Hello', sub: '', cta: '/pricing', art: '' },
  faqs: [{ q: 'Why?', a: 'Because.' }],
  tabs: [{ frame: 'kds/1', label: 'Tickets' }, { frame: 'kds/2', label: 'Bump' }],
  cards: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
};

const copy = (v) => JSON.parse(JSON.stringify(v));
const edit = (fn) => { const c = copy(LIVE); fn(c); return c; };
const run = (content, level = 'shape') => validateContent({ schema: SCHEMA, content, live: LIVE, route: '/faq', level });
const rules = (content, level) => run(content, level).errors.map((e) => `${e.rule}@${e.path}`);

describe('validateContent', () => {
  test('live content passes at both levels', () => {
    assert.deepEqual(run(copy(LIVE)).errors, []);
    assert.deepEqual(run(copy(LIVE), 'complete').errors, []);
  });

  test('text is trimmed; textarea line endings become \\n', () => {
    const { content } = run(edit((c) => { c.hero.title = '  Hi  '; c.faqs[0].a = 'One\r\nTwo\r'; }));
    assert.equal(content.hero.title, 'Hi');
    assert.equal(content.faqs[0].a, 'One\nTwo');
  });

  test('over max is refused, with the field path', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'x'.repeat(21); })), ['too_long@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.faqs[0].q = 'y'.repeat(41); })), ['too_long@faqs[0].q']);
  });

  test('a single-line field refuses a line break', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'Two\nlines'; })), ['multiline@hero.title']);
  });

  test('a value of the wrong type is refused', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 42; })), ['bad_type@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.faqs = 'nope'; })), ['bad_type@faqs']);
    assert.deepEqual(rules(edit((c) => { c.hero = []; })), ['bad_type@hero']);
  });

  test('content that is not a group of fields is refused outright', () => {
    const out = run(null);
    assert.deepEqual(out.errors.map((e) => `${e.rule}@${e.path}`), ['bad_type@content']);
    assert.equal(out.content, null);
  });

  test('an unknown field is refused', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.extra = 'x'; })), ['unknown_field@hero.extra']);
    assert.deepEqual(rules(edit((c) => { c.surprise = 1; })), ['unknown_field@surprise']);
  });

  test('a draft may be unfinished; complete demands every required field', () => {
    const unfinished = edit((c) => { c.hero.title = ''; c.hero.sub = ''; });
    assert.deepEqual(rules(unfinished, 'shape'), []);
    assert.deepEqual(rules(unfinished, 'complete'), ['required@hero.title']);
  });

  test('list min is a completeness rule; list max is a shape rule', () => {
    assert.deepEqual(rules(edit((c) => { c.faqs = []; }), 'shape'), []);
    assert.deepEqual(rules(edit((c) => { c.faqs = []; }), 'complete'), ['too_few@faqs']);
    const four = edit((c) => { c.faqs = [1, 2, 3, 4].map((n) => ({ q: `Q${n}`, a: `A${n}` })); });
    assert.deepEqual(rules(four, 'shape'), ['too_many@faqs']);
  });

  test('links are a path on this site or https; images are https', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.cta = '/ok'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'https://example.com/x'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'javascript:alert(1)'; })), ['bad_url@hero.cta']);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = 'http://example.com'; })), ['bad_url@hero.cta']);
    assert.deepEqual(rules(edit((c) => { c.hero.art = '/local.png'; })), ['bad_image@hero.art']);
    assert.deepEqual(rules(edit((c) => { c.hero.art = 'https://cdn.example.com/a.png'; })), []);
  });

  test('a fixed list keeps its length', () => {
    assert.deepEqual(rules(edit((c) => { c.tabs.pop(); })), ['fixed_list@tabs']);
    assert.deepEqual(rules(edit((c) => { c.tabs.push({ frame: 'kds/3', label: 'New' }); })).includes('fixed_list@tabs'), true);
  });

  test('a fixed list\'s wording is editable and its locked values are not', () => {
    assert.deepEqual(rules(edit((c) => { c.tabs[0].label = 'Orders'; })), []);
    assert.deepEqual(rules(edit((c) => { c.tabs[0].frame = 'kds/9'; })), ['locked_changed@tabs[0].frame']);
    // Reordering a fixed list moves locked values out of place.
    assert.deepEqual(rules(edit((c) => { c.tabs.reverse(); })), ['locked_changed@tabs[0].frame', 'locked_changed@tabs[1].frame']);
  });

  test('a locked value the draft leaves out is kept from live', () => {
    const { errors, content } = run(edit((c) => { c.tabs = [{ label: 'X' }, { label: 'Y' }]; }));
    assert.deepEqual(errors, []);
    assert.deepEqual(content.tabs.map((t) => t.frame), ['kds/1', 'kds/2']);
  });

  test('a free list keyed on a locked field can be reordered and trimmed', () => {
    assert.deepEqual(rules(edit((c) => { c.cards.reverse(); })), []);
    assert.deepEqual(rules(edit((c) => { c.cards.pop(); })), []);
    assert.deepEqual(rules(edit((c) => { c.cards[1].title = 'Renamed'; })), []);
  });

  test('a free list keyed on a locked field cannot grow, re-key or duplicate', () => {
    assert.deepEqual(rules(edit((c) => { c.cards.push({ id: 'c', title: 'C' }); })), ['locked_changed@cards[2]']);
    assert.deepEqual(rules(edit((c) => { c.cards.push({ title: 'No id' }); })), ['locked_changed@cards[2]']);
    assert.deepEqual(rules(edit((c) => { c.cards[1] = { id: 'a', title: 'A again' }; })), ['locked_changed@cards[1]']);
  });

  test('a free list without locked fields can grow', () => {
    assert.deepEqual(rules(edit((c) => { c.faqs.push({ q: 'New?', a: 'Yes.' }); })), []);
  });

  test('tokens: allowed ones pass, others are refused, and none work in links', () => {
    assert.deepEqual(rules(edit((c) => { c.hero.title = 'From {priceFrom}'; })), []);
    assert.deepEqual(rules(edit((c) => { c.hero.title = '{outletsLive} live'; })), ['bad_token@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.hero.title = '{nope}'; })), ['bad_token@hero.title']);
    assert.deepEqual(rules(edit((c) => { c.hero.cta = '/pricing?from={priceFrom}'; })), ['bad_token@hero.cta']);
  });

  test('messages are predicate fragments callers prefix with the path', () => {
    const [e] = run(edit((c) => { c.hero.title = 'x'.repeat(21); })).errors;
    assert.equal(e.message, 'is 21 characters; the limit is 20');
  });
});

describe('helpers', () => {
  test('sameValue compares JSON structurally', () => {
    assert.equal(sameValue({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), true);
    assert.equal(sameValue({ a: 1 }, { a: 1, b: undefined }), false);
    assert.equal(sameValue([1, 2], [2, 1]), false);
    assert.equal(sameValue('kds/1', 'kds/1'), true);
    assert.equal(sameValue(null, undefined), false);
  });

  test('lockedKeys lists a group item\'s direct locked fields', () => {
    assert.deepEqual(lockedKeys(SCHEMA.fields.cards.item), ['id']);
    assert.deepEqual(lockedKeys(SCHEMA.fields.faqs.item), []);
    assert.deepEqual(lockedKeys(text()), []);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/cms/pure/validate.test.js src/cms/pure/tokens.test.js`
Expected: FAIL — `validate.js` not found, and the new tokens case fails on "not available on this page".

- [ ] **Step 3: Teach `tokenProblems` a page's token list**

In `server/src/cms/pure/tokens.js`, replace the whole `tokenProblems` function with:

```js
/**
 * `allowed` is a page schema's token list. Without it (SEO fields), every
 * token legal on the route is allowed.
 */
export function tokenProblems(text, route, allowed) {
  const known = Object.keys(TOKENS).map((t) => `{${t}}`).join(', ');
  const problems = [];
  for (const name of findTokens(text)) {
    const scope = TOKENS[name];
    if (!scope) problems.push(`{${name}} is not a token this site knows. Tokens: ${known}.`);
    else if (scope === 'compare' && !isCompareRoute(route)) problems.push(`{${name}} only works on the /vs/ comparison pages.`);
    else if (Array.isArray(allowed) && !allowed.includes(name)) problems.push(`{${name}} is not available on this page.`);
  }
  return problems;
}
```

- [ ] **Step 4: Implement the validator**

`server/src/cms/pure/validate.js`:

```js
/**
 * Checks page content against its schema (spec, "Validation and policy"):
 *
 *   shape    — every draft save. Types, locked values, fixed lists, max,
 *              tokens, unknown fields. A draft may be unfinished; it can
 *              never be structurally wrong.
 *   complete — submit, approve, every build. Shape, plus every required
 *              field filled and every list's min met.
 *
 * `live` is the page's live content. Locked values and fixed lists are judged
 * against it: editors change copy, never structure.
 *
 * Returns the content normalized (trimmed, line endings unified, missing
 * fields filled, omitted locked values copied from live) together with the
 * errors. Each error's `message` is a predicate fragment — "is required" —
 * that callers prefix with the path.
 */

import { tokenProblems, findTokens } from './tokens.js';

const URL_OK = /^(\/\S*|https:\/\/\S+)$/;
const HTTPS = /^https:\/\/\S+$/;

const at = (path, key) => (path ? `${path}.${key}` : key);
const index = (path, i) => `${path}[${i}]`;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Structural equality for locked values, which are plain JSON. */
export function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => sameValue(x, b[i]));
  }
  if (isObject(a) && isObject(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
  }
  return false;
}

/** The locked fields sitting directly on a list item, if the item is a group. */
export function lockedKeys(item) {
  if (item?.type !== 'group') return [];
  return Object.entries(item.fields).filter(([, f]) => f.type === 'locked').map(([k]) => k);
}

export function validateContent({ schema, content, live = null, route = '', level = 'shape' }) {
  const errors = [];
  const add = (rule, path, message) => errors.push({ rule, path, message });
  const complete = level === 'complete';
  const allowed = schema.tokens || [];

  function str(field, value, path, multiline) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be text');
      return '';
    }
    const v = multiline ? value.replace(/\r\n?/g, '\n').trim() : value.trim();
    if (!multiline && /[\r\n]/.test(v)) add('multiline', path, 'must be a single line');
    if (v.length > field.max) add('too_long', path, `is ${v.length} characters; the limit is ${field.max}`);
    if (complete && !field.optional && !v) add('required', path, 'is required');
    for (const problem of tokenProblems(v, route, allowed)) add('bad_token', path, problem);
    return v;
  }

  function address(field, value, path, pattern, rule, message) {
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be text');
      return '';
    }
    const v = value.trim();
    if (v && findTokens(v).length) add('bad_token', path, 'cannot hold a token — tokens work in text, not in links or images');
    else if (v && !pattern.test(v)) add(rule, path, message);
    if (complete && !field.optional && !v) add('required', path, 'is required');
    return v;
  }

  function lockedValue(value, liveValue, path) {
    if (value === undefined) {
      if (liveValue === undefined) add('locked_changed', path, 'is set by the site code and has no live value to keep');
      return liveValue;
    }
    if (!sameValue(value, liveValue)) {
      add('locked_changed', path, 'is set by the site code and cannot be changed here');
      return value;
    }
    return liveValue;
  }

  function walkGroup(field, value, liveValue, path) {
    if (value === undefined || value === null) value = {};
    if (!isObject(value)) {
      add('bad_type', path, 'must be a group of fields');
      return {};
    }
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(field.fields, key)) add('unknown_field', at(path, key), 'is not a field on this page');
    }
    const liveGroup = isObject(liveValue) ? liveValue : undefined;
    const out = {};
    for (const [key, child] of Object.entries(field.fields)) {
      out[key] = walk(child, value[key], liveGroup?.[key], at(path, key));
    }
    return out;
  }

  function walkList(field, value, liveValue, path) {
    if (value === undefined || value === null) value = [];
    if (!Array.isArray(value)) {
      add('bad_type', path, 'must be a list');
      return [];
    }
    const liveList = Array.isArray(liveValue) ? liveValue : undefined;
    if (field.max !== null && value.length > field.max) {
      add('too_many', path, `has ${value.length} items; the most it can have is ${field.max}`);
    }
    if (complete && value.length < field.min) {
      add('too_few', path, `needs at least ${field.min} item${field.min === 1 ? '' : 's'}`);
    }

    if (field.fixed) {
      if (liveList && value.length !== liveList.length) {
        add('fixed_list', path, `has ${liveList.length} items set by the site code; items cannot be added or removed`);
      }
      return value.map((item, i) => walk(field.item, item, liveList?.[i], index(path, i)));
    }

    const keys = lockedKeys(field.item);
    const keyed = field.item.type === 'locked' || keys.length > 0;
    if (!keyed) return value.map((item, i) => walk(field.item, item, undefined, index(path, i)));

    // Items keyed on a locked value point at code. They can be reordered or
    // removed, never added or re-keyed: each must match exactly one live item.
    const identity = (item) => (field.item.type === 'locked' ? item : keys.map((k) => item?.[k]));
    const pool = (liveList || []).map((item) => ({ item, id: identity(item), used: false }));
    return value.map((item, i) => {
      const match = pool.find((p) => !p.used && sameValue(p.id, identity(item)));
      if (!match) {
        add('locked_changed', index(path, i),
          'does not match an item on the live page. Items in this list point at the site code: they can be reordered or removed, not added or re-keyed');
        return item;
      }
      match.used = true;
      return walk(field.item, item, match.item, index(path, i));
    });
  }

  function walk(field, value, liveValue, path) {
    switch (field.type) {
      case 'text': return str(field, value, path, false);
      case 'textarea': return str(field, value, path, true);
      case 'url': return address(field, value, path, URL_OK, 'bad_url', 'must be a path on this site (/…) or an https:// address');
      case 'image': return address(field, value, path, HTTPS, 'bad_image', 'must be an https:// address');
      case 'locked': return lockedValue(value, liveValue, path);
      case 'group': return walkGroup(field, value, liveValue, path);
      case 'list': return walkList(field, value, liveValue, path);
      default:
        add('bad_type', path, `has an unknown field type "${field.type}" in its schema`);
        return value;
    }
  }

  if (!isObject(content)) {
    add('bad_type', 'content', 'must be a group of fields');
    return { errors, content: null };
  }
  const normalized = walkGroup({ type: 'group', fields: schema.fields }, content, live ?? undefined, '');
  return { errors, content: normalized };
}
```

- [ ] **Step 5: Run the pure suite**

Run: `cd server && node --test src/cms/pure/*.test.js`
Expected: PASS — including `purity.test.js` (validate.js imports only `./tokens.js`) and the existing `seoRules.test.js` (SEO callers pass no `allowed`).

- [ ] **Step 6: Commit**

```bash
git add server/src/cms/pure/validate.js server/src/cms/pure/validate.test.js server/src/cms/pure/tokens.js server/src/cms/pure/tokens.test.js
git commit -m "feat(cms): a validator that lets editors change copy and never structure"
```

---

### Task 4: Schema registry and migration

**Files:**
- Create: `server/src/cms/pure/schemas/index.js`
- Test: `server/src/cms/pure/schemas/index.test.js`

**Interfaces:**
- Consumes: `FIELD_TYPES` (Task 2), `TOKENS`, `SITE_ROUTES`.
- Produces:
  - `SCHEMAS` — `{ [schemaKey]: schema }`, empty until Plan 3.
  - `schemaFor(key, schemas = SCHEMAS) → schema | null` (own properties only).
  - `serializeSchema(schema) → JSON-safe schema without migrate | null`.
  - `migrateContent(schema, content, fromVersion) → content` at `schema.version`; throws when it cannot.
  - `schemaProblems(schema) → string[]`.
  - A schema: `{ key, version (≥1), tokens: string[], fields: { [name]: descriptor }, priceFigureExempt?: string[] (top-level field names), migrate?(content, fromVersion) }`. `version` 0 means "no content yet" and never belongs to a schema.

- [ ] **Step 1: Write the failing test**

`server/src/cms/pure/schemas/index.test.js`:

```js
// The registry is empty until the first wave adds a page's schema. These
// tests pin the machinery with fixtures and hold every future schema to the
// same bar the moment it is registered.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SCHEMAS, schemaFor, serializeSchema, migrateContent, schemaProblems } from './index.js';
import { SITE_ROUTES } from '../siteRoutes.js';
import { text, group, list } from '../fields.js';

const V1 = { key: 'fixture', version: 1, tokens: [], fields: { title: text({ max: 40 }) } };
const V2 = {
  key: 'fixture',
  version: 2,
  tokens: ['priceFrom'],
  fields: { hero: group({ title: text({ max: 40 }) }), items: list({ item: text() }) },
  migrate(content, from) {
    if (from === 1) return { hero: { title: content.title }, items: [] };
    throw new Error(`no path from ${from}`);
  },
};

describe('registered schemas', () => {
  test('every registered schema is well formed and belongs to a route', () => {
    const used = new Set(SITE_ROUTES.map((r) => r.schemaKey));
    for (const [key, schema] of Object.entries(SCHEMAS)) {
      assert.equal(schema.key, key, `SCHEMAS.${key} has key "${schema.key}"`);
      assert.deepEqual(schemaProblems(schema), [], `${key} is malformed`);
      assert.ok(used.has(key), `${key} is registered but no route in siteRoutes.js uses it`);
      assert.deepEqual(JSON.parse(JSON.stringify(serializeSchema(schema))), serializeSchema(schema), `${key} does not serialize cleanly`);
    }
  });
});

describe('schemaFor', () => {
  test('finds by key and ignores inherited properties', () => {
    assert.equal(schemaFor('fixture', { fixture: V1 }), V1);
    assert.equal(schemaFor('nope', { fixture: V1 }), null);
    assert.equal(schemaFor('toString', { fixture: V1 }), null);
  });
});

describe('serializeSchema', () => {
  test('drops migrate and keeps everything else', () => {
    const out = serializeSchema(V2);
    assert.equal('migrate' in out, false);
    assert.deepEqual(out.fields, JSON.parse(JSON.stringify(V2.fields)));
    assert.equal(out.version, 2);
    assert.equal(serializeSchema(null), null);
  });
});

describe('migrateContent', () => {
  test('content already at the schema version comes back as it is', () => {
    const content = { title: 'x' };
    assert.equal(migrateContent(V1, content, 1), content);
  });

  test('older content goes through migrate', () => {
    assert.deepEqual(migrateContent(V2, { title: 'Old' }, 1), { hero: { title: 'Old' }, items: [] });
  });

  test('no content is nothing to migrate', () => {
    assert.equal(migrateContent(V2, null, 0), null);
    assert.equal(migrateContent(V2, undefined, 0), null);
  });

  test('a schema without migrate cannot upgrade older content', () => {
    assert.throws(() => migrateContent({ ...V2, migrate: undefined }, { title: 'x' }, 1), /no migrate/);
  });

  test('content newer than its schema is refused', () => {
    assert.throws(() => migrateContent(V1, { title: 'x' }, 3), /newer/);
  });
});

describe('schemaProblems', () => {
  test('a good schema has none', () => {
    assert.deepEqual(schemaProblems(V1), []);
    assert.deepEqual(schemaProblems(V2), []);
  });

  test('each defect is named', () => {
    assert.match(schemaProblems({ ...V1, key: '' }).join(), /key/);
    assert.match(schemaProblems({ ...V1, version: 0 }).join(), /version/);
    assert.match(schemaProblems({ ...V1, tokens: ['nope'] }).join(), /"nope"/);
    assert.match(schemaProblems({ ...V1, tokens: undefined }).join(), /tokens/);
    assert.match(schemaProblems({ ...V1, fields: [] }).join(), /fields/);
    assert.match(schemaProblems({ ...V1, fields: { title: { type: 'rich' } } }).join(), /"title"/);
    assert.match(schemaProblems({ ...V1, priceFigureExempt: ['missing'] }).join(), /"missing"/);
    assert.match(schemaProblems({ ...V1, migrate: 'yes' }).join(), /migrate/);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/cms/pure/schemas/index.test.js`
Expected: FAIL — `Cannot find module '.../schemas/index.js'`.

- [ ] **Step 3: Implement**

`server/src/cms/pure/schemas/index.js`:

```js
/**
 * Page content schemas, keyed by the schemaKey in siteRoutes.js.
 *
 * Empty until the first cutover wave. Each wave (Plans 3–5) adds its pages'
 * schemas here in the same change that reshapes those pages' copy in
 * website/data/ to match, and website/lib/schemaData.test.js proves the data
 * fits before anything is seeded.
 *
 * A schema is { key, version, tokens, fields, priceFigureExempt?, migrate? }:
 *   version            ≥ 1; bump it whenever `fields` changes shape, and give
 *                      migrate() a path from the previous version.
 *   tokens             the {tokens} this page's copy may use.
 *   fields             descriptors from ../fields.js.
 *   priceFigureExempt  top-level field names whose rupee figures are not a
 *                      price we charge (a demo bill, a spoken example) — the
 *                      NOT_OUR_PRICING allowlist in website/lib/pricing.test.js.
 *   migrate            (content, fromVersion) → content at `version`. The only
 *                      function a schema may hold; serializeSchema drops it.
 */

import { FIELD_TYPES } from '../fields.js';
import { TOKENS } from '../tokens.js';

export const SCHEMAS = {};

export function schemaFor(key, schemas = SCHEMAS) {
  return Object.hasOwn(schemas, key) ? schemas[key] : null;
}

/** What the editor receives: the schema as JSON, without migrate. */
export function serializeSchema(schema) {
  if (!schema) return null;
  const data = { ...schema };
  delete data.migrate;
  return JSON.parse(JSON.stringify(data));
}

export function migrateContent(schema, content, fromVersion) {
  if (content === null || content === undefined) return null;
  if (fromVersion === schema.version) return content;
  if (fromVersion > schema.version) {
    throw new Error(`${schema.key}: content is at version ${fromVersion}, newer than the schema's ${schema.version}`);
  }
  if (typeof schema.migrate !== 'function') {
    throw new Error(`${schema.key}: content is at version ${fromVersion} but the schema (version ${schema.version}) has no migrate()`);
  }
  return schema.migrate(content, fromVersion);
}

function fieldProblems(field, path, out) {
  if (!FIELD_TYPES.includes(field?.type)) {
    out.push(`field "${path}" is not a field descriptor`);
    return;
  }
  if (field.type === 'group') {
    for (const [key, child] of Object.entries(field.fields || {})) fieldProblems(child, `${path}.${key}`, out);
  }
  if (field.type === 'list') fieldProblems(field.item, `${path}[]`, out);
}

export function schemaProblems(schema) {
  const problems = [];
  if (!schema || typeof schema.key !== 'string' || !schema.key) problems.push('key must be a non-empty string');
  if (!Number.isInteger(schema?.version) || schema.version < 1) problems.push('version must be a whole number of at least 1');
  if (!Array.isArray(schema?.tokens)) {
    problems.push('tokens must be a list');
  } else {
    for (const t of schema.tokens) if (!Object.hasOwn(TOKENS, t)) problems.push(`token "${t}" is not a token the site knows`);
  }
  const fields = schema?.fields;
  if (!fields || typeof fields !== 'object' || Array.isArray(fields) || Object.keys(fields).length === 0) {
    problems.push('fields must be an object of at least one field');
  } else {
    for (const [key, field] of Object.entries(fields)) fieldProblems(field, key, problems);
  }
  if (schema?.priceFigureExempt !== undefined) {
    if (!Array.isArray(schema.priceFigureExempt)) problems.push('priceFigureExempt must be a list of field names');
    else for (const k of schema.priceFigureExempt) if (!fields || !Object.hasOwn(fields, k)) problems.push(`priceFigureExempt names "${k}", which is not a top-level field`);
  }
  if (schema?.migrate !== undefined && typeof schema.migrate !== 'function') problems.push('migrate must be a function');
  return problems;
}
```

- [ ] **Step 4: Run the pure suite, including subdirectories**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/cms/pure/schemas/index.js server/src/cms/pure/schemas/index.test.js
git commit -m "feat(cms): a schema registry, serialization for the editor, and content migration"
```

---

### Task 5: Content policy and the one-call page check

**Files:**
- Create: `server/src/cms/pure/policy/strings.js`, `server/src/cms/pure/policy/index.js`, `server/src/cms/pure/pageCheck.js`
- Test: `server/src/cms/pure/pageCheck.test.js`

**Interfaces:**
- Consumes: `validateContent` (Task 3), `checkSeo` (Plan 1), `PRICE_FROM`.
- Produces:
  - `contentStrings(schema, content) → [{ path, value }]` — every `text` and `textarea` value.
  - `SITEWIDE` — `[priceFigures, pricingBoasts]`; `POLICIES` — `{}`, keyed by schemaKey.
  - `checkContent({ schema, content, route, policies = POLICIES }) → [{ rule, path, message }]`. A rule is `(content, { schema, route }) → [{ rule, path, message }]`.
  - `contentViolation({ rule, path, message }) → { rule, field: 'content.<path>', message: '<path> <message>' }`.
  - `checkPage({ route, schema = null, seo = null, content = null, live = content, level = 'policy' | 'complete', policies = POLICIES }) → { errors, warnings }` in the API violation shape. `complete`: content shape + completeness only. `policy`: SEO rules, then content completeness, then — only when content is complete — content policy. Content with no schema is a `no_schema` error.

The two site-wide rules come from `website/lib/pricing.test.js`, which sweeps every source file: "no file states a price for us other than the starting one" and "nothing still boasts about publishing full pricing". Their regexes are copied exactly.

- [ ] **Step 1: Write the failing test**

`server/src/cms/pure/pageCheck.test.js`:

```js
// checkPage is the single gate the service (submit, approve) and the
// website's prebuild all call, so the three can never disagree.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { checkPage, contentViolation } from './pageCheck.js';
import { checkContent, SITEWIDE } from './policy/index.js';
import { contentStrings } from './policy/strings.js';
import { text, textarea, group, list } from './fields.js';

const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  priceFigureExempt: ['demo'],
  fields: {
    hero: group({ title: text({ max: 80 }), sub: textarea({ max: 300, optional: true }) }),
    faqs: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 1200 }) }) }),
    demo: group({ bill: text({ max: 80, optional: true }) }),
  },
};
const GOOD = {
  hero: { title: 'Run the floor', sub: 'From {priceFrom} a year.' },
  faqs: [{ q: 'How long to set up?', a: 'An afternoon.' }],
  demo: { bill: '' },
};
const withContent = (fn) => { const c = JSON.parse(JSON.stringify(GOOD)); fn(c); return c; };
const check = (content, extra = {}) => checkPage({ route: '/faq', schema: SCHEMA, content, level: 'policy', ...extra });
const fields = (r) => r.errors.map((e) => `${e.rule}@${e.field}`);

describe('contentStrings', () => {
  test('lists every text and textarea value with its path', () => {
    assert.deepEqual(contentStrings(SCHEMA, GOOD).map((s) => s.path), ['hero.title', 'hero.sub', 'faqs[0].q', 'faqs[0].a', 'demo.bill']);
  });
});

describe('site-wide content policy', () => {
  test('ships the two sweeps pricing.test.js runs on every file', () => {
    assert.equal(SITEWIDE.length, 2);
  });

  test('a rupee figure other than the published price is refused', () => {
    const r = check(withContent((c) => { c.faqs[0].a = 'Plans from ₹999 a month.'; }));
    assert.deepEqual(fields(r), ['price_figure@content.faqs[0].a']);
    assert.match(r.errors[0].message, /^faqs\[0\]\.a states ₹999/);
  });

  test('the published price itself, and the token, are fine', () => {
    assert.deepEqual(check(withContent((c) => { c.faqs[0].a = 'From ₹6,500 a year.'; })).errors, []);
    assert.deepEqual(check(GOOD).errors, []);
  });

  test('a figure in an exempt field (a demo bill) is not a price we charge', () => {
    assert.deepEqual(check(withContent((c) => { c.demo.bill = 'Total ₹8,400. Cash or UPI?'; })).errors, []);
  });

  test('a claim that full pricing is published is refused', () => {
    const r = check(withContent((c) => { c.faqs[0].a = 'Every plan and every price is on the website.'; }));
    assert.deepEqual(fields(r), ['pricing_boast@content.faqs[0].a']);
  });

  test('page-specific rules run only for their own schema', () => {
    const noQuestionMarks = () => [{ rule: 'house_style', path: 'hero.title', message: 'breaks house style' }];
    assert.deepEqual(fields(check(GOOD, { policies: { fixture: [noQuestionMarks] } })), ['house_style@content.hero.title']);
    assert.deepEqual(check(GOOD, { policies: { other: [noQuestionMarks] } }).errors, []);
    assert.equal(checkContent({ schema: SCHEMA, content: GOOD, policies: {} }).length, 0);
  });
});

describe('checkPage', () => {
  test('an SEO-only page is checked on its SEO', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'FAQ | RestroBomb' }, level: 'policy' });
    assert.deepEqual(fields(r), ['brand_repeated@metaTitle']);
  });

  test('completeness does not run SEO policy', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'FAQ | RestroBomb' }, level: 'complete' });
    assert.deepEqual(r.errors, []);
  });

  test('content that is not finished fails completeness with content.<path> fields', () => {
    const r = checkPage({ route: '/faq', schema: SCHEMA, content: withContent((c) => { c.hero.title = ''; }), level: 'complete' });
    assert.deepEqual(r.errors, [{ rule: 'required', field: 'content.hero.title', message: 'hero.title is required' }]);
  });

  test('policy waits until the content is complete, so one mistake is not reported twice', () => {
    const r = check(withContent((c) => { c.hero.title = ''; c.faqs[0].a = 'From ₹999.'; }));
    assert.deepEqual(fields(r), ['required@content.hero.title']);
  });

  test('content with no schema cannot be checked, and says so', () => {
    const r = checkPage({ route: '/faq', schema: null, content: GOOD, level: 'policy' });
    assert.deepEqual(fields(r), ['no_schema@content']);
  });

  test('SEO warnings come through and never block', () => {
    const r = checkPage({ route: '/faq', seo: { metaTitle: 'x'.repeat(70) }, level: 'policy' });
    assert.deepEqual(r.errors, []);
    assert.equal(r.warnings[0].field, 'metaTitle');
  });

  test('contentViolation maps a validator error into the API shape', () => {
    assert.deepEqual(contentViolation({ rule: 'too_long', path: 'hero.title', message: 'is 90 characters; the limit is 80' }), {
      rule: 'too_long', field: 'content.hero.title', message: 'hero.title is 90 characters; the limit is 80',
    });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/cms/pure/pageCheck.test.js`
Expected: FAIL — `Cannot find module '.../pageCheck.js'`.

- [ ] **Step 3: Implement the string walker**

`server/src/cms/pure/policy/strings.js`:

```js
/** Every text and textarea value in a page's content, with its path. */
export function contentStrings(schema, content) {
  const out = [];
  const walk = (field, value, path) => {
    if (field.type === 'text' || field.type === 'textarea') {
      if (typeof value === 'string') out.push({ path, value });
      return;
    }
    if (field.type === 'group' && value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(field.fields)) walk(child, value[key], path ? `${path}.${key}` : key);
      return;
    }
    if (field.type === 'list' && Array.isArray(value)) {
      value.forEach((item, i) => walk(field.item, item, `${path}[${i}]`));
    }
  };
  walk({ type: 'group', fields: schema.fields }, content, '');
  return out;
}
```

- [ ] **Step 4: Implement the policy engine**

`server/src/cms/pure/policy/index.js`:

```js
/**
 * Editorial policy for page content: the rules website/lib/*.test.js enforce
 * against website/data/ today, moved here so they keep holding once that data
 * lives in the CMS (spec, "Content policy").
 *
 *   SITEWIDE — the whole-tree sweeps in pricing.test.js, which scan every
 *              file and so apply to every page's content.
 *   POLICIES — page-specific rules keyed by schemaKey. Each cutover wave
 *              ports the rules its pages' tests carry (pricing.test.js,
 *              competitors.test.js, platformPages.test.js) in the same change
 *              that adds the schema. Each rule applies to exactly the pages
 *              and fields its source test covers — none is widened.
 *
 * A rule is (content, { schema, route }) → [{ rule, path, message }], with
 * `message` a predicate fragment like the validator's.
 */

import { contentStrings } from './strings.js';
import { PRICE_FROM } from '../siteConstants.js';

/** Same pattern website/lib/pricing.test.js sweeps the source tree with. */
const PRICE_FIGURE = /₹\s?\d[\d,]{2,}/g;
/** Same pattern as pricing.test.js "nothing still boasts about publishing full pricing". */
const PRICING_BOAST = /(price|pricing|plan|number|cost)[^.\n]{0,60}\b(is on the (web)?site|published in full|every plan and (every )?(price|number)|without booking a call|no figure you have to book)/i;

const topLevel = (path) => path.split(/[.[]/)[0];

function priceFigures(content, { schema }) {
  const exempt = new Set(schema.priceFigureExempt || []);
  const errors = [];
  for (const { path, value } of contentStrings(schema, content)) {
    if (exempt.has(topLevel(path))) continue;
    for (const figure of value.match(PRICE_FIGURE) || []) {
      if (figure.replace(/\s/g, '') !== PRICE_FROM) {
        errors.push({ rule: 'price_figure', path, message: `states ${figure}. The only price the site publishes is ${PRICE_FROM} — use {priceFrom}` });
      }
    }
  }
  return errors;
}

function pricingBoasts(content, { schema }) {
  const errors = [];
  for (const { path, value } of contentStrings(schema, content)) {
    if (value.split('\n').some((line) => PRICING_BOAST.test(line))) {
      errors.push({ rule: 'pricing_boast', path, message: 'claims the full price is published. The site publishes a starting figure and quotes the rest' });
    }
  }
  return errors;
}

export const SITEWIDE = [priceFigures, pricingBoasts];

export const POLICIES = {};

export function checkContent({ schema, content, route = '', policies = POLICIES }) {
  const own = Object.hasOwn(policies, schema.key) ? policies[schema.key] : [];
  return [...SITEWIDE, ...own].flatMap((rule) => rule(content, { schema, route }));
}
```

- [ ] **Step 5: Implement the page check**

`server/src/cms/pure/pageCheck.js`:

```js
/**
 * Everything a page must satisfy at one gate, in one call. The service runs
 * it at submit ('complete') and approve ('policy'); the website's prebuild
 * runs it again on exactly what will ship, so the three never disagree.
 *
 * Violations come back in the API's shape, { rule, field, message }: SEO
 * fields keep their bare names (metaTitle…), content fields are
 * "content.<path>" and their message leads with the path.
 */

import { checkSeo } from './seoRules.js';
import { validateContent } from './validate.js';
import { checkContent, POLICIES } from './policy/index.js';

export function contentViolation({ rule, path, message }) {
  return { rule, field: `content.${path}`, message: `${path} ${message}` };
}

export function checkPage({ route, schema = null, seo = null, content = null, live = content, level = 'policy', policies = POLICIES }) {
  const errors = [];
  const warnings = [];

  if (level === 'policy' && seo) {
    const result = checkSeo(seo, { route });
    errors.push(...result.errors);
    warnings.push(...result.warnings);
  }

  if (content !== null && content !== undefined) {
    if (!schema) {
      errors.push({ rule: 'no_schema', field: 'content', message: 'this page has content but no content schema to check it against' });
    } else {
      const shape = validateContent({ schema, content, live, route, level: 'complete' });
      errors.push(...shape.errors.map(contentViolation));
      if (level === 'policy' && shape.errors.length === 0) {
        errors.push(...checkContent({ schema, content: shape.content, route, policies }).map(contentViolation));
      }
    }
  }

  return { errors, warnings };
}
```

- [ ] **Step 6: Run the pure suite**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js`
Expected: PASS, including `purity.test.js` over the new `policy/` directory.

- [ ] **Step 7: Commit**

```bash
git add server/src/cms/pure/policy server/src/cms/pure/pageCheck.js server/src/cms/pure/pageCheck.test.js
git commit -m "feat(cms): content policy and one page check shared by submit, approve and the build"
```

---

### Task 6: Build kinds in the queue

**Files:**
- Modify: `server/src/models/SiteBuild.js`, `server/src/services/siteBuild.service.js`
- Test: `server/src/services/siteBuild.service.test.js` (append)

**Interfaces:**
- Produces:
  - `SiteBuild.kind: 'live' | 'preview'` (default `'live'`), `SiteBuild.pageId: ObjectId | null`.
  - `enqueueBuild({ triggeredBy = null, reason = '', kind = 'live', pageId = null }) → SiteBuild` — coalesces with a pending build **of the same kind** only; an unknown kind rejects.
  - `claimNextBuild({ runnerId })` — the oldest pending live build, else the oldest pending preview build, else `null`.
  - `latestBuild({ kind } = {})` — the newest build of that kind, or of any kind when omitted.
  - Documents written before this task have no `kind`. Every query treats a missing kind as live (`{ kind: { $ne: 'preview' } }`), so an already-queued build keeps working through the deploy.

- [ ] **Step 1: Write the failing tests**

Append inside `describe('siteBuild.service', ...)` in `server/src/services/siteBuild.service.test.js`:

```js
  test('a preview never coalesces into a pending live build; previews coalesce with each other', async () => {
    const live = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'applied /faq' });
    const preview = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'preview /faq', kind: 'preview' });
    const again = await svc.enqueueBuild({ triggeredBy: adminId, reason: 'preview /glossary', kind: 'preview' });
    assert.notEqual(String(live._id), String(preview._id));
    assert.equal(String(preview._id), String(again._id));
    assert.equal(live.kind, 'live');
    assert.equal(preview.kind, 'preview');
  });

  test('a pending live build is claimed before an older pending preview', async () => {
    await svc.enqueueBuild({ reason: 'preview first', kind: 'preview' });
    await new Promise((r) => setTimeout(r, 5));
    await svc.enqueueBuild({ reason: 'live second' });
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).kind, 'live');
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).kind, 'preview');
    assert.equal(await svc.claimNextBuild({ runnerId: 'runner-a' }), null);
  });

  test('a build written before kinds existed counts as live', async () => {
    const now = new Date();
    await SiteBuild.collection.insertOne({ status: 'pending', reason: 'legacy', createdAt: now, updatedAt: now });
    const coalesced = await svc.enqueueBuild({ reason: 'new publish' });
    assert.equal(coalesced.reason, 'legacy');
    assert.equal(await SiteBuild.countDocuments({}), 1);
    assert.equal((await svc.claimNextBuild({ runnerId: 'runner-a' })).reason, 'legacy');
  });

  test('latestBuild can be asked for one kind', async () => {
    await svc.enqueueBuild({ reason: 'live' });
    await new Promise((r) => setTimeout(r, 5));
    await svc.enqueueBuild({ reason: 'preview', kind: 'preview', pageId: new mongoose.Types.ObjectId() });
    assert.equal((await svc.latestBuild()).reason, 'preview');
    assert.equal((await svc.latestBuild({ kind: 'live' })).reason, 'live');
    assert.equal((await svc.latestBuild({ kind: 'preview' })).reason, 'preview');
  });

  test('an unknown build kind is refused', async () => {
    await assert.rejects(() => svc.enqueueBuild({ kind: 'staging' }), /unknown build kind/);
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/siteBuild.service.test.js`
Expected: FAIL — the new tests (no `kind` on builds, previews coalesce into live).

- [ ] **Step 3: Add the fields to the model**

In `server/src/models/SiteBuild.js`, add these two fields directly after the `status` field:

```js
    /**
     * 'live' publishes to `current`; 'preview' to the preview site (see
     * services/siteBuildTarget.js) and never touches `current`. Documents
     * written before previews existed have no kind and are live — every
     * query in siteBuild.service.js reads a missing kind that way.
     */
    kind: { type: String, enum: ['live', 'preview'], default: 'live' },
    /** The page whose submit queued this preview. Informational: a preview
     *  build renders every draft on the site, not only this page's. */
    pageId: { type: Schema.Types.ObjectId, ref: 'SitePage', default: null },
```

and add this index directly after the existing `SiteBuildSchema.index({ createdAt: -1 });`:

```js
SiteBuildSchema.index({ status: 1, kind: 1, createdAt: 1 });
```

- [ ] **Step 4: Make the queue kind-aware**

In `server/src/services/siteBuild.service.js`, replace `enqueueBuild`, `claimNextBuild` and `latestBuild` (and the comment above `enqueueBuild`) with:

```js
const KINDS = ['live', 'preview'];

/** A missing kind is a build from before previews existed, which was live. */
const ofKind = (kind) => (kind === 'preview' ? { kind: 'preview' } : { kind: { $ne: 'preview' } });

/**
 * Queue a rebuild. If one of the same kind is already pending it has not read
 * content yet, so this change will be included in it — return that one
 * instead of stacking a duplicate. A RUNNING build has already read its
 * content, so it does not count. Kinds never coalesce: a live apply folded
 * into a preview build would never reach the site.
 */
export async function enqueueBuild({ triggeredBy = null, reason = '', kind = 'live', pageId = null } = {}) {
  if (!KINDS.includes(kind)) throw new Error(`unknown build kind "${kind}"`);
  const pending = await SiteBuild.findOne({ status: 'pending', ...ofKind(kind) }).sort({ createdAt: 1 });
  if (pending) return pending;
  return SiteBuild.create({ status: 'pending', triggeredBy, reason, kind, pageId });
}

/**
 * Atomically take ownership of the next build. Same first-to-ack conditional
 * update the print agents use, so two runners cannot both win. A pending live
 * build goes before any pending preview, however old: an approved change
 * should not wait behind someone's preview. A running build is never
 * interrupted, so a live apply can still wait up to one build.
 */
export async function claimNextBuild({ runnerId }) {
  for (const kind of KINDS) {
    const claimed = await SiteBuild.findOneAndUpdate(
      { status: 'pending', ...ofKind(kind) },
      { $set: { status: 'running', runnerId, startedAt: new Date() } },
      { sort: { createdAt: 1 }, new: true },
    );
    if (claimed) return claimed;
  }
  return null;
}
```

```js
export async function latestBuild({ kind } = {}) {
  return SiteBuild.findOne(kind ? ofKind(kind) : {}).sort({ createdAt: -1 });
}
```

- [ ] **Step 5: Run the build suites**

Run: `cd server && node --test src/services/siteBuild.service.test.js src/controllers/cms.controller.test.js src/controllers/cms.rollback.test.js`
Expected: PASS — the existing coalescing, racing-runner and reclaim tests are unchanged.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/SiteBuild.js server/src/services/siteBuild.service.js server/src/services/siteBuild.service.test.js
git commit -m "feat(cms): the build queue knows live from preview, and live goes first"
```

---

### Task 7: Where each kind of build publishes

**Files:**
- Create: `server/src/services/siteBuildTarget.js`
- Modify: `server/src/scripts/site-build-runner.js`, `server/src/services/sitePage.service.js` (add `markPagesBuilt`)
- Test: `server/src/services/siteBuildTarget.test.js`, `server/src/services/sitePage.service.test.js` (append)

**Interfaces:**
- Produces:
  - `buildTarget(kind, env = process.env, cwd = process.cwd()) → { kind, releasesDir, currentLink, keep, buildEnv }`. Live: `releases/`, `current`, keep 3, `buildEnv = { CMS_MODE: 'live', SITE_PREVIEW: '' }`. Preview: `WEBSITE_PREVIEW_RELEASES_DIR || <WEBSITE_DIR>/preview-releases`, `WEBSITE_PREVIEW_LINK || <WEBSITE_DIR>/preview`, keep 1, `buildEnv = { CMS_MODE: 'preview', SITE_PREVIEW: '1' }`. `kind` undefined means live; any other value throws.
  - `finalizeOutput(kind, outDir)` — for preview, writes `PREVIEW_ROBOTS` (`User-agent: *\nDisallow: /\n`) to `<outDir>/robots.txt`; for live, does nothing.
  - `markPagesBuilt({ startedAt, finishedAt = new Date() }) → number` in `sitePage.service.js` — stamps `lastBuiltAt` on every page applied at or before `startedAt` whose `lastBuiltAt` is older than its `lastAppliedAt`. The spec's `lastBuiltAt` ("set when a live build containing the apply succeeds").
  - The runner: builds with `target.buildEnv` layered over its own env (Decision 8), finalizes, publishes to the target, and after a successful live build calls `markPagesBuilt`.

- [ ] **Step 1: Write the failing tests**

`server/src/services/siteBuildTarget.test.js`:

```js
// A preview build must never reach `current`, and a live build must never be
// built as a preview. Both are decided here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildTarget, finalizeOutput, PREVIEW_ROBOTS } from './siteBuildTarget.js';

const env = { WEBSITE_DIR: '/srv/site/website' };

describe('buildTarget', () => {
  test('a live build publishes to releases/ and current, keeping three', () => {
    assert.deepEqual(buildTarget('live', env), {
      kind: 'live',
      releasesDir: '/srv/site/website/releases',
      currentLink: '/srv/site/website/current',
      keep: 3,
      buildEnv: { CMS_MODE: 'live', SITE_PREVIEW: '' },
    });
  });

  test('a preview build publishes to preview-releases/ and preview, keeping one', () => {
    assert.deepEqual(buildTarget('preview', env), {
      kind: 'preview',
      releasesDir: '/srv/site/website/preview-releases',
      currentLink: '/srv/site/website/preview',
      keep: 1,
      buildEnv: { CMS_MODE: 'preview', SITE_PREVIEW: '1' },
    });
  });

  test('a live build clears SITE_PREVIEW even when the runner has it set', () => {
    const merged = { ...{ SITE_PREVIEW: '1', CMS_MODE: 'preview' }, ...buildTarget('live', env).buildEnv };
    assert.equal(merged.SITE_PREVIEW, '');
    assert.equal(merged.CMS_MODE, 'live');
  });

  test('preview and live never share a directory or a link', () => {
    const live = buildTarget('live', env);
    const preview = buildTarget('preview', env);
    assert.notEqual(preview.currentLink, live.currentLink);
    assert.notEqual(preview.releasesDir, live.releasesDir);
  });

  test('the runner env can move every directory', () => {
    const custom = { WEBSITE_DIR: '/w', WEBSITE_RELEASES_DIR: '/r', WEBSITE_CURRENT_LINK: '/c', WEBSITE_PREVIEW_RELEASES_DIR: '/pr', WEBSITE_PREVIEW_LINK: '/p' };
    assert.equal(buildTarget('live', custom).releasesDir, '/r');
    assert.equal(buildTarget('live', custom).currentLink, '/c');
    assert.equal(buildTarget('preview', custom).releasesDir, '/pr');
    assert.equal(buildTarget('preview', custom).currentLink, '/p');
  });

  test('without WEBSITE_DIR, the website sits beside the server', () => {
    assert.equal(buildTarget('live', {}, '/srv/site/server').currentLink, '/srv/site/website/current');
  });

  test('a build with no kind is a live build; an unknown kind is refused', () => {
    assert.equal(buildTarget(undefined, env).kind, 'live');
    assert.throws(() => buildTarget('staging', env), /unknown build kind/);
  });
});

describe('finalizeOutput', () => {
  test('a preview build\'s robots.txt disallows everything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-out-'));
    writeFileSync(join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
    await finalizeOutput('preview', dir);
    assert.equal(readFileSync(join(dir, 'robots.txt'), 'utf8'), PREVIEW_ROBOTS);
    assert.equal(PREVIEW_ROBOTS, 'User-agent: *\nDisallow: /\n');
  });

  test('a live build\'s robots.txt is left exactly as the site ships it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'site-out-'));
    writeFileSync(join(dir, 'robots.txt'), 'User-agent: *\nAllow: /\n');
    await finalizeOutput('live', dir);
    assert.equal(readFileSync(join(dir, 'robots.txt'), 'utf8'), 'User-agent: *\nAllow: /\n');
  });
});
```

Append inside `describe('sitePage.service', ...)` in `server/src/services/sitePage.service.test.js`:

```js
  test('markPagesBuilt stamps pages applied before the build read them, and only those', async () => {
    await svc.ensurePages();
    const startedAt = new Date();
    await SitePage.updateOne({ route: '/faq' }, { $set: { lastAppliedAt: new Date(startedAt.getTime() - 1000) } });
    await SitePage.updateOne({ route: '/glossary' }, { $set: { lastAppliedAt: new Date(startedAt.getTime() + 1000) } });
    const finishedAt = new Date(startedAt.getTime() + 60000);

    assert.equal(await svc.markPagesBuilt({ startedAt, finishedAt }), 1);
    assert.equal((await SitePage.findOne({ route: '/faq' }).lean()).lastBuiltAt.getTime(), finishedAt.getTime());
    assert.ok(!(await SitePage.findOne({ route: '/glossary' }).lean()).lastBuiltAt, 'applied after the build read the CMS');
    assert.ok(!(await SitePage.findOne({ route: '/pricing' }).lean()).lastBuiltAt, 'never applied');
    assert.equal(await svc.markPagesBuilt({ startedAt, finishedAt }), 0, 'already stamped');
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/siteBuildTarget.test.js src/services/sitePage.service.test.js`
Expected: FAIL — `siteBuildTarget.js` not found; `svc.markPagesBuilt is not a function`.

- [ ] **Step 3: Implement the target**

`server/src/services/siteBuildTarget.js`:

```js
/**
 * Where a build of each kind publishes, and what its `next build` sees.
 *
 * Live builds go to `website/current` (what Nginx serves as restrobomb.com).
 * Preview builds go to `website/preview`, served as preview.restrobomb.com
 * behind basic auth, and never touch `current` (spec, "Preview builds").
 *
 * buildEnv is layered over the runner's own environment for the build child.
 * A live build sets CMS_MODE and clears SITE_PREVIEW explicitly, so a stray
 * variable on the runner can never turn the live site into a preview.
 */

import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

export const PREVIEW_ROBOTS = 'User-agent: *\nDisallow: /\n';

export function buildTarget(kind = 'live', env = process.env, cwd = process.cwd()) {
  const websiteDir = env.WEBSITE_DIR || join(cwd, '..', 'website');
  if (kind === 'live') {
    return {
      kind: 'live',
      releasesDir: env.WEBSITE_RELEASES_DIR || join(websiteDir, 'releases'),
      currentLink: env.WEBSITE_CURRENT_LINK || join(websiteDir, 'current'),
      keep: 3,
      buildEnv: { CMS_MODE: 'live', SITE_PREVIEW: '' },
    };
  }
  if (kind === 'preview') {
    return {
      kind: 'preview',
      releasesDir: env.WEBSITE_PREVIEW_RELEASES_DIR || join(websiteDir, 'preview-releases'),
      currentLink: env.WEBSITE_PREVIEW_LINK || join(websiteDir, 'preview'),
      keep: 1,
      buildEnv: { CMS_MODE: 'preview', SITE_PREVIEW: '1' },
    };
  }
  throw new Error(`unknown build kind "${kind}"`);
}

/**
 * Last touches to a finished build's output before it is published.
 * public/robots.txt is copied into every export verbatim, so a preview
 * overwrites it: search engines must never index a draft.
 */
export async function finalizeOutput(kind, outDir) {
  if (kind === 'preview') await writeFile(join(outDir, 'robots.txt'), PREVIEW_ROBOTS);
}
```

- [ ] **Step 4: Add `markPagesBuilt` to the page service**

Append to `server/src/services/sitePage.service.js`:

```js
/**
 * A live build read the CMS at `startedAt`, so every apply made at or before
 * then is now on the site. The runner calls this after a live build
 * publishes; the spec's `lastBuiltAt`.
 */
export async function markPagesBuilt({ startedAt, finishedAt = new Date() }) {
  if (!startedAt) return 0;
  const res = await SitePage.updateMany(
    {
      lastAppliedAt: { $ne: null, $lte: startedAt },
      $expr: { $lt: [{ $ifNull: ['$lastBuiltAt', new Date(0)] }, '$lastAppliedAt'] },
    },
    { $set: { lastBuiltAt: finishedAt } },
    { timestamps: false },
  );
  return res.modifiedCount;
}
```

- [ ] **Step 5: Point the runner at the target**

Replace the whole of `server/src/scripts/site-build-runner.js` with:

```js
/**
 * Drains the SiteBuild queue.
 *
 * Runs under PM2 beside the API:
 *   pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
 *
 * One build at a time by construction — this process claims a build, runs it
 * to completion, and only then looks for another. A build's kind decides
 * where it publishes (services/siteBuildTarget.js): live builds to `current`,
 * preview builds to `preview`.
 */

// Must stay the FIRST import. PM2 does not load .env, and ES module imports
// are hoisted and evaluated in order before this file's body runs, so a
// dotenv.config() call in the body would run after every import had already
// been evaluated. Loading it here, first, guarantees process.env is populated
// before anything reads it: this file's top-level WEBSITE_DIR constant,
// MONGODB_URI in main(), the release directories in siteBuildTarget.js, and
// CMS_BUILD_URL/CMS_BUILD_TOKEN passed to the build child.
import './loadServerEnv.js';

import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { rm, mkdir } from 'node:fs/promises';
import mongoose from 'mongoose';

import { claimNextBuild, finishBuild, recordBuildPgid, reclaimOrphanedBuilds } from '../services/siteBuild.service.js';
import { publishRelease, releaseName } from '../services/siteRelease.js';
import { buildTarget, finalizeOutput } from '../services/siteBuildTarget.js';
import { markPagesBuilt } from '../services/sitePage.service.js';

const POLL_MS = 10000;
const BUILD_TIMEOUT_MS = 15 * 60 * 1000;
const RUNNER_ID = `${process.env.HOSTNAME || 'host'}-${randomUUID().slice(0, 8)}`;

const WEBSITE_DIR = process.env.WEBSITE_DIR || join(process.cwd(), '..', 'website');
const OUT_DIR = join(WEBSITE_DIR, 'out');

/** Run `npm run build` under nice so it cannot starve the API on this box. */
async function runBuild(buildId, target) {
  // out/ is shared across builds, not per-build. If a previous build's
  // process was orphaned past its timeout (see below) and is still writing
  // here, starting the next build into the same directory could produce a
  // corrupted-but-present index.html that slips past publishRelease's
  // empty-output check. Delete and recreate it before every build so that
  // cannot happen.
  await rm(OUT_DIR, { recursive: true, force: true });
  await mkdir(OUT_DIR, { recursive: true });

  return new Promise((resolve) => {
    const child = spawn('nice', ['-n', '10', 'npm', 'run', 'build'], {
      cwd: WEBSITE_DIR,
      // Own process group so a timeout can kill the whole tree, not just the
      // immediate child — see the timeout handler below.
      detached: true,
      env: {
        ...process.env,
        CMS_BUILD_URL: process.env.CMS_BUILD_URL,
        CMS_BUILD_TOKEN: process.env.CMS_BUILD_TOKEN,
        // Last, so the kind of build — not whatever the runner inherited —
        // decides CMS_MODE and SITE_PREVIEW.
        ...target.buildEnv,
      },
    });

    // detached: true makes `child` the leader of its own process group, so
    // its pid IS the pgid. Record it so that if THIS runner dies mid-build
    // (crash, deploy, memory cap), the next runner's startup sweep
    // (reclaimOrphanedBuilds) can find and kill the orphaned group instead of
    // leaving it to keep writing into out/ underneath a fresh build. Best
    // effort — fire-and-forget; losing this write only means the eventual
    // reclaim can't kill the group, not that the build fails to be reclaimed.
    if (child.pid) {
      recordBuildPgid({ buildId, pgid: child.pid }).catch((err) => {
        console.error(`[runner] failed to record pgid for build ${buildId}: ${err.message}`);
      });
    }

    let output = '';
    const capture = (chunk) => { output += chunk.toString(); };
    child.stdout.on('data', capture);
    child.stderr.on('data', capture);

    const timer = setTimeout(() => {
      // `nice -n 10 npm run build` can fork `next build` as a further
      // descendant rather than exec-replacing itself. Killing only `child`
      // (the `nice`/`npm` process) can leave that descendant running,
      // orphaned, still writing into out/ after we've already moved on to
      // the next queued build. `detached: true` makes `child` the leader of
      // its own process group, so the negative pid reaches the whole group.
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        // Group may already be gone (build finished right as the timer fired).
      }
      output += `\n[runner] killed after ${BUILD_TIMEOUT_MS / 1000}s`;
    }, BUILD_TIMEOUT_MS);

    // spawn() failing to launch the process at all (bad cwd, missing binary,
    // permissions) emits 'error' instead of — or in addition to — 'close'.
    // An EventEmitter that emits 'error' with no listener throws, which would
    // crash this long-running process instead of just failing the one build.
    child.on('error', (err) => {
      clearTimeout(timer);
      output += `\n[runner] failed to start build: ${err.message}`;
      resolve({ code: 1, output });
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

async function drainOnce() {
  const build = await claimNextBuild({ runnerId: RUNNER_ID });
  if (!build) return false;

  const target = buildTarget(build.kind);
  console.log(`[runner] building ${target.kind} ${build._id} (${build.reason})`);
  const { code, output } = await runBuild(build._id, target);

  if (code !== 0) {
    // The symlink is untouched, so the site keeps serving the last good build.
    await finishBuild({ buildId: build._id, status: 'failed', log: output });
    console.error(`[runner] ${target.kind} build ${build._id} failed with code ${code}`);
    return true;
  }

  try {
    await finalizeOutput(target.kind, OUT_DIR);
    const releasePath = await publishRelease({
      outDir: OUT_DIR,
      releasesDir: target.releasesDir,
      currentLink: target.currentLink,
      name: releaseName(),
      keep: target.keep,
    });
    await finishBuild({ buildId: build._id, status: 'succeeded', log: output, releasePath });
    console.log(`[runner] published ${target.kind} ${releasePath}`);
  } catch (err) {
    await finishBuild({ buildId: build._id, status: 'failed', log: `${output}\n[runner] ${err.message}` });
    console.error(`[runner] release failed: ${err.message}`);
    return true;
  }

  if (target.kind === 'live') {
    // Best effort: the site is already published; a missed stamp only
    // leaves an older lastBuiltAt on the dashboard.
    await markPagesBuilt({ startedAt: build.startedAt }).catch((err) => {
      console.error(`[runner] could not record which pages this build carried: ${err.message}`);
    });
  }
  return true;
}

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);

  // A previous runner (crash, deploy, memory cap) may have died mid-build,
  // leaving a SiteBuild stuck in 'running' and possibly a detached process
  // group still writing into out/. Reclaim before this runner starts its own
  // build into that same directory.
  const reclaimed = await reclaimOrphanedBuilds();
  if (reclaimed > 0) {
    console.log(`[runner] reclaimed ${reclaimed} build(s) orphaned by a previous runner`);
  }

  console.log(`[runner] ${RUNNER_ID} watching for builds`);
  for (;;) {
    try {
      const worked = await drainOnce();
      if (!worked) await new Promise((r) => setTimeout(r, POLL_MS));
    } catch (err) {
      console.error('[runner] loop error', err);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }
}

main();
```

- [ ] **Step 6: Run tests and a syntax check of the runner**

Run: `cd server && node --test src/services/siteBuildTarget.test.js src/services/sitePage.service.test.js src/services/siteRelease.test.js && node --check src/scripts/site-build-runner.js`
Expected: PASS, and `node --check` prints nothing. (The runner itself connects to MongoDB and spawns builds, so it is not started here.)

- [ ] **Step 7: Commit**

```bash
git add server/src/services/siteBuildTarget.js server/src/services/siteBuildTarget.test.js server/src/scripts/site-build-runner.js server/src/services/sitePage.service.js server/src/services/sitePage.service.test.js
git commit -m "feat(cms): preview builds publish to their own site, and live builds record what they carried"
```

---

### Task 8: The build feed's two modes

**Files:**
- Modify: `server/src/routes/cmsBuild.routes.js`, `website/lib/cms.js`
- Test: `server/src/routes/cmsBuild.pages.test.js` (edit one test, add one), `server/src/routes/cmsBuild.posts.test.js` (new), `website/lib/cms.preview.test.js` (new)

**Interfaces:**
- Produces:
  - `GET /api/v1/cms/build/pages?mode=live|preview` — preview takes each page's `draft` where one exists, else `live`. `GET /api/v1/cms/build/posts?mode=live|preview` — preview adds `in_review` posts to the published ones; drafts never appear. No `mode` is `live`; any other value is 400 `{ error: 'mode must be "live" or "preview"' }`.
  - Website: `fetchPublishedPosts()` asks for `?mode=preview` when `CMS_MODE=preview`, and bare `/posts` otherwise. `assertPublishable(posts, { preview = false })` — in preview, unsafe markup in a body still throws; every other problem is printed with `console.warn` instead (Decision 6).

- [ ] **Step 1: Write the failing tests**

In `server/src/routes/cmsBuild.pages.test.js`, replace the whole test `'preview mode is not available yet'` with:

```js
  test('preview mode serves each page\'s draft where there is one, else live', async () => {
    await SitePage.create({
      route: '/faq', schemaKey: 'faq', order: 1,
      live: { seo: { metaTitle: 'Live title' }, content: null, schemaVersion: 0 },
      draft: { seo: { metaTitle: 'Draft title' }, content: { hero: { title: 'Draft copy' } }, schemaVersion: 1 },
      draftStatus: 'in_review',
    });
    await SitePage.create({
      route: '/glossary', schemaKey: 'glossary', order: 2,
      live: { seo: { metaTitle: 'Glossary live' }, content: null, schemaVersion: 0 },
      draft: null,
    });
    const res = await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    const [faq, glossary] = res.body.pages;
    assert.equal(faq.seo.metaTitle, 'Draft title');
    assert.deepEqual(faq.content, { hero: { title: 'Draft copy' } });
    assert.equal(faq.schemaVersion, 1);
    assert.equal(glossary.seo.metaTitle, 'Glossary live');
  });

  test('an unknown mode is refused, so a typo can never build the wrong site', async () => {
    await request(app).get('/api/v1/cms/build/pages?mode=draft').set('x-cms-build-token', TOKEN).expect(400);
    await request(app).get('/api/v1/cms/build/pages?mode=live').set('x-cms-build-token', TOKEN).expect(200);
  });
```

`server/src/routes/cmsBuild.posts.test.js`:

```js
// The posts feed in both modes: the live site reads published posts; the
// preview site also reads posts waiting for review. Drafts reach neither.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /api/v1/cms/build/posts', () => {
  let mongoServer, BlogPost, app;
  const TOKEN = 'test-build-token';

  before(async () => {
    process.env.CMS_BUILD_TOKEN = TOKEN;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    BlogPost = (await import('../models/BlogPost.js')).default;
    const router = (await import('./cmsBuild.routes.js')).default;
    app = express();
    app.use('/api/v1/cms/build', router);
  });

  after(async () => {
    delete process.env.CMS_BUILD_TOKEN;
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await BlogPost.deleteMany({});
    for (const [slug, status] of [['live-post', 'published'], ['waiting-post', 'in_review'], ['draft-post', 'draft']]) {
      await BlogPost.create({ slug, title: slug, status, metaTitle: slug, metaDescription: 'd', body: 'Words.', date: '2026-01-01' });
    }
  });

  const slugs = (res) => res.body.posts.map((p) => p.slug).sort();

  test('live serves published posts only', async () => {
    const res = await request(app).get('/api/v1/cms/build/posts').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(slugs(res), ['live-post']);
  });

  test('preview adds posts waiting for review, and never drafts', async () => {
    const res = await request(app).get('/api/v1/cms/build/posts?mode=preview').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(slugs(res), ['live-post', 'waiting-post']);
  });

  test('an unknown mode is refused', async () => {
    await request(app).get('/api/v1/cms/build/posts?mode=all').set('x-cms-build-token', TOKEN).expect(400);
  });
});
```

`website/lib/cms.preview.test.js`:

```js
// Preview builds read posts waiting for review. Kept in its own file:
// cms.js memoises the fetched posts per process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { fetchPublishedPosts, assertPublishable } from './cms.js';

const post = (over = {}) => ({ slug: 's', title: 'T', metaTitle: 'T', metaDescription: 'D', body: 'Words.', relatedSlugs: [], ...over });

function quietly(fn) {
  const warned = [];
  const original = console.warn;
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    fn();
  } finally {
    console.warn = original;
  }
  return warned;
}

test('in preview, policy problems are warnings; unsafe markup still stops the build', () => {
  const competitor = [post({ metaTitle: 'Better than Petpooja' })];
  assert.throws(() => assertPublishable(competitor), /competitor/);
  const warned = quietly(() => assertPublishable(competitor, { preview: true }));
  assert.match(warned.join('\n'), /competitor/);

  const script = [post({ body: '<script>alert(1)</script>' })];
  assert.throws(() => assertPublishable(script, { preview: true }), /<script>/);
});

test('a preview build asks the feed for ?mode=preview', async () => {
  let seen = '';
  const server = await new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      seen = req.url;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ posts: [post()] }));
    });
    s.listen(0, '127.0.0.1', () => resolve(s));
  });
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CMS_BUILD_TOKEN = 'preview-test-token';
  process.env.CMS_MODE = 'preview';
  try {
    const posts = await fetchPublishedPosts();
    assert.equal(seen, '/posts?mode=preview');
    assert.equal(posts[0].slug, 's');
  } finally {
    delete process.env.CMS_MODE;
    await new Promise((r) => server.close(r));
  }
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/routes/cmsBuild.pages.test.js src/routes/cmsBuild.posts.test.js`
Expected: FAIL — preview mode is refused with 400; posts ignore `mode`.
Run: `cd website && node --test lib/cms.preview.test.js`
Expected: FAIL — `assertPublishable` throws in preview; the feed is asked for `/posts`.

- [ ] **Step 3: Give the feed its two modes**

Replace the whole of `server/src/routes/cmsBuild.routes.js` with:

```js
import express from 'express';
import { verifyBuildToken } from '../middleware/buildToken.middleware.js';
import BlogPost from '../models/BlogPost.js';
import SitePage from '../models/SitePage.js';

const router = express.Router();

/**
 * `?mode=live` (the default) is what restrobomb.com renders. `?mode=preview`
 * is what the preview site renders: each page's draft in place of live, and
 * posts waiting for review beside the published ones. Anything else is
 * refused — a typo must never build one site from the other's content.
 */
function modeOf(req, res) {
  const mode = req.query.mode ?? 'live';
  if (mode !== 'live' && mode !== 'preview') {
    res.status(400).json({ error: 'mode must be "live" or "preview"' });
    return null;
  }
  return mode;
}

/**
 * Every post the site shows, bodies included. This is what `next build`
 * reads. Newest first, matching the order the old BLOG_POSTS_LIST produced.
 */
router.get('/posts', verifyBuildToken, async (req, res, next) => {
  try {
    const mode = modeOf(req, res);
    if (!mode) return;
    const statuses = mode === 'preview' ? ['published', 'in_review'] : ['published'];
    const posts = await BlogPost.find({ status: { $in: statuses } })
      .select('-__v')
      .sort({ date: -1 })
      .lean();
    res.json({ posts });
  } catch (err) { next(err); }
});

/**
 * Every page's SEO and content — what the website's prebuild snapshot reads
 * (website/scripts/fetch-cms-snapshot.mjs). In live mode drafts never appear
 * here. An empty list is valid: every page then renders its code defaults.
 */
router.get('/pages', verifyBuildToken, async (req, res, next) => {
  try {
    const mode = modeOf(req, res);
    if (!mode) return;
    const rows = await SitePage.find({}).sort({ order: 1 }).lean();
    res.json({
      pages: rows.map((p) => {
        const source = mode === 'preview' && p.draft ? p.draft : p.live;
        return {
          route: p.route,
          schemaKey: p.schemaKey,
          schemaVersion: source?.schemaVersion || 0,
          seo: source?.seo || null,
          content: source?.content ?? null,
          lastAppliedAt: p.lastAppliedAt || null,
        };
      }),
    });
  } catch (err) { next(err); }
});

export default router;
```

- [ ] **Step 4: Teach the website's post fetch the preview mode**

In `website/lib/cms.js`, replace the whole `assertPublishable` function body's final block — from `  if (problems.length) {` to the closing `}` of that `if` — so that markup problems are collected separately. The complete new function is:

```js
export function assertPublishable(posts, { preview = false } = {}) {
  if (!Array.isArray(posts) || posts.length === 0) {
    throw new Error('CMS returned no published posts — refusing to build a blog with nothing in it');
  }

  const slugs = new Set(posts.map((p) => p.slug));
  const problems = [];
  const markup = [];

  for (const post of posts) {
    for (const field of PUBLIC_TEXT_FIELDS) {
      const match = String(post[field] || '').match(COMPETITOR_PATTERN);
      if (match) problems.push(`${post.slug}: ${field} names a competitor ("${match[1]}")`);
    }
    if (/\|\s*RestroBomb/i.test(String(post.metaTitle || ''))) {
      problems.push(`${post.slug}: metaTitle repeats "| RestroBomb", which the layout template appends`);
    }
    for (const related of post.relatedSlugs || []) {
      if (!slugs.has(related)) {
        // Not a build failure — see the doc comment above. Visible in the
        // build log so it isn't a silent 404 mid-article.
        console.warn(
          `[cms] ${post.slug}: related link "${related}" is not published — dropped from the page`
        );
      }
    }
    for (const [pattern, description] of UNSAFE_MARKUP) {
      if (pattern.test(String(post.body || ''))) {
        markup.push(`${post.slug}: ${description}`);
      }
    }
  }

  // A preview shows posts still in review, which may not meet policy yet —
  // the editor is meant to see them. Unsafe markup is different: it is the
  // one thing that must never render, preview or not.
  if (preview && problems.length) {
    console.warn(`[cms] preview: these posts would not pass a live build:\n  - ${problems.join('\n  - ')}`);
  }
  const blocking = preview ? markup : [...problems, ...markup];
  if (blocking.length) {
    throw new Error(`Content policy violations:\n  - ${blocking.join('\n  - ')}`);
  }
}
```

Then in `fetchPublishedPosts`, replace:

```js
  const targetUrl = new URL(`${url.replace(/\/$/, '')}/posts`);
```

with:

```js
  // A preview build (CMS_MODE=preview, set by the runner) also shows posts
  // waiting for review.
  const preview = process.env.CMS_MODE === 'preview';
  const targetUrl = new URL(`${url.replace(/\/$/, '')}/posts`);
  if (preview) targetUrl.searchParams.set('mode', 'preview');
```

and replace `  assertPublishable(posts);` with `  assertPublishable(posts, { preview });`.

- [ ] **Step 5: Run the affected suites**

Run: `cd server && node --test src/routes/cmsBuild.pages.test.js src/routes/cmsBuild.posts.test.js`
Expected: PASS.
Run: `cd website && npm test`
Expected: PASS, including the existing `blog.test.js` cases for `assertPublishable` and `cms.fetch.test.js`.

- [ ] **Step 6: Commit**

```bash
git add server/src/routes/cmsBuild.routes.js server/src/routes/cmsBuild.pages.test.js server/src/routes/cmsBuild.posts.test.js website/lib/cms.js website/lib/cms.preview.test.js
git commit -m "feat(cms): the build feed serves drafts and posts in review to preview builds only"
```

---

### Task 9: Content in the page service

**Files:**
- Modify: `server/src/models/SitePage.js`, `server/src/services/sitePage.service.js`
- Test: `server/src/services/sitePage.service.test.js` (append; change one assertion)

**Interfaces:**
- Consumes: `schemaFor` (Task 4), `validateContent` (Task 3), `checkPage` / `contentViolation` (Task 5), `enqueueBuild({ kind })` (Task 6), `markPagesBuilt` (Task 7, kept as is).
- Produces:
  - `SitePage.previewBuildId: ObjectId | null`, `SitePage.draftSavedAt: Date | null` (Decision 3).
  - `saveDraft({ pageId, seo, content, draftRevision, actor, note })` — `content` is accepted when the route is `contentSource: 'cms'`, its schema exists, live content exists, and live is at the schema's version; it is shape-checked against live (400 `PolicyError` with `content.<path>` violations) and stored normalized with `draft.schemaVersion = schema.version`. Every save stamps `draftSavedAt`. `advice` is `checkPage(..., 'policy')` on the saved draft — everything approve would say, never blocking.
  - `transitionPage` — **submit** runs `checkPage(..., 'complete')` (422 on failure), queues one preview build and records it as `previewBuildId`, and returns `{ page, build }` with that build. **approve** runs `checkPage(..., 'policy')` in place of Plan 1's `checkSeo`.
  - `restoreRevision` stamps `draftSavedAt` and migrates an old snapshot's content to the current schema version.
  - `contentSchemaFor(page) → schema | null`.
  - `_setContentRulesForTests({ routeEntry?, schemaFor? })`, `_resetContentRulesForTests()` (Decision 7).
  - Error statuses: content on a page still on code → 400 ("…becomes editable here in wave N."); no live content → 400; live behind its schema version → 409; a page with content but no schema → 500 (a developer error).

- [ ] **Step 1: Write the failing tests**

At the top of `server/src/services/sitePage.service.test.js`, add these imports under the existing ones:

```js
import { routeEntry } from '../cms/pure/siteRoutes.js';
import { text, textarea, group, list } from '../cms/pure/fields.js';
```

In the existing test `'approve applies the draft once, queues exactly one build, writes an apply revision'`, change

```js
    assert.equal(await SiteBuild.countDocuments({}), 1);
```

to

```js
    // Submit also queued a preview build; approve queues exactly one live one.
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 1);
```

Then append inside `describe('sitePage.service', ...)`:

```js
  test('submit queues a preview build and records it on the page', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted, build } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    assert.equal(build.kind, 'preview');
    assert.equal(String(build.pageId), String(p._id));
    assert.equal(String(submitted.previewBuildId), String(build._id));
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
  });

  test('every save and restore stamps draftSavedAt', async () => {
    const p = await page();
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    assert.ok(saved.draftSavedAt instanceof Date);
    const [revision] = await svc.listRevisions(p._id);
    await new Promise((r) => setTimeout(r, 5));
    const restored = await svc.restoreRevision({ pageId: p._id, revisionId: revision._id, actor: writer });
    assert.ok(restored.draftSavedAt > saved.draftSavedAt);
  });

  describe('content', () => {
    const FAQ = {
      key: 'faq',
      version: 1,
      tokens: ['priceFrom'],
      fields: {
        hero: group({ title: text({ max: 60 }), sub: textarea({ max: 200, optional: true }) }),
        questions: list({ min: 1, item: group({ q: text({ max: 120 }), a: textarea({ max: 600 }) }) }),
      },
    };
    const LIVE = { hero: { title: 'Questions', sub: '' }, questions: [{ q: 'How long?', a: 'An afternoon.' }] };
    const edited = (fn) => { const c = JSON.parse(JSON.stringify(LIVE)); fn(c); return c; };

    before(() => {
      svc._setContentRulesForTests({
        routeEntry: (route) => (route === '/faq' ? { ...routeEntry(route), contentSource: 'cms' } : routeEntry(route)),
        schemaFor: (key) => (key === 'faq' ? FAQ : null),
      });
    });
    after(() => svc._resetContentRulesForTests());

    async function seeded({ schemaVersion = 1 } = {}) {
      const p = await page('/faq');
      await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': LIVE, 'live.schemaVersion': schemaVersion } });
      return SitePage.findById(p._id).lean();
    }

    test('a page on the CMS saves content into the draft, normalized, and live is untouched', async () => {
      const p = await seeded();
      const { page: saved } = await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.title = '  Answers  '; }), draftRevision: 0, actor: writer });
      assert.equal(saved.draft.content.hero.title, 'Answers');
      assert.equal(saved.draft.schemaVersion, 1);
      assert.equal(saved.live.content.hero.title, 'Questions');
      assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'save' }), 1);
    });

    test('content that does not fit is a 400 naming content.<path>, and nothing is saved', async () => {
      const p = await seeded();
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.extra = 'x'; }), draftRevision: 0, actor: writer }),
        (err) => err.name === 'PolicyError' && err.status === 400 && err.violations[0].field === 'content.hero.extra',
      );
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'none');
    });

    test('an unfinished draft saves, and submit refuses it with 422', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.hero.title = ''; }), draftRevision: 0, actor: writer });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer }),
        (err) => err.status === 422 && err.violations.some((v) => v.rule === 'required' && v.field === 'content.hero.title'),
      );
      assert.equal((await SitePage.findById(p._id).lean()).draftStatus, 'draft');
      assert.equal(await SiteBuild.countDocuments({}), 0, 'a refused submit queues no preview');
    });

    test('save advice shows what approve would refuse, without blocking the save', async () => {
      const p = await seeded();
      const { page: saved, advice } = await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From ₹999 a month.'; }), draftRevision: 0, actor: writer });
      assert.equal(saved.draftStatus, 'draft');
      assert.equal(advice.errors[0].rule, 'price_figure');
      assert.equal(advice.errors[0].field, 'content.questions[0].a');
    });

    test('approve refuses content that breaks policy, and applies content that meets it', async () => {
      const p = await seeded();
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From ₹999 a month.'; }), draftRevision: 0, actor: writer });
      const { page: s1 } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      await assert.rejects(
        () => svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: s1.draftRevision, actor: editor }),
        (err) => err.status === 422 && err.violations[0].rule === 'price_figure',
      );
      const { page: rejected } = await svc.transitionPage({ pageId: p._id, action: 'reject', draftRevision: s1.draftRevision, actor: editor });
      await svc.saveDraft({ pageId: p._id, content: edited((c) => { c.questions[0].a = 'From {priceFrom} a year.'; }), draftRevision: rejected.draftRevision, actor: writer });
      const { page: s2 } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
      const { page: applied } = await svc.transitionPage({ pageId: p._id, action: 'approve', draftRevision: s2.draftRevision, actor: editor });
      assert.equal(applied.live.content.questions[0].a, 'From {priceFrom} a year.');
      assert.equal(applied.live.schemaVersion, 1);
      assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 1);
    });

    test('a page still on code refuses content and says which wave frees it', async () => {
      const p = await page('/glossary');
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: {}, draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && /wave 1/.test(err.message),
      );
    });

    test('a page with no live content yet cannot be edited', async () => {
      const p = await page('/faq');
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: LIVE, draftRevision: 0, actor: writer }),
        (err) => err.status === 400 && /seed/.test(err.message),
      );
    });

    test('live content behind its schema version is a 409 until it is migrated', async () => {
      const p = await seeded({ schemaVersion: 0 });
      await assert.rejects(
        () => svc.saveDraft({ pageId: p._id, content: LIVE, draftRevision: 0, actor: writer }),
        (err) => err.status === 409 && /migrate-site-content/.test(err.message),
      );
    });

    test('an SEO-only save on a CMS page keeps the live content in the draft', async () => {
      const p = await seeded();
      const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
      assert.deepEqual(saved.draft.content, LIVE);
    });

    test('contentSchemaFor follows the rules in force', async () => {
      const p = await seeded();
      assert.equal(svc.contentSchemaFor(p), FAQ);
      assert.equal(svc.contentSchemaFor({ schemaKey: 'glossary' }), null);
    });
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/sitePage.service.test.js`
Expected: FAIL — `svc._setContentRulesForTests is not a function`, submit returns `build: null`, no `draftSavedAt`.

- [ ] **Step 3: Add the two fields to the model**

In `server/src/models/SitePage.js`, add directly after the `draftRevision` field:

```js
    /** When the draft last changed (save or restore). A preview built before
     *  this is stale — draftRevision cannot say so, transitions bump it too. */
    draftSavedAt: { type: Date, default: null },
    /** The preview build queued by the last submit or "Rebuild preview". */
    previewBuildId: { type: Schema.Types.ObjectId, ref: 'SiteBuild', default: null },
```

and in the doc comment at the top of the schema, replace `(seoRules.js now, page schemas in Plan 2)` with `(seoRules.js and the page schemas in pure/schemas/)`.

- [ ] **Step 4: Rewrite the page service**

Replace the whole of `server/src/services/sitePage.service.js` with the following. `markPagesBuilt` (Task 7) is carried over unchanged at the end.

```js
/**
 * The single write path for SitePage, in the spirit of blogPost.service.js.
 *
 * Every change is a conditional update on `draftRevision`, so two editors can
 * never silently overwrite each other and approve always applies exactly the
 * draft that policy just checked.
 *
 * Three gates, all from server/src/cms/pure/ (spec, "Validation and policy"):
 * a save is shape-checked, a submit must be complete, an approve must meet
 * policy. The website's prebuild runs the same checkPage again.
 */

import SitePage from '../models/SitePage.js';
import SitePageRevision from '../models/SitePageRevision.js';
import { SITE_ROUTES, routeEntry } from '../cms/pure/siteRoutes.js';
import { normalizeSeo } from '../cms/pure/seoRules.js';
import { schemaFor, migrateContent } from '../cms/pure/schemas/index.js';
import { validateContent } from '../cms/pure/validate.js';
import { checkPage, contentViolation } from '../cms/pure/pageCheck.js';
import { canPublish } from './blogPost.service.js';
import { enqueueBuild } from './siteBuild.service.js';

/** A refused change that carries the rules it broke. */
export class PolicyError extends Error {
  constructor(violations, { status = 422, message = 'Page does not meet publishing policy' } = {}) {
    super(message);
    this.name = 'PolicyError';
    this.violations = violations;
    this.status = status;
  }
}

function fail(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const STALE = 'Someone else changed this page since you opened it. Reload to see their changes.';

/**
 * Where the service looks up a route's registry entry and a page's schema.
 * Until Plan 3 no page has cut over and no schema exists, so tests swap these
 * to exercise content editing — the same idea as content.js's
 * _resetSnapshotForTests. Production never calls the setters.
 */
const DEFAULT_RULES = { routeEntry, schemaFor: (key) => schemaFor(key) };
let rules = DEFAULT_RULES;

export function _setContentRulesForTests(overrides) {
  rules = { ...DEFAULT_RULES, ...overrides };
}

export function _resetContentRulesForTests() {
  rules = DEFAULT_RULES;
}

/** The schema for a page's content, or null while it has none. */
export function contentSchemaFor(page) {
  return rules.schemaFor(page.schemaKey) || null;
}

/**
 * Makes sure every registry route has a document and carries the registry's
 * current label/group/order. Runs on every list, so it must be a true no-op
 * when nothing changed: Mongoose's automatic timestamps would add
 * `$set: { updatedAt }` to every op and rewrite all 21 documents per GET.
 * They are off here; a new page gets its timestamps on insert instead.
 */
export async function ensurePages() {
  const now = new Date();
  await SitePage.bulkWrite(SITE_ROUTES.map((r, order) => ({
    updateOne: {
      filter: { route: r.route },
      update: {
        $set: { label: r.label, group: r.group, schemaKey: r.schemaKey, order },
        $setOnInsert: {
          route: r.route,
          live: { seo: null, content: null, schemaVersion: 0 },
          draft: null,
          draftStatus: 'none',
          draftRevision: 0,
          createdAt: now,
          updatedAt: now,
        },
      },
      upsert: true,
      timestamps: false,
    },
  })));
}

export async function listPages() {
  await ensurePages();
  return SitePage.find({}).sort({ order: 1 }).lean();
}

export async function getPage(pageId) {
  const page = await SitePage.findById(pageId).lean();
  if (!page) throw fail('Page not found', 404);
  return page;
}

async function record(pageId, snapshot, kind, actor, note = '') {
  await SitePageRevision.create({ pageId, snapshot, kind, editedBy: actor?.id || null, note });
}

/** The draft to build on: the existing draft, or a copy of live. */
function baseDraft(page) {
  return page.draft || {
    seo: page.live?.seo || null,
    content: page.live?.content ?? null,
    schemaVersion: page.live?.schemaVersion || 0,
  };
}

/**
 * The schema a content edit is checked against. Refuses when the page is
 * still served from code, has no live content to edit yet (its wave's seed
 * has not run), or its live content is behind its schema (someone forgot
 * migrate-site-content.js after a schema change).
 */
function editableSchema(page) {
  const entry = rules.routeEntry(page.route);
  if (entry?.contentSource !== 'cms') {
    throw fail(`This page's content is still served from code. It becomes editable here in wave ${entry?.wave ?? '?'}.`, 400);
  }
  const schema = contentSchemaFor(page);
  if (!schema) throw fail(`There is no content schema for "${page.schemaKey}"`, 500);
  if (page.live?.content === null || page.live?.content === undefined) {
    throw fail('This page has no live content yet — run the seed for its wave before editing it here.', 400);
  }
  const liveVersion = page.live.schemaVersion || 0;
  if (liveVersion !== schema.version) {
    throw fail(`This page's content is at schema version ${liveVersion}, but its schema is at ${schema.version}. Run migrate-site-content.js first.`, 409);
  }
  return schema;
}

/** Run one gate over a page's draft ('complete' for submit, 'policy' for approve and advice). */
function checkDraft(page, level) {
  const draft = page.draft || {};
  const content = draft.content ?? null;
  return checkPage({
    route: page.route,
    schema: content !== null ? contentSchemaFor(page) : null,
    seo: draft.seo || null,
    content,
    live: page.live?.content ?? null,
    level,
  });
}

export async function saveDraft({ pageId, seo, content, draftRevision, actor, note = '' }) {
  const page = await getPage(pageId);
  if (seo !== undefined && page.route === '@shared') throw fail('Shared blocks have no SEO of their own', 400);
  if (!Number.isInteger(draftRevision)) throw fail('draftRevision is required', 400);

  const draft = { ...baseDraft(page) };
  if (seo !== undefined) {
    const { seo: clean, errors } = normalizeSeo(seo);
    if (errors.length) throw new PolicyError(errors, { status: 400, message: 'SEO settings are malformed' });
    draft.seo = clean;
  }
  if (content !== undefined) {
    const schema = editableSchema(page);
    const { errors, content: clean } = validateContent({
      schema, content, live: page.live.content, route: page.route, level: 'shape',
    });
    if (errors.length) {
      throw new PolicyError(errors.map(contentViolation), { status: 400, message: 'The content does not fit this page' });
    }
    draft.content = clean;
    draft.schemaVersion = schema.version;
  }

  const saved = await SitePage.findOneAndUpdate(
    { _id: pageId, draftRevision },
    { $set: { draft, draftStatus: 'draft', draftSavedAt: new Date() }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!saved) throw fail(STALE, 409);

  await record(saved._id, saved.draft, 'save', actor, note);
  return { page: saved, advice: checkDraft(saved, 'policy') };
}

function requirePublisher(actor) {
  if (!canPublish(actor)) throw fail('Only an editor can approve or reject page changes', 403);
}

/** Move the draft between statuses, guarded on the revision we read. */
async function move(page, fromStatuses, set) {
  const moved = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision, draftStatus: { $in: fromStatuses } },
    { $set: set, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!moved) throw fail(STALE, 409);
  return moved;
}

/**
 * `draftRevision` pins a transition to the draft its caller was looking at.
 * Approve and reject require it: an approver judges a diff, and a writer can
 * save and resubmit new content while that diff is on screen — without the
 * pin, Approve would apply content no human reviewed. Submit and discard
 * accept it and check it when given.
 */
export async function transitionPage({ pageId, action, draftRevision, actor }) {
  const page = await getPage(pageId);
  const status = page.draftStatus;

  if (action === 'approve' || action === 'reject') {
    requirePublisher(actor);
    if (draftRevision === undefined || draftRevision === null) {
      throw fail(`draftRevision is required to ${action} a page`, 400);
    }
  }
  if (draftRevision !== undefined && draftRevision !== null) {
    if (!Number.isInteger(draftRevision)) throw fail('draftRevision must be a whole number', 400);
    if (draftRevision !== page.draftRevision) throw fail(STALE, 409);
  }

  if (action === 'submit') {
    if (status !== 'draft') throw fail(`Only a draft can be submitted (this page is "${status}")`, 400);
    const { errors } = checkDraft(page, 'complete');
    if (errors.length) throw new PolicyError(errors, { message: 'This draft is not finished yet' });
    // Queued before the move so the page records it in the same guarded
    // update. If the move then loses a race, an extra preview is harmless.
    const build = await enqueueBuild({
      kind: 'preview', pageId: page._id, triggeredBy: actor?.id || null, reason: `preview ${page.route}`,
    });
    const submitted = await move(page, ['draft'], { draftStatus: 'in_review', previewBuildId: build._id });
    return { page: submitted, build };
  }

  if (action === 'discard') {
    if (status === 'none') throw fail('There is no draft to discard', 400);
    return { page: await move(page, ['draft', 'in_review'], { draft: null, draftStatus: 'none' }), build: null };
  }

  if (action === 'reject') {
    if (status !== 'in_review') throw fail('Only a page in review can be rejected', 400);
    return { page: await move(page, ['in_review'], { draftStatus: 'draft' }), build: null };
  }

  if (action === 'approve') {
    if (status !== 'in_review') throw fail('Only a page in review can be approved', 400);
    const { errors } = checkDraft(page, 'policy');
    if (errors.length) throw new PolicyError(errors);

    const applied = await move(page, ['in_review'], {
      live: page.draft,
      draft: null,
      draftStatus: 'none',
      lastAppliedAt: new Date(),
      lastAppliedBy: actor?.id || null,
    });
    await record(applied._id, applied.live, 'apply', actor);
    const build = await enqueueBuild({ triggeredBy: actor?.id || null, reason: `applied ${applied.route}` });
    return { page: applied, build };
  }

  throw fail(`"${action}" is not something a page can do`, 400);
}

export async function listRevisions(pageId) {
  // _id breaks createdAt ties in insertion order (see blogPost.service.js).
  return SitePageRevision.find({ pageId }).sort({ createdAt: -1, _id: -1 }).lean();
}

/**
 * Copies an old snapshot forward into the draft; history is never mutated.
 * A snapshot saved under an older schema version is migrated on the way in,
 * so the draft is always in the current shape.
 */
export async function restoreRevision({ pageId, revisionId, actor }) {
  const page = await getPage(pageId);
  const revision = await SitePageRevision.findOne({ _id: revisionId, pageId }).lean();
  if (!revision) throw fail('Revision not found', 404);

  let snapshot = revision.snapshot;
  const schema = contentSchemaFor(page);
  const version = snapshot?.schemaVersion || 0;
  if (schema && snapshot?.content != null && version !== schema.version) {
    snapshot = { ...snapshot, content: migrateContent(schema, snapshot.content, version), schemaVersion: schema.version };
  }

  const restored = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision },
    { $set: { draft: snapshot, draftStatus: 'draft', draftSavedAt: new Date() }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!restored) throw fail(STALE, 409);

  await record(restored._id, restored.draft, 'restore', actor, `restored revision ${revisionId}`);
  return restored;
}

/**
 * A live build read the CMS at `startedAt`, so every apply made at or before
 * then is now on the site. The runner calls this after a live build
 * publishes; the spec's `lastBuiltAt`.
 */
export async function markPagesBuilt({ startedAt, finishedAt = new Date() }) {
  if (!startedAt) return 0;
  const res = await SitePage.updateMany(
    {
      lastAppliedAt: { $ne: null, $lte: startedAt },
      $expr: { $lt: [{ $ifNull: ['$lastBuiltAt', new Date(0)] }, '$lastAppliedAt'] },
    },
    { $set: { lastBuiltAt: finishedAt } },
    { timestamps: false },
  );
  return res.modifiedCount;
}
```

- [ ] **Step 5: Run the page suites**

Run: `cd server && node --test src/services/sitePage.service.test.js src/controllers/sitePages.controller.test.js src/cms/pure/*.test.js`
Expected: PASS — every Plan 1 test still holds (`'content is not editable yet'` still gets its 400, now with the wave message), plus the new ones.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/SitePage.js server/src/services/sitePage.service.js server/src/services/sitePage.service.test.js
git commit -m "feat(cms): pages on the CMS can edit content, and submitting builds a preview"
```

---

### Task 10: Preview requests, the editor payload, and blog previews

**Files:**
- Create: `server/src/utils/previewUrl.js`
- Modify: `server/src/services/sitePage.service.js` (append), `server/src/controllers/sitePages.controller.js`, `server/src/routes/cms.routes.js`, `server/src/controllers/cms.controller.js`
- Test: `server/src/services/sitePage.service.test.js`, `server/src/controllers/sitePages.controller.test.js`, `server/src/controllers/cms.controller.test.js` (append to each)

**Interfaces:**
- Consumes: `enqueueBuild`, `latestBuild({ kind })` (Task 6), `contentSchemaFor` (Task 9), `serializeSchema` (Task 4).
- Produces:
  - `previewUrl(path = '/') → string` — `WEBSITE_PREVIEW_URL` (default `https://preview.restrobomb.com`) + path; a path that does not start with `/` (such as `@shared`) becomes `/`.
  - `requestPreview({ pageId, actor }) → { page, build }` — 400 without a draft; queues a preview build, records `previewBuildId`, leaves `draftRevision` alone.
  - `previewBuildFor(page) → { _id, kind, status, startedAt, finishedAt, createdAt } | null`.
  - `GET /superadmin/cms/pages/:id` → `{ page, entry, schema, previewBuild, previewUrl, viewer }`.
  - `POST /superadmin/cms/pages/:id/preview` → `{ page, build }` (permission `content`).
  - Blog: moving a post to `in_review` queues a preview build (response `build.kind === 'preview'`); `GET /posts/:id` adds `previewUrl` (`<preview site>/blog/<slug>`).
  - `GET /superadmin/cms/build/latest` → `{ build: <latest live>, preview: <latest preview> }` (Decision 4).

- [ ] **Step 1: Write the failing tests**

Append inside `describe('sitePage.service', ...)` in `server/src/services/sitePage.service.test.js` (outside the nested `content` block):

```js
  test('requestPreview needs a draft, queues a preview, and never bumps draftRevision', async () => {
    const p = await page();
    await assert.rejects(() => svc.requestPreview({ pageId: p._id, actor: writer }), (err) => err.status === 400);
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: after, build } = await svc.requestPreview({ pageId: p._id, actor: writer });
    assert.equal(build.kind, 'preview');
    assert.equal(after.draftRevision, saved.draftRevision);
    assert.equal(String(after.previewBuildId), String(build._id));
    assert.equal((await svc.previewBuildFor(after)).status, 'pending');
    assert.equal(await svc.previewBuildFor({ previewBuildId: null }), null);
  });
```

Append inside `describe('sitePages.controller', ...)` in `server/src/controllers/sitePages.controller.test.js`:

```js
  test('GET /pages/:id carries the schema (none yet), the preview build and the preview address', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
    assert.equal(res._body.schema, null);
    assert.equal(res._body.previewBuild, null);
    assert.equal(res._body.previewUrl, 'https://preview.restrobomb.com/faq');
  });

  test('WEBSITE_PREVIEW_URL moves the preview address', async () => {
    process.env.WEBSITE_PREVIEW_URL = 'https://staging.example.com/';
    try {
      const id = await faqId();
      const res = fakeRes();
      await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
      assert.equal(res._body.previewUrl, 'https://staging.example.com/faq');
    } finally {
      delete process.env.WEBSITE_PREVIEW_URL;
    }
  });

  test('POST /pages/:id/preview needs a draft, then queues a preview build', async () => {
    const id = await faqId();
    const refused = fakeRes();
    await ctrl.requestPreview({ params: { id }, user: writer }, refused, noNext);
    assert.equal(refused._status, 400);

    await ctrl.updateDraft({ params: { id }, body: { seo: { metaTitle: 'Questions' }, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.requestPreview({ params: { id }, user: writer }, res, noNext);
    assert.equal(res._status, 200);
    assert.equal(res._body.build.kind, 'preview');
    assert.equal(String(res._body.page.previewBuildId), String(res._body.build._id));

    const detail = fakeRes();
    await ctrl.getPage({ params: { id }, user: writer }, detail, noNext);
    assert.equal(String(detail._body.previewBuild._id), String(res._body.build._id));
  });

  test('POST /pages/:id/preview with a malformed id is a 404', async () => {
    const res = fakeRes();
    await ctrl.requestPreview({ params: { id: 'nope' }, user: writer }, res, noNext);
    assert.equal(res._status, 404);
  });
```

Append inside `describe('cms.controller', ...)` in `server/src/controllers/cms.controller.test.js`:

```js
  test('submitting a post for review queues a preview build, not a live one', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    await ctrl.transitionPost({ params: { id: String(post._id) }, body: { to: 'in_review' }, user: writer }, res, collector().next);
    assert.equal(res._status, 200);
    assert.equal(res._body.build.kind, 'preview');
    assert.equal(await SiteBuild.countDocuments({ kind: 'live' }), 0);
  });

  test('a post carries its address on the preview site', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    const res = fakeRes();
    await ctrl.getPost({ params: { id: String(post._id) }, user: writer }, res, collector().next);
    assert.equal(res._body.previewUrl, `https://preview.restrobomb.com/blog/${post.slug}`);
  });

  test('the latest build is reported per kind, so a failed preview never reads as a failed site', async () => {
    const builds = await import('../services/siteBuild.service.js');
    await builds.enqueueBuild({ reason: 'live one' });
    await builds.enqueueBuild({ reason: 'preview one', kind: 'preview' });
    const res = fakeRes();
    await ctrl.getLatestBuild({ user: writer }, res, collector().next);
    assert.equal(res._body.build.reason, 'live one');
    assert.equal(res._body.preview.reason, 'preview one');
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/sitePage.service.test.js src/controllers/sitePages.controller.test.js src/controllers/cms.controller.test.js`
Expected: FAIL — `requestPreview` does not exist; `schema`/`previewUrl` missing; blog submit returns `build: null`; `preview` missing from latest build.

- [ ] **Step 3: Add the preview address helper**

`server/src/utils/previewUrl.js`:

```js
/**
 * The address of a path on the preview site (preview.restrobomb.com, basic
 * auth, never indexed). WEBSITE_PREVIEW_URL moves it; anything that is not a
 * path — the "@shared" blocks — opens the preview's home page.
 */
export function previewUrl(path = '/') {
  const base = (process.env.WEBSITE_PREVIEW_URL || 'https://preview.restrobomb.com').replace(/\/+$/, '');
  return `${base}${String(path).startsWith('/') ? path : '/'}`;
}
```

- [ ] **Step 4: Add preview requests to the page service**

In `server/src/services/sitePage.service.js`, add `import SiteBuild from '../models/SiteBuild.js';` under the `SitePageRevision` import, then append:

```js
/**
 * Queue a fresh preview build for this page's draft — the editor's "Build
 * preview" / "Rebuild preview". A preview build renders every draft on the
 * site, so this is also how a stale preview catches up. It changes no draft,
 * so draftRevision stays where it is.
 */
export async function requestPreview({ pageId, actor }) {
  const page = await getPage(pageId);
  if (page.draftStatus === 'none') throw fail('There is no draft to preview', 400);
  const build = await enqueueBuild({
    kind: 'preview', pageId: page._id, triggeredBy: actor?.id || null, reason: `preview ${page.route}`,
  });
  const updated = await SitePage.findByIdAndUpdate(page._id, { $set: { previewBuildId: build._id } }, { new: true }).lean();
  return { page: updated, build };
}

/** The preview build recorded on this page, trimmed to what the editor shows. */
export async function previewBuildFor(page) {
  if (!page?.previewBuildId) return null;
  return SiteBuild.findById(page.previewBuildId).select('kind status startedAt finishedAt createdAt').lean();
}
```

- [ ] **Step 5: Extend the page controller and route**

In `server/src/controllers/sitePages.controller.js`, add these imports under the existing ones:

```js
import { serializeSchema } from '../cms/pure/schemas/index.js';
import { previewUrl } from '../utils/previewUrl.js';
```

replace the whole `getPage` handler with:

```js
export async function getPage(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const page = await pages.getPage(req.params.id);
    res.json({
      page,
      entry: routeEntry(page.route),
      // The editor builds the Content tab from this; null until the page's
      // wave adds its schema.
      schema: serializeSchema(pages.contentSchemaFor(page)),
      previewBuild: await pages.previewBuildFor(page),
      previewUrl: previewUrl(page.route),
      viewer: { canPublish: canPublish(req.user) },
    });
  } catch (err) { sendError(res, next, err); }
}
```

and add after `transitionPage`:

```js
export async function requestPreview(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    res.json(await pages.requestPreview({ pageId: req.params.id, actor: req.user }));
  } catch (err) { sendError(res, next, err); }
}
```

In `server/src/routes/cms.routes.js`, add after the `/pages/:id/transition` line:

```js
router.post('/pages/:id/preview', ...write(), sitePages.requestPreview);
```

- [ ] **Step 6: Blog previews and the per-kind latest build**

In `server/src/controllers/cms.controller.js`, add `import { previewUrl } from '../utils/previewUrl.js';` with the other imports.

In `getPost`, replace

```js
    res.json({ post: withFlags(post), viewer: { canPublish: canPublish(req.user) } });
```

with

```js
    res.json({
      post: withFlags(post),
      viewer: { canPublish: canPublish(req.user) },
      // Where the post shows while it is in review (spec, "Preview builds").
      previewUrl: previewUrl(`/blog/${post.slug}`),
    });
```

In `transitionPost`, replace

```js
    let build = null;
    if (to === 'published' || (to === 'draft' && wasPublished)) {
      build = await builds.enqueueBuild({
        triggeredBy: req.user?.id,
        reason: `${to === 'published' ? 'published' : 'unpublished'} ${post.slug}`,
      });
    }
```

with

```js
    let build = null;
    if (to === 'published' || (to === 'draft' && wasPublished)) {
      build = await builds.enqueueBuild({
        triggeredBy: req.user?.id,
        reason: `${to === 'published' ? 'published' : 'unpublished'} ${post.slug}`,
      });
    } else if (to === 'in_review') {
      // A post waiting for review is shown on the preview site, which only
      // changes when a preview build runs. The live site is untouched.
      build = await builds.enqueueBuild({
        kind: 'preview',
        triggeredBy: req.user?.id,
        reason: `preview post ${post.slug}`,
      });
    }
```

Replace the whole `getLatestBuild` handler with:

```js
/**
 * The live site's latest build and the preview site's, separately. The
 * newest build of either kind would let a failed preview hide a failed live
 * build, and "the site is still showing the previous version" is only true
 * of a live one.
 */
export async function getLatestBuild(req, res, next) {
  try {
    const [build, preview] = await Promise.all([
      builds.latestBuild({ kind: 'live' }),
      builds.latestBuild({ kind: 'preview' }),
    ]);
    res.json({ build, preview });
  } catch (err) { next(err); }
}
```

- [ ] **Step 7: Run the suites**

Run: `cd server && node --test src/services/sitePage.service.test.js src/controllers/sitePages.controller.test.js src/controllers/cms.controller.test.js src/controllers/cms.rollback.test.js src/services/blogPost.service.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/src/utils/previewUrl.js server/src/services/sitePage.service.js server/src/services/sitePage.service.test.js server/src/controllers/sitePages.controller.js server/src/controllers/sitePages.controller.test.js server/src/routes/cms.routes.js server/src/controllers/cms.controller.js server/src/controllers/cms.controller.test.js
git commit -m "feat(cms): editors can build a preview, and posts in review appear on the preview site"
```

---

### Task 11: Schema migration on deploy

**Files:**
- Create: `server/src/scripts/migrate-site-content.js`
- Modify: `server/src/services/sitePage.service.js` (append `migrateAllPages`)
- Test: `server/src/services/sitePage.service.test.js` (append)

**Interfaces:**
- Consumes: `migrateContent` (Task 4), `validateContent` (Task 3).
- Produces:
  - `migrateAllPages({ schemaFor = <the service's lookup> } = {}) → { migrated: string[] (routes), skipped: number }` — upgrades `live.content` and `draft.content` of every page whose schema is newer than its stored `schemaVersion`; checks migrated live content is complete and a migrated draft fits in shape, and throws naming the route before writing anything for that page if not; bumps `draftRevision` when a draft changes (open editors must reload); idempotent.
  - `node src/scripts/migrate-site-content.js` — runs it against `MONGODB_URI` and prints what it did.

- [ ] **Step 1: Write the failing tests**

Append inside `describe('sitePage.service', ...)` in `server/src/services/sitePage.service.test.js` (outside the nested `content` block):

```js
  test('migrateAllPages upgrades live and draft content, bumps the draft revision, and is idempotent', async () => {
    const V2 = {
      key: 'faq',
      version: 2,
      tokens: [],
      fields: { hero: group({ title: text({ max: 60 }) }) },
      migrate(content, from) {
        if (from !== 1) throw new Error(`no path from ${from}`);
        return { hero: { title: content.title } };
      },
    };
    const lookup = (key) => (key === 'faq' ? V2 : null);
    const p = await page('/faq');
    await SitePage.updateOne({ _id: p._id }, {
      $set: {
        'live.content': { title: 'Live' },
        'live.schemaVersion': 1,
        draft: { seo: null, content: { title: 'Draft' }, schemaVersion: 1 },
        draftStatus: 'draft',
        draftRevision: 4,
      },
    });

    const first = await svc.migrateAllPages({ schemaFor: lookup });
    assert.deepEqual(first.migrated, ['/faq']);
    assert.equal(first.skipped, 20);
    const after = await SitePage.findById(p._id).lean();
    assert.deepEqual(after.live.content, { hero: { title: 'Live' } });
    assert.equal(after.live.schemaVersion, 2);
    assert.deepEqual(after.draft.content, { hero: { title: 'Draft' } });
    assert.equal(after.draft.schemaVersion, 2);
    assert.equal(after.draftRevision, 5, 'a migrated draft sends open editors to reload');

    const second = await svc.migrateAllPages({ schemaFor: lookup });
    assert.deepEqual(second.migrated, []);
  });

  test('a migration that produces content its schema refuses stops, naming the page, and changes nothing', async () => {
    const BAD = {
      key: 'faq',
      version: 2,
      tokens: [],
      fields: { hero: group({ title: text({ max: 5 }) }) },
      migrate: (content) => ({ hero: { title: content.title } }),
    };
    const p = await page('/faq');
    await SitePage.updateOne({ _id: p._id }, { $set: { 'live.content': { title: 'Much too long' }, 'live.schemaVersion': 1 } });
    await assert.rejects(() => svc.migrateAllPages({ schemaFor: (k) => (k === 'faq' ? BAD : null) }), /\/faq/);
    assert.equal((await SitePage.findById(p._id).lean()).live.schemaVersion, 1);
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/services/sitePage.service.test.js`
Expected: FAIL — `svc.migrateAllPages is not a function`.

- [ ] **Step 3: Implement the migration pass**

Append to `server/src/services/sitePage.service.js`:

```js
/**
 * Upgrade every page's live and draft content to its schema's current
 * version (spec, "Schema changes after launch"). Run on deploy after any
 * schema bumps `version` — see scripts/migrate-site-content.js — before the
 * next site build, which refuses content at the wrong version.
 *
 * A migrate() that produces content its own schema refuses is a bug in the
 * migration, so it stops here, naming the page, before that page is written.
 * Idempotent: content already at the current version is left alone.
 */
export async function migrateAllPages({ schemaFor: lookup = (key) => rules.schemaFor(key) } = {}) {
  const report = { migrated: [], skipped: 0 };

  for (const page of await SitePage.find({}).sort({ order: 1 }).lean()) {
    const schema = lookup(page.schemaKey);
    if (!schema) {
      report.skipped += 1;
      continue;
    }

    const set = {};
    let live = page.live?.content ?? null;
    const liveVersion = page.live?.schemaVersion || 0;
    if (live !== null && liveVersion !== schema.version) {
      live = migrateContent(schema, live, liveVersion);
      const { errors } = validateContent({ schema, content: live, live, route: page.route, level: 'complete' });
      if (errors.length) {
        throw new Error(`${page.route}: migrated live content does not fit schema "${schema.key}" v${schema.version}: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      }
      set['live.content'] = live;
      set['live.schemaVersion'] = schema.version;
    }

    const draft = page.draft;
    const draftVersion = draft?.schemaVersion || 0;
    if (draft?.content != null && draftVersion !== schema.version) {
      const content = migrateContent(schema, draft.content, draftVersion);
      const { errors } = validateContent({ schema, content, live, route: page.route, level: 'shape' });
      if (errors.length) {
        throw new Error(`${page.route}: migrated draft does not fit schema "${schema.key}" v${schema.version}: ${errors.map((e) => `${e.path} ${e.message}`).join('; ')}`);
      }
      set.draft = { ...draft, content, schemaVersion: schema.version };
    }

    if (Object.keys(set).length === 0) continue;
    const update = { $set: set };
    if (set.draft) update.$inc = { draftRevision: 1 };
    const done = await SitePage.findOneAndUpdate({ _id: page._id, draftRevision: page.draftRevision }, update, { new: true }).lean();
    if (!done) throw new Error(`${page.route} changed while it was being migrated — run the migration again`);
    report.migrated.push(page.route);
  }

  return report;
}
```

- [ ] **Step 4: Add the deploy script**

`server/src/scripts/migrate-site-content.js`:

```js
/**
 * Upgrade every SitePage's content to its schema's current version.
 *
 *   cd server && node src/scripts/migrate-site-content.js
 *
 * Run on deploy whenever a schema in src/cms/pure/schemas/ bumps `version`,
 * before the next site build: the website's prebuild refuses content whose
 * schemaVersion does not match its schema, and the editor refuses to edit it.
 * Safe to run when nothing changed.
 */

// First import: loads server/.env before anything reads process.env.
import './loadServerEnv.js';

import mongoose from 'mongoose';
import { migrateAllPages } from '../services/sitePage.service.js';

async function main() {
  await mongoose.connect(process.env.MONGODB_URI);
  try {
    const { migrated, skipped } = await migrateAllPages();
    const list = migrated.length ? `: ${migrated.join(', ')}` : '';
    console.log(`[migrate-site-content] migrated ${migrated.length} page(s)${list}; ${skipped} page(s) have no content schema yet`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(`[migrate-site-content] ${err.message}`);
  process.exit(1);
});
```

- [ ] **Step 5: Run tests and a syntax check**

Run: `cd server && node --test src/services/sitePage.service.test.js && node --check src/scripts/migrate-site-content.js`
Expected: PASS, and `node --check` prints nothing. Do not run the script: it writes to whatever `MONGODB_URI` points at.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/sitePage.service.js server/src/services/sitePage.service.test.js server/src/scripts/migrate-site-content.js
git commit -m "feat(cms): a deploy-time migration moves page content to its schema's new version"
```

---

### Task 12: The prebuild snapshot checks content

**Files:**
- Create: `website/lib/integrity.js`
- Modify: `website/scripts/fetch-cms-snapshot.mjs`
- Test: `website/lib/cmsSnapshotContent.test.js` (new)

**Interfaces:**
- Consumes: `checkPage` (Task 5), `SCHEMAS` (Task 4), the feed's `?mode=` (Task 8).
- Produces:
  - `INTEGRITY` — `{ [schemaKey]: (content, { route }) → string[] }`, empty; `integrityProblems({ route, schemaKey, content }, checks = INTEGRITY) → string[]`. Waves add the code-integrity checks their pages' tests carry (frame ids in `public/frames/manifest.json`, `art` keys in `ART`).
  - `validatePages(pages, { mode = 'live', schemas = SCHEMAS, integrity = integrityProblems } = {}) → { problems, warnings, kept }`. Per page: content at the wrong `schemaVersion` is a problem naming `migrate-site-content.js`; shape + completeness errors, content with no schema, and integrity problems are problems in both modes; SEO and content **policy** errors are problems in live mode and warnings in preview mode.
  - `fetchSnapshot({ url, token, out, fetchImpl, mode = process.env.CMS_MODE || 'live', schemas, integrity })` — asks for `/pages?mode=preview` in preview mode (bare `/pages` in live, as today); an unknown mode throws; warnings are printed; the snapshot records `mode`. Every failure still deletes the snapshot first.

- [ ] **Step 1: Write the failing test**

`website/lib/cmsSnapshotContent.test.js`:

```js
// The prebuild is the last gate before content becomes HTML: it runs the
// server's own checkPage on exactly the bytes that ship. Its own file because
// it injects fixture schemas — no real schema exists until the first wave.

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchSnapshot, validatePages } from '../scripts/fetch-cms-snapshot.mjs';
import { text, textarea, group, list } from '../../server/src/cms/pure/fields.js';

const FAQ = {
  key: 'faq',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: group({ title: text({ max: 60 }) }),
    questions: list({ min: 1, item: group({ q: text({ max: 120 }), a: textarea({ max: 600 }) }) }),
  },
};
const SCHEMAS = { faq: FAQ };
const GOOD = { hero: { title: 'Questions' }, questions: [{ q: 'How long?', a: 'An afternoon.' }] };
const faq = (over = {}) => ({ route: '/faq', schemaKey: 'faq', schemaVersion: 1, seo: null, content: GOOD, lastAppliedAt: null, ...over });
const withAnswer = (a) => faq({ content: { ...GOOD, questions: [{ q: 'How much?', a }] } });

const check = (pages, opts = {}) => validatePages(pages, { schemas: SCHEMAS, ...opts });

async function quietly(fn) {
  const original = console.warn;
  const warned = [];
  console.warn = (...args) => warned.push(args.join(' '));
  try {
    return { result: await fn(), warned };
  } finally {
    console.warn = original;
  }
}

describe('validatePages — content', () => {
  test('content that fits its schema and meets policy passes in both modes', () => {
    assert.deepEqual(check([faq()]).problems, []);
    assert.deepEqual(check([faq()], { mode: 'preview' }).problems, []);
  });

  test('content at the wrong schema version stops the build and names the fix', () => {
    const { problems } = check([faq({ schemaVersion: 0 })]);
    assert.match(problems[0], /\/faq: .*migrate-site-content/);
  });

  test('unfinished content stops even a preview', () => {
    const unfinished = faq({ content: { ...GOOD, hero: { title: '' } } });
    assert.match(check([unfinished]).problems.join(), /hero\.title is required/);
    assert.match(check([unfinished], { mode: 'preview' }).problems.join(), /hero\.title is required/);
  });

  test('a policy problem stops a live build and is only a warning in a preview', () => {
    const live = check([withAnswer('From ₹999 a month.')]);
    assert.match(live.problems.join(), /₹999/);
    const preview = check([withAnswer('From ₹999 a month.')], { mode: 'preview' });
    assert.deepEqual(preview.problems, []);
    assert.match(preview.warnings.join(), /₹999/);
  });

  test('SEO policy is a warning in a preview too', () => {
    const page = faq({ seo: { canonical: 'https://evil.com/' } });
    assert.match(check([page]).problems.join(), /Canonical/);
    assert.match(check([page], { mode: 'preview' }).warnings.join(), /Canonical/);
  });

  test('content with no schema to check it against stops the build', () => {
    assert.match(check([faq()], { schemas: {} }).problems.join(), /no content schema/);
  });

  test('code-integrity problems stop the build', () => {
    const integrity = ({ route }) => [`frame "kds/9" named on ${route} is not in the frame manifest`];
    assert.match(check([faq()], { integrity }).problems.join(), /kds\/9/);
  });
});

describe('fetchSnapshot — modes', () => {
  let out;
  beforeEach(() => {
    out = join(mkdtempSync(join(tmpdir(), 'cms-snap-')), 'pages.json');
    writeFileSync(out, '{"stale":true}');
  });

  const feed = (pages) => {
    const impl = async (url) => {
      impl.lastUrl = url;
      return { ok: true, status: 200, statusText: 'OK', json: async () => ({ pages }) };
    };
    return impl;
  };
  const opts = (fetchImpl, extra = {}) => ({ url: 'http://cms.test/api/v1/cms/build', token: 't0k', out, fetchImpl, schemas: SCHEMAS, ...extra });

  test('a preview asks for ?mode=preview, records the mode, and prints policy warnings', async () => {
    const impl = feed([withAnswer('From ₹999 a month.')]);
    const { warned } = await quietly(() => fetchSnapshot(opts(impl, { mode: 'preview' })));
    assert.equal(impl.lastUrl, 'http://cms.test/api/v1/cms/build/pages?mode=preview');
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).mode, 'preview');
    assert.match(warned.join('\n'), /₹999/);
  });

  test('a live build asks for /pages exactly as before, and records the mode', async () => {
    const impl = feed([faq()]);
    await fetchSnapshot(opts(impl, { mode: 'live' }));
    assert.equal(impl.lastUrl, 'http://cms.test/api/v1/cms/build/pages');
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).mode, 'live');
  });

  test('an unknown mode throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([]), { mode: 'draft' })), /CMS_MODE/);
    assert.equal(existsSync(out), false);
  });

  test('content at the wrong schema version throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([faq({ schemaVersion: 0 })]))), /migrate-site-content/);
    assert.equal(existsSync(out), false);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd website && node --test lib/cmsSnapshotContent.test.js`
Expected: FAIL — `validatePages` ignores content (no problems for the wrong version, no `warnings`), and `mode` is not a parameter.

- [ ] **Step 3: Add the integrity hook**

`website/lib/integrity.js`:

```js
/**
 * Code-integrity checks on CMS content, run by scripts/fetch-cms-snapshot.mjs.
 * Not editorial rules: they check that a value still points at something the
 * code has — a frame in public/frames/manifest.json, an illustration in ART.
 * Those values are locked in the CMS, so these can only break through a code
 * change, which is why they live on the website side (spec, "Content policy").
 *
 * Keyed by schemaKey. Each cutover wave adds the checks its pages' website
 * tests carry today (platformPages.test.js: frame ids and ART keys).
 * A check is (content, { route }) → string[].
 */

export const INTEGRITY = {};

export function integrityProblems({ route, schemaKey, content }, checks = INTEGRITY) {
  const check = Object.hasOwn(checks, schemaKey) ? checks[schemaKey] : null;
  return check ? check(content, { route }) : [];
}
```

- [ ] **Step 4: Rewrite the snapshot script**

Replace the whole of `website/scripts/fetch-cms-snapshot.mjs` with:

```js
#!/usr/bin/env node
/**
 * prebuild / predev: fetch every page's SEO and content from the CMS once,
 * check it with the same rules the server enforces, and write
 * website/.cms/pages.json for the build to read from disk.
 *
 * Why a separate step instead of fetching inside Next: a fetch in a Server
 * Component is patched by Next (static bailout under output:'export', and a
 * Data Cache that persists between builds on the VPS). A plain Node script
 * before `next build` is invisible to both, runs once rather than per worker,
 * and — unlike the Next bundle — can import server/src/cms/pure/ directly,
 * so the rules here are the server's rules, not a copy.
 *
 * CMS_MODE=preview (set by the site-build runner for preview builds) fetches
 * drafts instead of live content. In preview, editorial policy is reported as
 * warnings so an editor can see a draft that approve would still refuse;
 * shape, completeness, schema versions and code integrity block in both modes.
 *
 * Every failure deletes the snapshot before throwing. A stale snapshot left
 * behind would let a failed fetch ship the previous run's content silently.
 */

import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES, routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';
import { integrityProblems } from '../lib/integrity.js';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SNAPSHOT_PATH = join(WEBSITE_DIR, '.cms', 'pages.json');
export const MODES = ['live', 'preview'];
const TIMEOUT_MS = 30_000;

const same = (a, b) => a.rule === b.rule && a.field === b.field && a.message === b.message;

export function validatePages(pages, { mode = 'live', schemas = SCHEMAS, integrity = integrityProblems } = {}) {
  if (!Array.isArray(pages)) return { problems: ['the CMS feed did not return a pages array'], warnings: [], kept: [] };

  const problems = [];
  const warnings = [];
  const kept = [];
  for (const p of pages) {
    if (!routeEntry(p?.route)) {
      console.warn(`[cms] ignoring a page for unknown route "${p?.route}"`);
      continue;
    }
    const content = p.content ?? null;
    const schema = content !== null && Object.hasOwn(schemas, p.schemaKey) ? schemas[p.schemaKey] : null;
    const version = p.schemaVersion ?? 0;

    if (schema && version !== schema.version) {
      problems.push(`${p.route}: content is at schema version ${version} but the "${p.schemaKey}" schema is at ${schema.version} — run server/src/scripts/migrate-site-content.js`);
    } else {
      const args = { route: p.route, schema, seo: p.seo ?? null, content, live: content };
      const hard = checkPage({ ...args, level: 'complete' }).errors;
      const soft = checkPage({ ...args, level: 'policy' }).errors.filter((e) => !hard.some((h) => same(h, e)));
      for (const e of hard) problems.push(`${p.route}: ${e.message}`);
      for (const e of soft) (mode === 'live' ? problems : warnings).push(`${p.route}: ${e.message}`);
      if (content !== null) {
        for (const message of integrity({ route: p.route, schemaKey: p.schemaKey, content })) problems.push(`${p.route}: ${message}`);
      }
    }

    kept.push({
      route: p.route,
      schemaKey: p.schemaKey ?? '',
      schemaVersion: version,
      seo: p.seo ?? null,
      content,
      lastAppliedAt: p.lastAppliedAt ?? null,
    });
  }

  for (const r of SITE_ROUTES) {
    if (r.contentSource === 'cms' && !kept.some((k) => k.route === r.route && k.content)) {
      problems.push(`${r.route}: served from the CMS, but the CMS has no content for it`);
    }
  }
  return { problems, warnings, kept };
}

export async function fetchSnapshot({
  url = process.env.CMS_BUILD_URL,
  token = process.env.CMS_BUILD_TOKEN,
  out = process.env.CMS_SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH,
  fetchImpl = fetch,
  mode = process.env.CMS_MODE || 'live',
  schemas = SCHEMAS,
  integrity = integrityProblems,
} = {}) {
  await rm(out, { force: true });
  if (!MODES.includes(mode)) throw new Error(`CMS_MODE must be "live" or "preview", not "${mode}"`);
  if (!url || !token) throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');

  const query = mode === 'preview' ? '?mode=preview' : '';
  const res = await fetchImpl(`${url.replace(/\/$/, '')}/pages${query}`, {
    headers: { 'x-cms-build-token': token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CMS page fetch failed: ${res.status} ${res.statusText}`);

  const { pages } = await res.json();
  const { problems, warnings, kept } = validatePages(pages, { mode, schemas, integrity });
  if (warnings.length) console.warn(`[cms] preview — not blocking, but approve would refuse:\n  - ${warnings.join('\n  - ')}`);
  if (problems.length) throw new Error(`CMS pages failed validation:\n  - ${problems.join('\n  - ')}`);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ fetchedAt: new Date().toISOString(), mode, routes: SITE_ROUTES, pages: kept }, null, 2));
  return { out, count: kept.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  fetchSnapshot()
    .then(({ out, count }) => console.log(`[cms] snapshot: ${count} page(s) → ${out}`))
    .catch((err) => {
      console.error(`[cms] ${err.message}`);
      process.exit(1);
    });
}
```

- [ ] **Step 5: Run the website suite**

Run: `cd website && npm test`
Expected: PASS — the new file plus the unchanged `cmsSnapshot.test.js` (live mode, bare `/pages`, canonical policy still fatal).

- [ ] **Step 6: Commit**

```bash
git add website/lib/integrity.js website/scripts/fetch-cms-snapshot.mjs website/lib/cmsSnapshotContent.test.js
git commit -m "feat(website): the prebuild checks page content with the server's rules, softening policy only for previews"
```

---

### Task 13: Pages read content through `getPage`

**Files:**
- Create: `website/lib/codeContent.js`
- Modify: `website/lib/content.js`
- Test: `website/lib/pageContent.test.js` (new), `website/lib/schemaData.test.js` (new)

**Interfaces:**
- Consumes: the snapshot's `routes` and `pages` (Task 12), `resolveTokens` / `tokenValues` (Plan 1).
- Produces:
  - `CODE_CONTENT` — `{ [route]: content }`, empty. Each wave registers its pages' `data/` exports here, already in their schema's shape.
  - `getPage(route, { values = tokenValues(route), codeContent = CODE_CONTENT } = {}) → content` — the snapshot's content when the route's `contentSource` is `'cms'`, the `CODE_CONTENT` entry when `'code'`; every string with tokens resolved; the code export is never mutated. Throws for a route not in the registry, a `cms` route with no content in the snapshot, and a `code` route with no code content.
  - `resolveContentTokens(value, values)` — deep: strings through `resolveTokens`, arrays and objects rebuilt, anything else returned as is.
  - `schemaData.test.js` — every `CODE_CONTENT` route is a registry page, and every one with a schema passes `checkPage(..., 'policy')` against itself. With no entries it proves nothing yet; it is the net each wave lands in.

Spec, "Website rendering → Content": components receive the same shape either way, so a page's cutover is a one-line registry change.

- [ ] **Step 1: Write the failing tests**

`website/lib/pageContent.test.js`:

```js
// getPage is the one door page components get their copy through, whichever
// side of its cutover a page is on.

import { test, describe, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getPage, resolveContentTokens, _resetSnapshotForTests } from './content.js';

const VALUES = { priceFrom: '₹6,500', outletsLive: 31 };
const ROUTES = [
  { route: '/faq', schemaKey: 'faq', contentSource: 'cms' },
  { route: '/glossary', schemaKey: 'glossary', contentSource: 'code' },
  { route: '/terms', schemaKey: 'legal', contentSource: 'cms' },
];
const path = join(mkdtempSync(join(tmpdir(), 'page-content-')), 'pages.json');

function snapshot(pages) {
  writeFileSync(path, JSON.stringify({ routes: ROUTES, pages }));
  process.env.CMS_SNAPSHOT_PATH = path;
  _resetSnapshotForTests();
}

after(() => {
  delete process.env.CMS_SNAPSHOT_PATH;
  _resetSnapshotForTests();
});

describe('getPage', () => {
  test('a page on the CMS gets its content from the snapshot, tokens filled in', () => {
    snapshot([{ route: '/faq', content: { hero: { title: 'From {priceFrom}' } } }]);
    assert.deepEqual(getPage('/faq', { values: VALUES }), { hero: { title: 'From ₹6,500' } });
  });

  test('a page on code gets its code export, tokens filled in, and the export is left alone', () => {
    snapshot([]);
    const codeContent = { '/glossary': { terms: [{ term: 'KDS', line: '{outletsLive} outlets use one' }] } };
    assert.deepEqual(getPage('/glossary', { values: VALUES, codeContent }), { terms: [{ term: 'KDS', line: '31 outlets use one' }] });
    assert.equal(codeContent['/glossary'].terms[0].line, '{outletsLive} outlets use one');
  });

  test('a page on the CMS with no content in the snapshot fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/terms', { values: VALUES }), /\/terms .*snapshot/);
  });

  test('a page on code with no code export fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/glossary', { values: VALUES, codeContent: {} }), /codeContent\.js/);
  });

  test('a route the registry does not know fails the build', () => {
    snapshot([]);
    assert.throws(() => getPage('/nope', { values: VALUES }), /registry/);
  });
});

describe('resolveContentTokens', () => {
  test('fills every string at any depth and leaves other values alone', () => {
    const input = { a: '{priceFrom}', n: 3, yes: true, none: null, list: ['{outletsLive}', { deep: 'x {priceFrom}' }] };
    assert.deepEqual(resolveContentTokens(input, VALUES), { a: '₹6,500', n: 3, yes: true, none: null, list: ['31', { deep: 'x ₹6,500' }] });
  });

  test('an unknown token fails loudly', () => {
    assert.throws(() => resolveContentTokens({ a: '{nope}' }, VALUES), /\{nope\}/);
  });
});
```

`website/lib/schemaData.test.js`:

```js
// Every page whose copy is still served from code must already be in the
// shape of its schema and meet policy — that is what makes a wave's seed a
// plain copy (spec, "Testing → Schemas"). Empty until the first wave
// registers code content in lib/codeContent.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CODE_CONTENT } from './codeContent.js';
import { routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';

test('every code-content entry is a page in the registry', () => {
  for (const route of Object.keys(CODE_CONTENT)) {
    assert.ok(routeEntry(route), `lib/codeContent.js has "${route}", which is not in server/src/cms/pure/siteRoutes.js`);
  }
});

test('code content fits its schema and meets policy', () => {
  for (const [route, content] of Object.entries(CODE_CONTENT)) {
    const key = routeEntry(route)?.schemaKey;
    const schema = Object.hasOwn(SCHEMAS, key) ? SCHEMAS[key] : null;
    assert.ok(schema, `${route} registers code content, but its schema "${key}" is not in pure/schemas/`);
    const { errors } = checkPage({ route, schema, content, live: content, level: 'policy' });
    assert.deepEqual(errors, [], `${route}:\n  ${errors.map((e) => e.message).join('\n  ')}`);
  }
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd website && node --test lib/pageContent.test.js lib/schemaData.test.js`
Expected: FAIL — `getPage` is not exported; `codeContent.js` not found.

- [ ] **Step 3: Add the code-content registry**

`website/lib/codeContent.js`:

```js
/**
 * Page copy still served from code, by route, in the shape of its schema.
 * lib/content.js's getPage() returns an entry here while the route's
 * contentSource is 'code', and the CMS snapshot's content once it is 'cms' —
 * components get the same shape either way, so a cutover is a one-line
 * registry change.
 *
 * Empty until the first wave. A wave adds its pages here in the same change
 * that reshapes their data/ exports to match their schemas, and
 * lib/schemaData.test.js proves the fit before anything is seeded.
 */

export const CODE_CONTENT = {};
```

- [ ] **Step 4: Add `getPage` to content.js**

Replace the whole of `website/lib/content.js` with:

```js
/**
 * The build's view of the CMS pages: website/.cms/pages.json, written by
 * scripts/fetch-cms-snapshot.mjs before every build and dev run. Read from
 * disk, synchronously, at build time — never fetched inside Next.
 *
 * `routes` is the CMS page registry (server/src/cms/pure/siteRoutes.js),
 * carried in the snapshot because the Next bundle cannot import server/.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { CODE_CONTENT } from './codeContent.js';
import { resolveTokens, tokenValues } from './seo/tokens.js';

let cached = null;

export function snapshotPath() {
  return process.env.CMS_SNAPSHOT_PATH || join(process.cwd(), '.cms', 'pages.json');
}

export function readSnapshot() {
  if (cached) return cached;
  let raw;
  try {
    raw = readFileSync(snapshotPath(), 'utf8');
  } catch {
    throw new Error(
      `No CMS snapshot at ${snapshotPath()}. npm runs scripts/fetch-cms-snapshot.mjs before "build" and "dev"; `
      + 'run it by hand with CMS_BUILD_URL and CMS_BUILD_TOKEN set.',
    );
  }
  const parsed = JSON.parse(raw);
  cached = { routes: parsed.routes || [], pages: new Map((parsed.pages || []).map((p) => [p.route, p])) };
  return cached;
}

export function pageRecord(route) {
  return readSnapshot().pages.get(route) || null;
}

export function siteRoutes() {
  return readSnapshot().routes;
}

/** Every string in `value`, at any depth, with its {tokens} filled in. Returns a copy. */
export function resolveContentTokens(value, values) {
  if (typeof value === 'string') return resolveTokens(value, values);
  if (Array.isArray(value)) return value.map((v) => resolveContentTokens(v, values));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveContentTokens(v, values)]));
  }
  return value;
}

/**
 * A page's copy, from the CMS or from code depending on the route's
 * contentSource, with tokens resolved. Throws rather than rendering a page
 * with nothing in it: a missing source is a broken build, not an empty page.
 */
export function getPage(route, { values = tokenValues(route), codeContent = CODE_CONTENT } = {}) {
  const entry = siteRoutes().find((r) => r.route === route);
  if (!entry) throw new Error(`"${route}" is not in the page registry (server/src/cms/pure/siteRoutes.js)`);

  let content;
  if (entry.contentSource === 'cms') {
    content = pageRecord(route)?.content;
    if (content === null || content === undefined) {
      throw new Error(`${route} is served from the CMS, but the snapshot has no content for it`);
    }
  } else {
    content = Object.hasOwn(codeContent, route) ? codeContent[route] : undefined;
    if (content === undefined) throw new Error(`${route} is served from code, but lib/codeContent.js has no entry for it`);
  }
  return resolveContentTokens(content, values);
}

export function _resetSnapshotForTests() {
  cached = null;
}
```

- [ ] **Step 5: Run the website suite**

Run: `cd website && npm test`
Expected: PASS — including `seoMeta.test.js`, which imports `content.js` through `meta.js`.

- [ ] **Step 6: Commit**

```bash
git add website/lib/codeContent.js website/lib/content.js website/lib/pageContent.test.js website/lib/schemaData.test.js
git commit -m "feat(website): pages read their copy from the CMS or from code through one getPage"
```

---

### Task 14: Preview mode on the website

**Files:**
- Create: `website/lib/preview.js`, `website/components/site/PreviewBanner.jsx`
- Modify: `website/lib/seo/meta.js`, `website/app/layout.js`
- Test: `website/lib/preview.test.js` (new); a real preview build (Step 6)

**Interfaces:**
- Produces:
  - `isPreview() → boolean` — `process.env.SITE_PREVIEW === '1'`, read at build time.
  - `buildMetadata` — in preview, `robots = { index: false, follow: false }` for every page and post, whatever `noindex` says; outside preview, unchanged.
  - Root layout in preview: a fixed "PREVIEW — not live" banner, no Plausible or GA4 scripts, and root `robots: { index: false, follow: false }`.
  - (`robots.txt` is the runner's job — Task 7.)

- [ ] **Step 1: Write the failing test**

`website/lib/preview.test.js`:

```js
// A preview build shows drafts. None of it may be indexed or counted as a
// visit, whatever an editor set on the page.

import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { isPreview } from './preview.js';
import { buildMetadata } from './seo/meta.js';

afterEach(() => { delete process.env.SITE_PREVIEW; });

const md = (seo = null) => buildMetadata({ path: '/faq', seo, defaults: { metaTitle: 'FAQ', metaDescription: 'Answers.' } });

test('preview is on only when SITE_PREVIEW is exactly "1"', () => {
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = '';
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = 'true';
  assert.equal(isPreview(), false);
  process.env.SITE_PREVIEW = '1';
  assert.equal(isPreview(), true);
});

test('in preview every page is noindex, nofollow — even one the CMS leaves indexable', () => {
  process.env.SITE_PREVIEW = '1';
  assert.deepEqual(md().robots, { index: false, follow: false });
  assert.deepEqual(md({ noindex: true }).robots, { index: false, follow: false });
});

test('outside preview, only a noindex page gets robots, and it still follows links', () => {
  assert.equal(md().robots, undefined);
  assert.deepEqual(md({ noindex: true }).robots, { index: false, follow: true });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd website && node --test lib/preview.test.js`
Expected: FAIL — `Cannot find module './preview.js'`.

- [ ] **Step 3: Implement the flag and the metadata rule**

`website/lib/preview.js`:

```js
/**
 * True while building the preview site (preview.restrobomb.com). The
 * site-build runner sets SITE_PREVIEW=1 for preview builds and clears it for
 * live ones (server/src/services/siteBuildTarget.js). Read at build time:
 * the output is static, so there is no runtime switch.
 */
export const isPreview = () => process.env.SITE_PREVIEW === '1';
```

In `website/lib/seo/meta.js`, add `import { isPreview } from '../preview.js';` under the existing imports, and replace

```js
  if (seo?.noindex === true) metadata.robots = { index: false, follow: true };
```

with

```js
  // A preview page is never indexed or followed, whatever the CMS says.
  if (isPreview()) metadata.robots = { index: false, follow: false };
  else if (seo?.noindex === true) metadata.robots = { index: false, follow: true };
```

- [ ] **Step 4: Add the banner**

`website/components/site/PreviewBanner.jsx`:

```jsx
/**
 * Pinned across the top of every page of the preview site, so a screenshot
 * of a draft can never pass for the live site.
 */
export default function PreviewBanner() {
  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[100] bg-amber-400 px-4 py-2 text-center text-sm font-semibold text-black"
    >
      PREVIEW — not live. What you see here is waiting for approval.
    </div>
  );
}
```

- [ ] **Step 5: Switch the root layout**

In `website/app/layout.js`:

1. Under `import "./globals.css";` add:

```js
import PreviewBanner from "../components/site/PreviewBanner";
import { isPreview } from "../lib/preview.js";
```

2. In `export const metadata = { … }`, add as the last property (after `verification`):

```js
  // The preview site must never be indexed (see lib/preview.js).
  ...(isPreview() ? { robots: { index: false, follow: false } } : {}),
```

3. Replace the whole `RootLayout` function with:

```jsx
export default function RootLayout({ children }) {
  // Preview builds show drafts: a banner says so, and no analytics run —
  // editors checking a draft are not visitors.
  const preview = isPreview();
  return (
    <html lang="en" className={`scroll-smooth ${instrumentSans.variable} ${tiroDeva.variable} ${anton.variable}`}>
      <body className="bg-void text-hi font-sans antialiased">
        {preview && <PreviewBanner />}
        {children}
        {!preview && (
          <>
            <Script
              defer
              data-domain="restrobomb.com"
              src="https://plausible.io/js/script.js"
              strategy="afterInteractive"
            />
            {/* Google Analytics 4. `afterInteractive` is next/script's equivalent of
                the snippet's `async` — Next owns the loading, so the attribute is
                not repeated here. Runs alongside Plausible, not instead of it. */}
            <Script
              src="https://www.googletagmanager.com/gtag/js?id=G-V5CKS4VCMM"
              strategy="afterInteractive"
            />
            <Script id="ga4" strategy="afterInteractive">
              {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
gtag('config', 'G-V5CKS4VCMM');`}
            </Script>
          </>
        )}
      </body>
    </html>
  );
}
```

- [ ] **Step 6: Build both ways against the stub CMS and compare**

Start the stub CMS in the background (check `lsof -i :4545` shows nothing first; stop it when this step is done):

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website && node scripts/stub-cms.mjs
```

Then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub CMS_MODE=preview SITE_PREVIEW=1 npm run build
grep -o 'PREVIEW — not live' out/index.html | head -1
grep -c 'plausible.io' out/index.html
grep -o '<meta name="robots"[^>]*>' out/index.html out/faq.html
```

Expected: the build prints `[cms] snapshot: 0 page(s)`; the banner text is printed once; the `plausible.io` count is `0`; both files carry `content="noindex, nofollow"`.

```bash
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
grep -c 'PREVIEW — not live' out/index.html
grep -c 'plausible.io' out/index.html
grep -o '<meta name="robots"[^>]*>' out/index.html
npm run check:prices
```

Expected: the banner count is `0`; the `plausible.io` count is at least `1`; the robots grep prints nothing; `check:prices` passes. Record all of this output in your report.

- [ ] **Step 7: Lint and test**

Run: `cd website && npx eslint app/layout.js components/site/PreviewBanner.jsx lib/preview.js lib/seo/meta.js && npm test`
Expected: lint clean on these files; all tests PASS.

- [ ] **Step 8: Commit**

```bash
git add website/lib/preview.js website/lib/preview.test.js website/components/site/PreviewBanner.jsx website/lib/seo/meta.js website/app/layout.js
git commit -m "feat(website): a preview build is bannered, uncounted and never indexed"
```

---

### Task 15: `SchemaForm`

**Files:**
- Create: `client/src/pages/superadmin/SchemaForm.jsx`
- Test: `client/src/pages/superadmin/__tests__/SchemaForm.test.jsx`

**Interfaces:**
- Consumes: a serialized schema as `GET /pages/:id` returns it (Task 10) — plain JSON descriptors (Task 2).
- Produces:
  - `export default function SchemaForm({ schema, value, onChange, disabled = false, problems = [], uploadImage })` — `onChange(nextContent)` receives the whole content object; `problems` are API violations, shown under the field whose `field` is `content.<path>`; `uploadImage(dataUrl) → Promise<url>` enables an upload control on image fields.
  - Named helpers: `labelFor(key)` (`'titleAccent'` → `'Title accent'`), `pathString(parts)` (`['faqs', 2, 'q']` → `'faqs[2].q'`), `emptyValue(field)`.
  - Rendering rules: `text`/`url` → input, `textarea` → textarea, both with a `length / max` counter; `image` → input plus upload; `locked` → a grey read-only chip; `group` → `<fieldset>` with its label as legend; `list` → `<fieldset>`, items labelled `<List> <n>`. A free list offers "Move <item> up/down", "Remove <item>" and "Add to <List>"; "Add" is hidden at `max` and on a list whose items carry a locked field (Decision 2). A fixed list offers none of them. The schema's tokens are listed in a hint.
  - No `dark:` classes (`noDarkClasses.test.jsx` sweeps superadmin sources).

- [ ] **Step 1: Write the failing test**

`client/src/pages/superadmin/__tests__/SchemaForm.test.jsx`:

```jsx
import { describe, test, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SchemaForm, { labelFor, pathString, emptyValue } from '../SchemaForm.jsx';

// The shape GET /pages/:id sends: plain JSON descriptors.
const SCHEMA = {
  key: 'fixture',
  version: 1,
  tokens: ['priceFrom'],
  fields: {
    hero: { type: 'group', fields: { title: { type: 'text', max: 20, optional: false }, heroImage: { type: 'image', optional: true } } },
    faqs: { type: 'list', min: 1, max: 3, fixed: false, item: { type: 'group', fields: { q: { type: 'text', max: 40, optional: false }, a: { type: 'textarea', max: 100, optional: false } } } },
    tabs: { type: 'list', min: 0, max: null, fixed: true, item: { type: 'group', fields: { frame: { type: 'locked' }, label: { type: 'text', max: 20, optional: false } } } },
    cards: { type: 'list', min: 0, max: null, fixed: false, item: { type: 'group', fields: { id: { type: 'locked' }, title: { type: 'text', max: 30, optional: false } } } },
  },
};
const LIVE = {
  hero: { title: 'Hello', heroImage: '' },
  faqs: [{ q: 'Why?', a: 'Because.' }, { q: 'How?', a: 'Like so.' }],
  tabs: [{ frame: 'kds/1', label: 'Tickets' }],
  cards: [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }],
};

function Harness({ onChange = () => {}, ...props }) {
  const [value, setValue] = useState(LIVE);
  return <SchemaForm schema={SCHEMA} value={value} onChange={(v) => { setValue(v); onChange(v); }} {...props} />;
}
const group = (name) => screen.getByRole('group', { name });
const last = (fn) => fn.mock.calls.at(-1)[0];

describe('SchemaForm', () => {
  test('text fields show their value and a counter against their limit', () => {
    render(<Harness />);
    expect(within(group('Hero')).getByLabelText('Title')).toHaveValue('Hello');
    expect(screen.getByText('5 / 20')).toBeInTheDocument();
  });

  test('an edit hands back the whole content with only that value changed', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const title = within(group('Hero')).getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Hi');
    expect(last(onChange).hero.title).toBe('Hi');
    expect(last(onChange).faqs).toEqual(LIVE.faqs);
    expect(last(onChange).tabs).toEqual(LIVE.tabs);
  });

  test('a free list can grow, reorder and shrink', async () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Faqs' }));
    expect(last(onChange).faqs).toHaveLength(3);
    await userEvent.click(screen.getByRole('button', { name: 'Move Faqs 1 down' }));
    expect(last(onChange).faqs.map((f) => f.q)).toEqual(['How?', 'Why?', '']);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Faqs 3' }));
    expect(last(onChange).faqs).toHaveLength(2);
  });

  test('a free list at its maximum offers no Add', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Faqs' }));
    expect(screen.queryByRole('button', { name: 'Add to Faqs' })).toBeNull();
  });

  test('a fixed list edits wording only: no add, remove or move', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Add to Tabs' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tabs 1/ })).toBeNull();
    expect(within(group('Tabs 1')).getByLabelText('Label')).toHaveValue('Tickets');
  });

  test('a locked value is shown and never offered as an input', () => {
    render(<Harness />);
    expect(screen.getByText('kds/1')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('kds/1')).toBeNull();
  });

  test('a free list whose items point at code can be trimmed but not grown', () => {
    render(<Harness />);
    expect(screen.queryByRole('button', { name: 'Add to Cards' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Cards 1' })).toBeInTheDocument();
  });

  test('an uploaded image fills the image field', async () => {
    const uploadImage = vi.fn().mockResolvedValue('https://cdn.example.com/hero.png');
    render(<Harness uploadImage={uploadImage} />);
    await userEvent.upload(screen.getByLabelText(/upload an image/i), new File(['x'], 'hero.png', { type: 'image/png' }));
    await waitFor(() => expect(within(group('Hero')).getByLabelText('Hero image (optional)')).toHaveValue('https://cdn.example.com/hero.png'));
    expect(uploadImage).toHaveBeenCalledTimes(1);
  });

  test('a problem shows under the field it names', () => {
    render(<Harness problems={[{ rule: 'required', field: 'content.faqs[1].a', message: 'faqs[1].a is required' }]} />);
    expect(within(group('Faqs 2')).getByText('faqs[1].a is required')).toBeInTheDocument();
  });

  test('disabled disables every input and list control', () => {
    render(<Harness disabled />);
    for (const box of screen.getAllByRole('textbox')) expect(box).toBeDisabled();
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
  });

  test('the page\'s tokens are listed', () => {
    render(<Harness />);
    expect(screen.getByText(/\{priceFrom\}/)).toBeInTheDocument();
  });
});

describe('SchemaForm helpers', () => {
  test('labelFor, pathString and emptyValue', () => {
    expect(labelFor('titleAccent')).toBe('Title accent');
    expect(labelFor('faqs')).toBe('Faqs');
    expect(pathString(['faqs', 2, 'q'])).toBe('faqs[2].q');
    expect(pathString(['hero'])).toBe('hero');
    expect(emptyValue(SCHEMA.fields.faqs.item)).toEqual({ q: '', a: '' });
    expect(emptyValue(SCHEMA.fields.faqs)).toEqual([]);
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SchemaForm.test.jsx`
Expected: FAIL — `Failed to resolve import "../SchemaForm.jsx"`.

- [ ] **Step 3: Implement**

`client/src/pages/superadmin/SchemaForm.jsx`:

```jsx
import { useState } from 'react';

/**
 * Renders a page's content schema (server/src/cms/pure/schemas/, sent by the
 * API as JSON) as a form. The schema decides what is editable: copy is; a
 * free list can be added to, trimmed and reordered; a fixed list keeps its
 * length and order; a locked value is shown but never edited. The server
 * checks all of it again on save — this form only avoids offering what would
 * be refused.
 */

const INPUT = 'mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500';
const BUTTON = 'rounded border px-2 py-0.5 text-xs disabled:opacity-50';

/** "titleAccent" → "Title accent". */
export function labelFor(key) {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** ['faqs', 2, 'q'] → "faqs[2].q", the path format the server's violations use. */
export function pathString(parts) {
  return parts.reduce((s, p) => (typeof p === 'number' ? `${s}[${p}]` : s ? `${s}.${p}` : String(p)), '');
}

/** What a newly added item starts as. */
export function emptyValue(field) {
  if (field.type === 'group') {
    return Object.fromEntries(Object.entries(field.fields).map(([key, child]) => [key, emptyValue(child)]));
  }
  if (field.type === 'list') return [];
  if (field.type === 'locked') return undefined;
  return '';
}

function setAt(value, [head, ...rest], next) {
  if (head === undefined) return next;
  const base = Array.isArray(value) ? [...value] : { ...(value || {}) };
  base[head] = setAt(value?.[head], rest, next);
  return base;
}

/** Items that carry a locked field point at code: they can be trimmed, never added (the server refuses a new one). */
const keyedItems = (item) => item.type === 'locked'
  || (item.type === 'group' && Object.values(item.fields).some((f) => f.type === 'locked'));

const fieldId = (parts) => `content-${pathString(parts).replace(/[^\w-]/g, '-')}`;

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function Problems({ problems, path }) {
  const mine = problems.filter((p) => p.field === `content.${path}`);
  if (mine.length === 0) return null;
  return (
    <ul className="mt-1 text-xs text-red-600">
      {mine.map((p, i) => <li key={i}>{p.message}</li>)}
    </ul>
  );
}

function TextField({ field, label, value, parts, ctx }) {
  const v = typeof value === 'string' ? value : '';
  const id = fieldId(parts);
  const onChange = (e) => ctx.update(parts, e.target.value);
  return (
    <div>
      <div className="flex items-baseline justify-between text-sm text-gray-600">
        <label htmlFor={id}>{label}{field.optional ? ' (optional)' : ''}</label>
        {field.max && (
          <span className={`text-xs ${v.length > field.max ? 'text-red-600' : 'text-gray-400'}`}>{v.length} / {field.max}</span>
        )}
      </div>
      {field.type === 'textarea' ? (
        <textarea id={id} className={`${INPUT} h-24`} value={v} onChange={onChange} disabled={ctx.disabled} />
      ) : (
        <input
          id={id}
          className={INPUT}
          value={v}
          onChange={onChange}
          disabled={ctx.disabled}
          placeholder={field.type === 'url' ? '/pricing or https://…' : undefined}
        />
      )}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}

function ImageField({ field, label, value, parts, ctx }) {
  const [uploading, setUploading] = useState(false);
  const [uploadFailed, setUploadFailed] = useState(false);
  const v = typeof value === 'string' ? value : '';
  const id = fieldId(parts);

  const upload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadFailed(false);
    try {
      ctx.update(parts, await ctx.uploadImage(await readAsDataUrl(file)));
    } catch {
      setUploadFailed(true);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <label htmlFor={id} className="block text-sm text-gray-600">{label}{field.optional ? ' (optional)' : ''}</label>
      <input id={id} className={INPUT} value={v} onChange={(e) => ctx.update(parts, e.target.value)} disabled={ctx.disabled} placeholder="https://…" />
      {ctx.uploadImage && (
        <label className="mt-1 inline-block text-xs text-gray-600">
          {uploading ? 'Uploading…' : 'Upload an image'}
          <input type="file" accept="image/*" className="ml-2" onChange={upload} disabled={ctx.disabled || uploading} />
        </label>
      )}
      {uploadFailed && <p className="mt-1 text-xs text-red-600">The upload failed. The field is unchanged.</p>}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}

function LockedField({ label, value }) {
  return (
    <div>
      <span className="block text-sm text-gray-600">{label}</span>
      <span className="mt-1 inline-block rounded bg-gray-100 px-2 py-1 font-mono text-xs text-gray-500" title="Set by the site code">
        {typeof value === 'string' ? value : JSON.stringify(value)}
      </span>
    </div>
  );
}

function GroupField({ field, label, value, parts, ctx }) {
  return (
    <fieldset className="space-y-3 rounded border p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">{label}</legend>
      {Object.entries(field.fields).map(([key, child]) => (
        <Field key={key} field={child} label={labelFor(key)} value={value?.[key]} parts={[...parts, key]} ctx={ctx} />
      ))}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </fieldset>
  );
}

function ListField({ field, label, value, parts, ctx }) {
  const items = Array.isArray(value) ? value : [];
  const free = !field.fixed;
  const canAdd = free && !keyedItems(field.item) && (field.max === null || items.length < field.max);
  const setItems = (next) => ctx.update(parts, next);
  const move = (from, to) => {
    const next = [...items];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setItems(next);
  };

  return (
    <fieldset className="space-y-2 rounded border p-3">
      <legend className="px-1 text-sm font-medium text-gray-700">
        {label}
        {field.fixed && <span className="ml-2 text-xs font-normal text-gray-500">Set by the site code — wording only</span>}
      </legend>
      {items.map((item, i) => {
        const itemLabel = `${label} ${i + 1}`;
        return (
          <div key={i} className="space-y-2 rounded border border-gray-200 bg-gray-50 p-2">
            <Field field={field.item} label={itemLabel} value={item} parts={[...parts, i]} ctx={ctx} />
            {free && (
              <div className="flex gap-2">
                <button type="button" className={BUTTON} disabled={ctx.disabled || i === 0} aria-label={`Move ${itemLabel} up`} onClick={() => move(i, i - 1)}>
                  Move up
                </button>
                <button type="button" className={BUTTON} disabled={ctx.disabled || i === items.length - 1} aria-label={`Move ${itemLabel} down`} onClick={() => move(i, i + 1)}>
                  Move down
                </button>
                <button type="button" className={BUTTON} disabled={ctx.disabled} aria-label={`Remove ${itemLabel}`} onClick={() => setItems(items.filter((_, j) => j !== i))}>
                  Remove
                </button>
              </div>
            )}
          </div>
        );
      })}
      {canAdd && (
        <button type="button" className={BUTTON} disabled={ctx.disabled} onClick={() => setItems([...items, emptyValue(field.item)])}>
          Add to {label}
        </button>
      )}
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </fieldset>
  );
}

function Field(props) {
  switch (props.field.type) {
    case 'text':
    case 'textarea':
    case 'url':
      return <TextField {...props} />;
    case 'image':
      return <ImageField {...props} />;
    case 'locked':
      return <LockedField {...props} />;
    case 'group':
      return <GroupField {...props} />;
    case 'list':
      return <ListField {...props} />;
    default:
      return null;
  }
}

export default function SchemaForm({ schema, value, onChange, disabled = false, problems = [], uploadImage }) {
  const ctx = { disabled, problems, uploadImage, update: (parts, next) => onChange(setAt(value, parts, next)) };
  return (
    <div className="space-y-4">
      {schema.tokens?.length > 0 && (
        <p className="text-xs text-gray-500">
          You can write {schema.tokens.map((t) => `{${t}}`).join(', ')} — the site fills these in when it builds.
        </p>
      )}
      {Object.entries(schema.fields).map(([key, field]) => (
        <Field key={key} field={field} label={labelFor(key)} value={value?.[key]} parts={[key]} ctx={ctx} />
      ))}
    </div>
  );
}
```

- [ ] **Step 4: Run it with the dark-class sweep**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SchemaForm.test.jsx src/pages/superadmin/__tests__/noDarkClasses.test.jsx`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/SchemaForm.jsx client/src/pages/superadmin/__tests__/SchemaForm.test.jsx
git commit -m "feat(dashboard): a form that renders any page's content schema"
```

---

### Task 16: The page editor edits content and tracks its preview

**Files:**
- Create: `client/src/pages/superadmin/pageEditorState.js`
- Modify: `client/src/pages/superadmin/StaticPageEditorPage.jsx`, `client/src/api/sitePages.js`
- Test: `client/src/pages/superadmin/__tests__/pageEditorState.test.js`, `client/src/pages/superadmin/__tests__/StaticPageEditorContent.test.jsx` (both new)

**Interfaces:**
- Consumes: `GET /pages/:id` → `{ page, entry, schema, previewBuild, previewUrl, viewer }`, `POST /pages/:id/preview` (Task 10), `SchemaForm` (Task 15).
- Produces:
  - `requestPreview(id)` in `api/sitePages.js` → `{ page, build }`.
  - `previewState(page, build) → 'none' | 'missing' | 'building' | 'failed' | 'stale' | 'ready'` — `none` without a draft; `stale` when `page.draftSavedAt` is after `build.startedAt`.
  - `flattenContent(value) → { [path]: leaf }` and `contentChanges(live, draft) → [{ path, live, proposed }]`.
  - Editor: the Content tab renders `SchemaForm` when `entry.contentSource === 'cms'` and a schema came back, else the existing wave note. Save sends `content` only when the tab is editable, and `seo` only when the page is not `@shared`; the action bar shows for `@shared` once its content is editable. The form is read-only in review. An approver sees a second table, "Content changes waiting for approval". A preview line says where the preview stands, links it when ready, and offers "Build preview" / "Rebuild preview"; while it builds, the editor polls only the build's status — never re-reading the page, which would discard edits on screen.

- [ ] **Step 1: Write the failing tests**

`client/src/pages/superadmin/__tests__/pageEditorState.test.js`:

```js
import { describe, test, expect } from 'vitest';
import { previewState, flattenContent, contentChanges } from '../pageEditorState.js';

const at = (iso) => new Date(iso).toISOString();

describe('previewState', () => {
  const draft = (over = {}) => ({ draftStatus: 'draft', draftSavedAt: at('2026-09-11T10:00:00Z'), ...over });

  test('no draft, nothing to preview', () => {
    expect(previewState({ draftStatus: 'none' }, null)).toBe('none');
  });
  test('a draft with no build yet', () => {
    expect(previewState(draft(), null)).toBe('missing');
  });
  test('pending and running builds are building', () => {
    expect(previewState(draft(), { status: 'pending' })).toBe('building');
    expect(previewState(draft(), { status: 'running', startedAt: at('2026-09-11T10:01:00Z') })).toBe('building');
  });
  test('a failed build', () => {
    expect(previewState(draft(), { status: 'failed' })).toBe('failed');
  });
  test('a build that started after the last save is ready', () => {
    expect(previewState(draft(), { status: 'succeeded', startedAt: at('2026-09-11T10:01:00Z') })).toBe('ready');
  });
  test('a save after the build started makes it stale', () => {
    expect(previewState(draft(), { status: 'succeeded', startedAt: at('2026-09-11T09:59:00Z') })).toBe('stale');
  });
  test('no save time recorded is not stale', () => {
    expect(previewState(draft({ draftSavedAt: null }), { status: 'succeeded', startedAt: at('2026-09-11T09:59:00Z') })).toBe('ready');
  });
});

describe('contentChanges', () => {
  const live = { hero: { title: 'Questions' }, faqs: [{ q: 'A?', a: 'Yes.' }, { q: 'B?', a: 'No.' }] };

  test('flattens to leaf paths', () => {
    expect(flattenContent(live)).toEqual({ 'hero.title': 'Questions', 'faqs[0].q': 'A?', 'faqs[0].a': 'Yes.', 'faqs[1].q': 'B?', 'faqs[1].a': 'No.' });
    expect(flattenContent({ list: [] })).toEqual({ list: '(empty list)' });
  });
  test('nothing changed, nothing listed', () => {
    expect(contentChanges(live, JSON.parse(JSON.stringify(live)))).toEqual([]);
  });
  test('a changed leaf, a removed item and an added one are each listed', () => {
    const draft = { hero: { title: 'Answers' }, faqs: [{ q: 'A?', a: 'Yes.' }] };
    expect(contentChanges(live, draft)).toEqual([
      { path: 'hero.title', live: 'Questions', proposed: 'Answers' },
      { path: 'faqs[1].q', live: 'B?', proposed: undefined },
      { path: 'faqs[1].a', live: 'No.', proposed: undefined },
    ]);
    expect(contentChanges({ faqs: [] }, { faqs: [{ q: 'New?' }] })).toEqual([
      { path: 'faqs', live: '(empty list)', proposed: undefined },
      { path: 'faqs[0].q', live: undefined, proposed: 'New?' },
    ]);
  });
});
```

`client/src/pages/superadmin/__tests__/StaticPageEditorContent.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import StaticPageEditorPage from '../StaticPageEditorPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../../../api/cms.js', () => ({ uploadImage: vi.fn() }));

const SEO = { metaTitle: 'FAQ', metaDescription: 'Answers', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
const SCHEMA = { key: 'faq', version: 1, tokens: [], fields: { hero: { type: 'group', fields: { title: { type: 'text', max: 60, optional: false } } } } };
const LIVE = { hero: { title: 'Questions' } };
const PREVIEW_URL = 'https://preview.restrobomb.com/faq';

function pageWith(over = {}) {
  return {
    _id: 'pg1', route: '/faq', label: 'FAQ', draftStatus: 'none', draftRevision: 3,
    live: { seo: SEO, content: LIVE, schemaVersion: 1 }, draft: null,
    seoDefaults: SEO, draftSavedAt: null, previewBuildId: null,
    ...over,
  };
}
const inReview = (over = {}) => pageWith({ draftStatus: 'in_review', draft: { seo: SEO, content: { hero: { title: 'Answers' } }, schemaVersion: 1 }, ...over });

function renderEditor({ page = pageWith(), contentSource = 'cms', schema = SCHEMA, canPublish = false, previewBuild = null } = {}) {
  pagesApi.getPage.mockResolvedValue({ page, entry: { route: page.route, wave: 1, contentSource }, schema, previewBuild, previewUrl: PREVIEW_URL, viewer: { canPublish } });
  return render(
    <MemoryRouter initialEntries={['/superadmin/pages/pg1']}>
      <Routes>
        <Route path="/superadmin/pages/:id" element={<StaticPageEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StaticPageEditorPage — content', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('a page on the CMS edits its content in the schema form and saves it with the SEO', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4 }), advice: { errors: [], warnings: [] } });
    renderEditor();
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    const title = screen.getByLabelText('Title');
    await userEvent.clear(title);
    await userEvent.type(title, 'Answers');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    const [id, body] = pagesApi.saveDraft.mock.calls[0];
    expect(id).toBe('pg1');
    expect(body.content).toEqual({ hero: { title: 'Answers' } });
    expect(body.seo.metaTitle).toBe('FAQ');
    expect(body.draftRevision).toBe(3);
  });

  test('a page still on code shows the wave note and never sends content', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4 }), advice: { errors: [], warnings: [] } });
    renderEditor({ contentSource: 'code' });
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    expect(screen.getByText(/becomes editable here in wave 1/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    expect('content' in pagesApi.saveDraft.mock.calls[0][1]).toBe(false);
  });

  test('a content problem shows under its field', async () => {
    pagesApi.saveDraft.mockRejectedValue({
      response: { data: { error: 'The content does not fit this page', violations: [{ rule: 'too_long', field: 'content.hero.title', message: 'hero.title is 70 characters; the limit is 60' }] } },
    });
    renderEditor();
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    const [, underField] = await screen.findAllByText('hero.title is 70 characters; the limit is 60');
    expect(within(screen.getByRole('group', { name: 'Hero' })).getByText(underField.textContent)).toBeInTheDocument();
  });

  test('the content form is read-only while the page is in review', async () => {
    renderEditor({ page: inReview() });
    await userEvent.click(await screen.findByRole('tab', { name: 'Content' }));
    expect(screen.getByLabelText('Title')).toBeDisabled();
  });

  test('an approver sees the content changes field by field', async () => {
    renderEditor({ page: inReview(), canPublish: true });
    const table = await screen.findByRole('table', { name: 'Content changes waiting for approval' });
    expect(within(table).getByText('hero.title')).toBeInTheDocument();
    expect(within(table).getByText('Questions')).toBeInTheDocument();
    expect(within(table).getByText('Answers')).toBeInTheDocument();
  });

  test('a writer never sees the content changes table', async () => {
    renderEditor({ page: inReview() });
    await screen.findByRole('tab', { name: 'Content' });
    expect(screen.queryByRole('table', { name: 'Content changes waiting for approval' })).toBeNull();
  });
});

describe('StaticPageEditorPage — preview', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('a draft with no preview offers to build one', async () => {
    pagesApi.requestPreview.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', previewBuildId: 'b1' }), build: { _id: 'b1', status: 'pending' } });
    renderEditor({ page: pageWith({ draftStatus: 'draft', draft: { seo: SEO, content: LIVE, schemaVersion: 1 } }) });
    await userEvent.click(await screen.findByRole('button', { name: 'Build preview' }));
    await waitFor(() => expect(pagesApi.requestPreview).toHaveBeenCalledWith('pg1'));
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });

  test('a preview that is building says so', async () => {
    renderEditor({ page: inReview(), previewBuild: { _id: 'b1', status: 'running', startedAt: '2026-09-11T10:01:00Z' } });
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });

  test('a ready preview is linked', async () => {
    renderEditor({
      page: inReview({ draftSavedAt: '2026-09-11T09:59:00Z' }),
      previewBuild: { _id: 'b1', status: 'succeeded', startedAt: '2026-09-11T10:00:00Z' },
    });
    expect(await screen.findByRole('link', { name: 'Open preview' })).toHaveAttribute('href', PREVIEW_URL);
  });

  test('a stale preview says so and can be rebuilt', async () => {
    pagesApi.requestPreview.mockResolvedValue({ page: inReview({ previewBuildId: 'b2' }), build: { _id: 'b2', status: 'pending' } });
    renderEditor({
      page: inReview({ draftSavedAt: '2026-09-11T10:05:00Z' }),
      previewBuild: { _id: 'b1', status: 'succeeded', startedAt: '2026-09-11T10:00:00Z' },
    });
    expect(await screen.findByText(/out of date/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Rebuild preview' }));
    await waitFor(() => expect(pagesApi.requestPreview).toHaveBeenCalledWith('pg1'));
  });

  test('a failed preview says the live site is unaffected', async () => {
    renderEditor({ page: inReview(), previewBuild: { _id: 'b1', status: 'failed' } });
    expect(await screen.findByText(/preview build failed.*live site is unaffected/i)).toBeInTheDocument();
  });

  test('submitting shows the preview building', async () => {
    const draft = pageWith({ draftStatus: 'draft', draftRevision: 4, draft: { seo: SEO, content: LIVE, schemaVersion: 1 } });
    pagesApi.saveDraft.mockResolvedValue({ page: draft, advice: { errors: [], warnings: [] } });
    pagesApi.transitionPage.mockResolvedValue({ page: inReview({ draftRevision: 5 }), build: { _id: 'b1', status: 'pending' } });
    renderEditor({ page: draft });
    await userEvent.click(await screen.findByRole('button', { name: /submit for review/i }));
    expect(await screen.findByText(/building the preview/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/pageEditorState.test.js src/pages/superadmin/__tests__/StaticPageEditorContent.test.jsx`
Expected: FAIL — `pageEditorState.js` not found; the editor has no schema form or preview line.

- [ ] **Step 3: Add the API call and the state helpers**

Append to `client/src/api/sitePages.js`:

```js
/** Queue a fresh preview build of this page's draft. */
export const requestPreview = (id) => api.post(`${base}/${id}/preview`).then((r) => r.data);
```

`client/src/pages/superadmin/pageEditorState.js`:

```js
/**
 * Pure helpers for StaticPageEditorPage, kept out of the component so they
 * can be tested on their own.
 */

const IN_FLIGHT = new Set(['pending', 'running']);

/**
 * Where a page's preview stands. A preview is stale when the draft was saved
 * after its build started: the build read the CMS before that save.
 */
export function previewState(page, build) {
  if (!page || page.draftStatus === 'none') return 'none';
  if (!build) return 'missing';
  if (IN_FLIGHT.has(build.status)) return 'building';
  if (build.status === 'failed') return 'failed';
  const savedAt = page.draftSavedAt ? new Date(page.draftSavedAt).getTime() : null;
  const startedAt = build.startedAt ? new Date(build.startedAt).getTime() : null;
  if (savedAt !== null && startedAt !== null && savedAt > startedAt) return 'stale';
  return 'ready';
}

/** Every leaf of a content object, keyed by its path. An emptied list is one entry. */
export function flattenContent(value, path = '', out = {}) {
  if (Array.isArray(value)) {
    if (value.length === 0) out[path] = '(empty list)';
    value.forEach((item, i) => flattenContent(item, `${path}[${i}]`, out));
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flattenContent(child, path ? `${path}.${key}` : key, out);
  } else {
    out[path] = value;
  }
  return out;
}

/** The fields whose value differs between live and the draft, in path order of appearance. */
export function contentChanges(live, draft) {
  const a = flattenContent(live ?? {});
  const b = flattenContent(draft ?? {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((path) => a[path] !== b[path])
    .map((path) => ({ path, live: a[path], proposed: b[path] }));
}
```

- [ ] **Step 4: Rewrite the editor**

Replace the whole of `client/src/pages/superadmin/StaticPageEditorPage.jsx` with:

```jsx
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as pagesApi from '../../api/sitePages.js';
import { uploadImage } from '../../api/cms.js';
import SeoForm, { EMPTY_SEO } from './SeoForm.jsx';
import SchemaForm from './SchemaForm.jsx';
import { previewState, contentChanges } from './pageEditorState.js';

const STATUS = { none: 'Live — no pending changes', draft: 'Draft', in_review: 'In review' };
const SEO_LABELS = {
  metaTitle: 'Meta title', metaDescription: 'Meta description', canonical: 'Canonical URL',
  ogTitle: 'Social title', ogDescription: 'Social description', ogImage: 'Social image', noindex: 'Hide from search engines',
};
const POLL_MS = 5000;

const seoOf = (page) => ({ ...EMPTY_SEO, ...(page.draft?.seo ?? page.live?.seo ?? {}) });
const contentOf = (page) => page.draft?.content ?? page.live?.content ?? null;
const shown = (value) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value || '(blank — uses the default)');
const shownContent = (value) => (value === undefined ? '—' : String(value));

export default function StaticPageEditorPage() {
  const { id } = useParams();
  const [page, setPage] = useState(null);
  const [entry, setEntry] = useState(null);
  const [schema, setSchema] = useState(null);
  const [viewer, setViewer] = useState({ canPublish: false });
  const [seo, setSeo] = useState(EMPTY_SEO);
  const [content, setContent] = useState(null);
  const [previewBuild, setPreviewBuild] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [tab, setTab] = useState('seo');
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revisions, setRevisions] = useState([]);

  const adopt = (p) => { setPage(p); setSeo(seoOf(p)); setContent(contentOf(p)); };
  const refreshRevisions = () =>
    pagesApi.listRevisions(id).then(({ revisions: r }) => setRevisions(r || [])).catch(() => {});

  useEffect(() => {
    pagesApi.getPage(id).then(({ page: p, entry: e, schema: s, previewBuild: b, previewUrl: u, viewer: v }) => {
      adopt(p);
      setEntry(e);
      setSchema(s || null);
      setPreviewBuild(b || null);
      setPreviewUrl(u || '');
      // Missing viewer means the restrictive default, as in BlogEditorPage.
      setViewer(v || { canPublish: false });
      if (p.route === '@shared') setTab('content');
    });
    refreshRevisions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const preview = previewState(page, previewBuild);

  // While a preview builds, watch only the build's status. Re-reading the
  // whole page here would replace the form and throw away edits on screen.
  useEffect(() => {
    if (preview !== 'building') return undefined;
    const timer = setInterval(() => {
      pagesApi.getPage(id).then(({ previewBuild: b }) => setPreviewBuild(b || null)).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [preview, id]);

  if (!page) return <div className="p-8 text-gray-500">Loading…</div>;

  const isShared = page.route === '@shared';
  const inReview = page.draftStatus === 'in_review';
  // Content is editable once the page has cut over to the CMS and its
  // schema exists; until then the tab explains when it will be.
  const contentEditable = entry?.contentSource === 'cms' && !!schema;
  const hasActions = !isShared || contentEditable;

  async function run(fn) {
    setBusy(true); setProblems([]); setError(''); setNotice('');
    try {
      return await fn();
    } catch (err) {
      const data = err?.response?.data;
      if (data?.violations) setProblems(data.violations);
      setError(data?.error || 'Something went wrong');
      return null;
    } finally {
      setBusy(false);
    }
  }

  const saveOnly = async () => {
    const body = { draftRevision: page.draftRevision };
    if (!isShared) body.seo = seo;
    if (contentEditable) body.content = content;
    const { page: p, advice } = await pagesApi.saveDraft(id, body);
    adopt(p);
    setProblems([...(advice?.errors || []), ...(advice?.warnings || [])]);
    return p;
  };

  const save = () => run(async () => {
    await saveOnly();
    setNotice('Draft saved. Nothing changes on the site until an editor approves it.');
    await refreshRevisions();
  });

  const submit = () => run(async () => {
    const saved = await saveOnly();
    const { page: p, build } = await pagesApi.transitionPage(id, 'submit', saved.draftRevision);
    adopt(p);
    if (build) setPreviewBuild(build);
    setNotice('Submitted for review.');
    await refreshRevisions();
  });

  // Every action carries the revision on screen, so Approve applies exactly
  // the diff the approver read — never a draft resubmitted since.
  const act = (action, message) => run(async () => {
    const { page: p } = await pagesApi.transitionPage(id, action, page.draftRevision);
    adopt(p);
    setNotice(message);
    await refreshRevisions();
  });

  const restore = (revisionId) => run(async () => {
    const { page: p } = await pagesApi.restoreRevision(id, revisionId);
    adopt(p);
    setNotice('That version is now the draft. Submit it to send it for review.');
    await refreshRevisions();
  });

  // Queuing a preview changes no draft, so the form keeps whatever is on it.
  const rebuild = () => run(async () => {
    const { page: p, build } = await pagesApi.requestPreview(id);
    setPage(p);
    setPreviewBuild(build);
  });

  const liveSeo = { ...EMPTY_SEO, ...(page.live?.seo || {}) };
  const draftSeo = { ...EMPTY_SEO, ...(page.draft?.seo || {}) };
  const changed = Object.keys(SEO_LABELS).filter((k) => liveSeo[k] !== draftSeo[k]);
  const changedContent = contentEditable ? contentChanges(page.live?.content, page.draft?.content) : [];

  return (
    <div className="space-y-4 p-6">
      <Link to="/superadmin/pages" className="text-sm text-gray-400 hover:text-gray-600">← Back to pages</Link>

      <div>
        <h1 className="text-xl font-semibold text-gray-900">{page.label}</h1>
        <p className="font-mono text-xs text-gray-400">{page.route}</p>
        <p className="mt-1 text-sm text-gray-600">Status: {STATUS[page.draftStatus]}</p>
      </div>

      {notice && <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 text-emerald-900">{notice}</div>}
      {error && (
        <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-red-800">
          <p>{error}</p>
          {problems.length > 0 && (
            <ul className="mt-1 list-disc pl-5 text-sm">
              {problems.map((p, i) => <li key={i}>{p.message}</li>)}
            </ul>
          )}
        </div>
      )}

      <div role="tablist" className="flex gap-2 border-b">
        <button type="button" role="tab" aria-selected={tab === 'content'} className={`px-3 py-2 ${tab === 'content' ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`} onClick={() => setTab('content')}>
          Content
        </button>
        {!isShared && (
          <button type="button" role="tab" aria-selected={tab === 'seo'} className={`px-3 py-2 ${tab === 'seo' ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`} onClick={() => setTab('seo')}>
            SEO Settings
          </button>
        )}
      </div>

      {tab === 'content' && (contentEditable ? (
        <SchemaForm
          schema={schema}
          value={content}
          onChange={setContent}
          // Read-only in review, for the same reason as the SEO form below.
          disabled={busy || inReview}
          problems={problems}
          uploadImage={uploadImage}
        />
      ) : (
        <div className="rounded-lg border bg-gray-50 p-4 text-gray-700">
          Content for this page is still served from code. It becomes editable here in wave {entry?.wave ?? '—'}.
        </div>
      ))}

      {tab === 'seo' && !isShared && (
        <SeoForm
          value={seo}
          onChange={setSeo}
          path={page.route}
          defaults={page.seoDefaults || {}}
          // Read-only in review: Approve applies the submitted draft, not the
          // form, so an edit made here would be silently dropped.
          disabled={busy || inReview}
          problems={problems}
          uploadImage={uploadImage}
        />
      )}

      {inReview && viewer.canPublish && !isShared && (
        <table aria-label="Changes waiting for approval" className="w-full rounded-lg border bg-white text-sm">
          <caption className="p-2 text-left font-semibold text-gray-900">Changes waiting for approval</caption>
          <thead>
            <tr className="text-left text-gray-500"><th className="p-2">Field</th><th className="p-2">Live</th><th className="p-2">Proposed</th></tr>
          </thead>
          <tbody>
            {changed.length === 0 && <tr><td className="p-2 text-gray-500" colSpan={3}>No SEO changes.</td></tr>}
            {changed.map((k) => (
              <tr key={k} className="border-t align-top">
                <td className="p-2 font-medium">{SEO_LABELS[k]}</td>
                <td className="p-2 text-gray-500">{shown(liveSeo[k])}</td>
                <td className="p-2 text-gray-900">{shown(draftSeo[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {inReview && viewer.canPublish && contentEditable && (
        <table aria-label="Content changes waiting for approval" className="w-full rounded-lg border bg-white text-sm">
          <caption className="p-2 text-left font-semibold text-gray-900">Content changes waiting for approval</caption>
          <thead>
            <tr className="text-left text-gray-500"><th className="p-2">Field</th><th className="p-2">Live</th><th className="p-2">Proposed</th></tr>
          </thead>
          <tbody>
            {changedContent.length === 0 && <tr><td className="p-2 text-gray-500" colSpan={3}>No content changes.</td></tr>}
            {changedContent.map((c) => (
              <tr key={c.path} className="border-t align-top">
                <td className="p-2 font-mono text-xs">{c.path}</td>
                <td className="p-2 text-gray-500">{shownContent(c.live)}</td>
                <td className="p-2 text-gray-900">{shownContent(c.proposed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {preview !== 'none' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-white p-3 text-sm">
          {preview === 'missing' && <span className="text-gray-600">No preview has been built for this draft yet.</span>}
          {preview === 'building' && <span className="text-blue-800">Building the preview — this takes a minute or two.</span>}
          {preview === 'failed' && <span className="text-red-700">The preview build failed. The live site is unaffected.</span>}
          {preview === 'ready' && (
            <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">Open preview</a>
          )}
          {preview === 'stale' && (
            <>
              <span className="text-amber-700">The preview is out of date — the draft changed after it was built.</span>
              <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">Open the older preview</a>
            </>
          )}
          {(preview === 'missing' || preview === 'failed') && (
            <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={rebuild}>Build preview</button>
          )}
          {preview === 'stale' && (
            <button type="button" disabled={busy} className="rounded border px-3 py-1" onClick={rebuild}>Rebuild preview</button>
          )}
        </div>
      )}

      {hasActions && (
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} className="rounded bg-gray-900 px-4 py-2 text-white" onClick={save}>Save draft</button>
          {!inReview && (
            <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={submit}>Submit for review</button>
          )}
          {inReview && viewer.canPublish && (
            <>
              <button type="button" disabled={busy} className="rounded bg-emerald-600 px-4 py-2 text-white" onClick={() => act('approve', 'Applied. The site rebuilds in a minute or two.')}>Approve</button>
              <button type="button" disabled={busy} className="rounded border px-4 py-2" onClick={() => act('reject', 'Sent back to draft.')}>Reject</button>
            </>
          )}
          {page.draftStatus !== 'none' && (
            <button type="button" disabled={busy} className="rounded border px-4 py-2 text-red-700" onClick={() => act('discard', 'Draft discarded.')}>Discard draft</button>
          )}
        </div>
      )}

      {revisions.length > 0 && (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold text-gray-700">History</h2>
          <ul className="divide-y rounded-lg border bg-white text-sm">
            {revisions.map((r) => (
              <li key={r._id} className="flex items-center gap-3 px-3 py-2">
                <span className="w-16 text-gray-500">{r.kind}</span>
                <span className="text-gray-700">{new Date(r.createdAt).toLocaleString('en-IN')}</span>
                <span className="truncate text-gray-400">{r.snapshot?.seo?.metaTitle || ''}</span>
                <button type="button" disabled={busy} className="ml-auto rounded border px-2 py-0.5" onClick={() => restore(r._id)}>Restore</button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
```

- [ ] **Step 5: Run the superadmin suites**

Run: `cd client && npx vitest run src/pages/superadmin src/api`
Expected: every test in the two new files and the existing `StaticPageEditorPage.test.jsx` passes. The only failure allowed is the base commit's `finderInsights/format.test.js`.

- [ ] **Step 6: Commit**

```bash
git add client/src/api/sitePages.js client/src/pages/superadmin/pageEditorState.js client/src/pages/superadmin/StaticPageEditorPage.jsx client/src/pages/superadmin/__tests__/pageEditorState.test.js client/src/pages/superadmin/__tests__/StaticPageEditorContent.test.jsx
git commit -m "feat(dashboard): the page editor edits content by schema and shows where its preview stands"
```

---

### Task 17: Preview status on the build card and in the blog editor

**Files:**
- Modify: `client/src/pages/superadmin/SiteBuildCard.jsx`, `client/src/pages/superadmin/BlogEditorPage.jsx`
- Test: `client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx` (append), `client/src/pages/superadmin/__tests__/BlogEditorPreview.test.jsx` (new)

**Interfaces:**
- Consumes: `GET /build/latest` → `{ build, preview }`, `GET /posts/:id` → `{ post, viewer, previewUrl }` (Task 10).
- Produces:
  - `SiteBuildCard` — everything it shows about `build` is unchanged and is about the live site; a separate line "Preview site: …" reports the latest preview build; it polls while either build is in flight.
  - `BlogEditorPage` — while a post is `in_review`, a link to it on the preview site.

- [ ] **Step 1: Write the failing tests**

Append inside `describe('SiteBuildCard', ...)` in `client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx`:

```jsx
  test('a failed preview is reported as the preview\'s, never as the live site\'s', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' }, preview: { _id: 'p1', status: 'failed' } });
    render(<SiteBuildCard canPublish={true} />);
    expect(await screen.findByText(/preview site: its last build failed/i)).toBeInTheDocument();
    expect(screen.getByText(/site is up to date/i)).toBeInTheDocument();
    expect(screen.queryByText(/still showing the previous version/i)).toBeNull();
  });

  test('no preview build yet means no preview line', async () => {
    cmsApi.getLatestBuild.mockResolvedValue({ build: { _id: 'b1', status: 'succeeded' }, preview: null });
    render(<SiteBuildCard canPublish={true} />);
    await screen.findByText(/site is up to date/i);
    expect(screen.queryByText(/preview site/i)).toBeNull();
  });
```

`client/src/pages/superadmin/__tests__/BlogEditorPreview.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import BlogEditorPage from '../BlogEditorPage.jsx';
import * as cmsApi from '../../../api/cms.js';

vi.mock('../../../api/cms.js');

const PREVIEW_URL = 'https://preview.restrobomb.com/blog/wrong-orders';
const post = (status) => ({
  _id: 'p1', slug: 'wrong-orders', title: 'How to Reduce Wrong Orders', metaTitle: 'Wrong orders', metaDescription: 'Fewer mistakes.',
  body: 'Words.', category: 'Operations', date: '2026-03-10', keywords: [], relatedSlugs: [], heroImage: '', status,
});

function renderEditor(status) {
  cmsApi.getPost.mockResolvedValue({ post: post(status), viewer: { canPublish: false }, previewUrl: PREVIEW_URL });
  return render(
    <MemoryRouter initialEntries={['/superadmin/blog/p1']}>
      <Routes>
        <Route path="/superadmin/blog/:id" element={<BlogEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('BlogEditorPage — preview link', () => {
  beforeEach(() => vi.resetAllMocks());

  test('a post in review links to itself on the preview site', async () => {
    renderEditor('in_review');
    expect(await screen.findByRole('link', { name: PREVIEW_URL })).toHaveAttribute('href', PREVIEW_URL);
  });

  test('a draft has no preview link — it is not on the preview site', async () => {
    renderEditor('draft');
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    expect(screen.queryByRole('link', { name: PREVIEW_URL })).toBeNull();
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SiteBuildCard.test.jsx src/pages/superadmin/__tests__/BlogEditorPreview.test.jsx`
Expected: FAIL — no preview line; no preview link.

- [ ] **Step 3: Add the preview line to the build card**

In `client/src/pages/superadmin/SiteBuildCard.jsx`:

1. Under `const IN_FLIGHT = new Set(['pending', 'running']);` add:

```js
const inFlight = (b) => !!b && IN_FLIGHT.has(b.status);
/** The preview site's build, in words that never suggest the live site changed. */
const PREVIEW_STATUS = {
  pending: 'queued',
  running: 'updating now',
  succeeded: 'up to date with every draft',
  failed: 'its last build failed — the live site is unaffected',
};
```

2. Under `const [build, setBuild] = useState(undefined);` add `const [preview, setPreview] = useState(null);`.

3. In `refresh`, replace

```js
      const [{ build: latest }, { releases: list }] = await Promise.all([
```

with

```js
      const [{ build: latest, preview: latestPreview }, { releases: list }] = await Promise.all([
```

and directly after `setBuild(latest);` add `setPreview(latestPreview ?? null);`.

4. Replace the polling effect with:

```js
  // Only poll while something is actually happening, on either site.
  useEffect(() => {
    if (!inFlight(build) && !inFlight(preview)) return undefined;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [build, preview, refresh]);
```

5. Directly after the line `{build?.status === 'succeeded' && <p className="text-green-800">Site is up to date.</p>}` add:

```jsx
      {/* Everything above is the live site. The preview site is reported on
          its own, so a failed preview never reads as a failed publish. */}
      {preview && (
        <p className="text-sm text-gray-600">Preview site: {PREVIEW_STATUS[preview.status] || preview.status}</p>
      )}
```

- [ ] **Step 4: Add the preview link to the blog editor**

In `client/src/pages/superadmin/BlogEditorPage.jsx`:

1. Under `const [tab, setTab] = useState('post');` add `const [previewUrl, setPreviewUrl] = useState('');`.

2. Replace `    cmsApi.getPost(id).then(({ post: p, viewer: v }) => {` with `    cmsApi.getPost(id).then(({ post: p, viewer: v, previewUrl: u }) => {`, and directly after `      setPost(p);` add `      setPreviewUrl(u || '');`.

3. Directly after the `{held && ( … )}` block, add:

```jsx
      {post.status === 'in_review' && previewUrl && (
        <div className="rounded-lg border bg-white p-3 text-sm text-gray-700">
          Waiting for review. See it on the preview site:{' '}
          <a href={previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 underline">{previewUrl}</a>
          <span className="text-gray-500"> — rebuilt each time a post is submitted, so allow a minute or two.</span>
        </div>
      )}
```

- [ ] **Step 5: Run the superadmin suites**

Run: `cd client && npx vitest run src/pages/superadmin src/layouts`
Expected: all pass except the 4 failures that exist on the base commit (`finderInsights/format.test.js`, `GroupLayout.test.jsx`, `OwnerLayout.notifications.test.jsx` ×3).

- [ ] **Step 6: Commit**

```bash
git add client/src/pages/superadmin/SiteBuildCard.jsx client/src/pages/superadmin/BlogEditorPage.jsx client/src/pages/superadmin/__tests__/SiteBuildCard.test.jsx client/src/pages/superadmin/__tests__/BlogEditorPreview.test.jsx
git commit -m "feat(dashboard): the build card and the blog editor show the preview site on its own"
```

---

### Task 18: Runbook, project notes, full verification

**Files:**
- Create: `docs/RUNBOOK-website-content-cms-deploy.md`
- Modify: `CLAUDE.md` (the worktree's, section "Website CMS — pages + SEO")

- [ ] **Step 1: Write the runbook**

`docs/RUNBOOK-website-content-cms-deploy.md`:

````markdown
# Runbook — Website content CMS (Plan 2) deploy

Prerequisites: the blog CMS (`RUNBOOK-blog-cms-deploy.md`) and page SEO
(`RUNBOOK-website-seo-cms-deploy.md`) are deployed. The runner
`restrobomb-site-builder` is running with `WEBSITE_DIR=/var/www/restrobomb/website`.

What this release adds: preview builds on a separate, password-protected site;
the machinery for editing page content (no page's content is editable yet — the
first wave does that); a schema migration script.

## 1. DNS

Add an A record `preview.restrobomb.com` → the VPS address (same as
`restrobomb.com`).

## 2. Basic auth for the preview site

```bash
sudo apt-get install -y apache2-utils   # provides htpasswd, if missing
sudo htpasswd -c /etc/nginx/htpasswd-preview restrobomb
```

Share the password with editors only.

## 3. Nginx vhost

`/etc/nginx/sites-available/preview.restrobomb.com`:

```nginx
server {
    listen 80;
    server_name preview.restrobomb.com;
    root /var/www/restrobomb/website/preview;

    auth_basic "RestroBomb preview";
    auth_basic_user_file /etc/nginx/htpasswd-preview;
    add_header X-Robots-Tag "noindex, nofollow" always;

    location / {
        try_files $uri $uri.html $uri/ =404;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/preview.restrobomb.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d preview.restrobomb.com
```

`website/preview` does not exist until the first preview build; until then the
vhost answers 404, which is expected.

## 4. Deploy and restart

Deploy the server and website code, then:

```bash
pm2 restart <api-process> restrobomb-site-builder
```

Optional runner env (defaults shown): `WEBSITE_PREVIEW_RELEASES_DIR=/var/www/restrobomb/website/preview-releases`,
`WEBSITE_PREVIEW_LINK=/var/www/restrobomb/website/preview`. Optional API env:
`WEBSITE_PREVIEW_URL=https://preview.restrobomb.com` (where editor links point).

## 5. Migrate content (every deploy that bumps a schema version)

```bash
cd /var/www/restrobomb/server && node src/scripts/migrate-site-content.js
```

This release has no schemas, so it prints `migrated 0 page(s)`. Run it anyway to
confirm it connects. From the first wave on, run it on **every** deploy, before
the next build: the build refuses content at the wrong schema version.

## 6. Verify

1. In the dashboard, open Static Pages → FAQ → SEO Settings, change the meta
   description, **Save**, **Submit for review**. The editor shows "Building the
   preview", then "Open preview".
2. Open the preview link (it asks for the basic-auth password). The page shows
   the amber "PREVIEW — not live" banner and the new description in its source.
3. `curl -s https://preview.restrobomb.com/robots.txt -u restrobomb:<password>`
   → `Disallow: /`.
4. `curl -sI https://preview.restrobomb.com/ -u restrobomb:<password> | grep -i x-robots-tag`
   → `noindex, nofollow`.
5. The live site is unchanged: `curl -s https://restrobomb.com/faq | grep -c 'PREVIEW'` → `0`.
6. Reject or approve the draft to finish.

## Rollback

The preview site is separate; removing its vhost removes it. A live rollback is
unchanged (dashboard → build card → Roll back). Builds queued before this
release have no `kind` and run as live builds.
````

- [ ] **Step 2: Update `CLAUDE.md`**

In the worktree's `CLAUDE.md`, in the section `### Website CMS — pages + SEO`, append these bullets at the end of its list:

```markdown
- **Page content (Plan 2):** schemas in `server/src/cms/pure/schemas/` (plain data from `pure/fields.js`; only `migrate` may be a function), checked by `pure/validate.js` (shape on save, complete on submit) and `pure/pageCheck.js` (+ SEO rules + `pure/policy/` on approve and every build). Editors change copy and safe lists: locked values must equal live, fixed lists keep length and order, and a free list whose items carry a locked field can be trimmed or reordered but never grown. `SCHEMAS`, `POLICIES`, `website/lib/codeContent.js` and `website/lib/integrity.js` are empty until each wave adds its pages.
- **Pages read copy through `getPage(route)`** (`website/lib/content.js`): the snapshot's content when the registry says `cms`, the `CODE_CONTENT` entry when `code`, tokens resolved either way.
- **Preview builds:** submit (pages and blog posts) queues a `SiteBuild` of kind `preview`; the runner claims live builds first and publishes previews to `website/preview` (never `current`) with `CMS_MODE=preview SITE_PREVIEW=1` — drafts in the feed, banner, no analytics, `noindex`, disallow-all `robots.txt`. Served at `preview.restrobomb.com` behind basic auth.
- **Schema version bump ⇒ run `node server/src/scripts/migrate-site-content.js` on deploy**, before the next build; the prebuild refuses content at the wrong version. Runbook: `docs/RUNBOOK-website-content-cms-deploy.md`.
```

- [ ] **Step 3: Run every affected suite**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/services/sitePage.service.test.js src/services/siteBuild.service.test.js src/services/siteBuildTarget.test.js src/services/siteRelease.test.js src/services/blogPolicy.test.js src/services/blogPost.service.test.js src/controllers/sitePages.controller.test.js src/controllers/cms.controller.test.js src/controllers/cms.rollback.test.js src/routes/cmsBuild.pages.test.js src/routes/cmsBuild.posts.test.js
cd ../website && npm test
cd ../client && npx vitest run src/pages/superadmin src/layouts src/api
```

Expected: server and website all PASS; client passes except the 4 base-commit failures listed in Global Constraints. Fix anything else before committing — do not commit a red suite.

- [ ] **Step 4: One last live and preview build**

Start the stub CMS in the background (`lsof -i :4545` empty first; stop it afterwards):

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website && node scripts/stub-cms.mjs
```

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub CMS_MODE=preview SITE_PREVIEW=1 npm run build && grep -c 'PREVIEW — not live' out/index.html
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && npm run check:prices && grep -c 'PREVIEW — not live' out/index.html
```

Expected: both builds succeed; the preview build's count is at least `1`; `check:prices` passes; the live build's count is `0` (`grep -c` exits 1 on a zero count — that is the expected result here).

- [ ] **Step 5: Commit**

```bash
git add docs/RUNBOOK-website-content-cms-deploy.md CLAUDE.md
git commit -m "docs(cms): runbook for preview builds and content migration; project notes for page content"
```

---

## Spec coverage (Plan 2 scope)

| Spec requirement | Task |
|---|---|
| Field types `text`, `textarea`, `url`, `image`, `group`, `list`, `locked`; descriptors are JSON | 2 |
| Edit rules: free lists, fixed lists, locked fields refused server-side | 2, 3, 9 |
| Tokens: schema lists the tokens it permits; unknown/disallowed is an error | 3 |
| Shape / complete / policy levels and where each runs | 3, 5, 9, 12 |
| Schema `version`, `migrate`, `migrate-site-content.js`, prebuild refuses a stale version | 4, 11, 12 |
| Content policy engine; site-wide price and "full pricing published" rules | 5 |
| `SitePage.previewBuildId`, `lastBuiltAt` | 7, 9 |
| `SiteBuild.kind`, `pageId`; per-kind coalescing; live claimed before preview | 6 |
| Runner: preview env, preview release target (`keep: 1`), never `current` | 7 |
| Build feed `?mode=live|preview` for pages and posts | 8 |
| Submit runs the complete check and queues a preview; approve runs policy | 9 |
| `POST /:id/preview`; `GET /:id` returns the serialized schema | 10 |
| Snapshot: `CMS_MODE`, schema-version check, validation per mode, integrity checks | 12 |
| `getPage(route)` with `contentSource` switch and token resolution | 13 |
| `SITE_PREVIEW=1`: noindex/nofollow, no analytics, banner, disallow-all robots | 7, 14 |
| `SchemaForm` (counters, free/fixed lists, locked chips, upload, token hint) | 15 |
| Editor: Content tab, content diff for approvers, preview link fresh/stale, Rebuild | 16 |
| `SiteBuildCard` shows the preview build; blog editor preview link while `in_review` | 10, 17 |
| Nginx `preview.restrobomb.com` + basic auth + `X-Robots-Tag`; DNS; runner env | 18 |
| Wave order: Home and Pricing in wave 1 | 1 |

**Deferred to the cutover plans (by design):** every concrete page schema and its `data/` reshaping, the page-specific policies (`pricing.test.js` tier-matrix, emoji and uptime rules; `competitors.test.js`; `platformPages.test.js`), the website integrity checks (frame ids, `ART` keys), `seed-site-pages.mjs --wave <n>`, the code-vs-cms HTML diff harness, flipping `contentSource`, and deleting `data/` exports (Plans 3–5; Plan 3 now covers `/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog`). The list page's separate "SEO state / content state" columns land with Plan 3, when a page first has content state to show.
