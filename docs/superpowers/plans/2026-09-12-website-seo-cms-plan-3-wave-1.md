# Website SEO CMS — Plan 3: Cutover Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The copy of eight pages — Home, Pricing, FAQ, Glossary, Privacy, Terms, Book a demo and the Blog index — becomes editable from the superadmin dashboard, with the live site rendering exactly what it renders today until someone edits it.

**Architecture:** For each page, a module in `website/data/pages/` gathers the page's copy — from the existing `data/` exports and from strings written inline in JSX today — into the shape of a new page schema in `server/src/cms/pure/schemas/`. The page reads that copy through `getPage(route)` (Plan 2), which serves the module while the route is on `code` and the CMS snapshot once it is on `cms`. Every refactor is checked by building the site before and after and comparing the page's markup; `seed-site-pages.mjs --wave 1` copies the modules into the CMS; the registry flip is proven byte-identical by building the wave both ways.

**Tech Stack:** Node 24 ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server` (server), Next.js 16 static export (website), React 19 + Vite + Vitest + Testing Library + happy-dom (client).

**Spec:** `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md` — sections "Page schemas", "Edit rules", "Tokens", "Content policy", "Cutover".

**This is Plan 3 of 5.** Plans 1 (SEO) and 2 (content infrastructure) are complete on this branch. Plans 4 and 5 are waves 2 and 3.

## Global Constraints

- All work happens in the worktree `/Users/swatitiwari/Desktop/restrobomb-crm` on branch `feature/website-cms-crm`. Never touch `/Users/swatitiwari/Desktop/restrobomb`.
- Leave the pre-existing uncommitted change to `website/scripts/migrate-blog-to-cms.test.mjs` alone; never stage it. Never run `git stash`, `git checkout -- <file>`, `git reset` or `git clean`.
- `server/src/cms/pure/` files import nothing from outside `server/src/cms/pure/` (enforced by `purity.test.js`). No `node:` imports there.
- Every module under `website/data/pages/` must load in plain Node: explicit `.js` extensions on relative imports, no JSON imports, no JSX imports. `data/site.js` imports JSON, so nothing in `data/pages/` may import it.
- Website tests live at `website/lib/*.test.js`. Non-test website source must not contain a `₹` figure other than `₹6,500`; new copy writes the price as `{priceFrom}`, `{pricePeriod}` or `{priceLine}`.
- **No refactor task may change what a page shows.** Each page task builds the site before and after and runs `node scripts/cutover-diff.mjs compare <before> <after> --routes <route> --markup`, which must report no differences. The flip (Task 13) must be byte-identical: `node scripts/cutover-diff.mjs wave 1` must report no differences.
- Page schemas are plain data (Plan 2). Every schema's `max` values sit above the longest value in today's copy; if `lib/schemaData.test.js` reports `too_long` for a value from today's data, raise that `max` to the next multiple of 10 above the value's length and say so in your report — never shorten copy.
- A locked value may not be absent: a data module writes an explicit `null` (or `false`, or `''` for optional text) where today's data leaves a key out, because the validator cannot match a missing locked value against live.
- Existing `data/` exports that pages outside wave 1 still read stay where they are (`SITE.finale`, `SITE.stats`, `SITE.pricingAnchor`, `SITE.trustLine`, `SITE.customers`, `SITE.claim`, `SITE.whatsapp`, `SITE.demoForm`, `TIERS`, `PRICE_*`, `ADVISOR_CARDS`, …).
- Violations use the API shape `{ rule, field, message }`; content paths are written `hero.title`, `segments[1].groups[0].rows[2].cells`.
- Commit after every task with a Conventional Commit message ending in:
  ```
  Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01TbRi2agHxTu6BRVj3qQ4fe
  ```

**Test commands** (this environment):
- server, from `server/`: `node --test <files/globs>` — never a bare directory.
- website, from `website/`: `npm test`.
- client, from `client/`: `npx vitest run <files or dirs>`. Never the full client `npm test` (it hangs here). `npx vitest run src/pages/superadmin src/layouts` has 4 base failures this plan does not touch (`finderInsights/format.test.js`, `GroupLayout.test.jsx`, `OwnerLayout.notifications.test.jsx` ×3).
- **Local builds** use the stub CMS. Start it with the Bash tool's `run_in_background` after checking `lsof -i :4545` is empty, and kill it when the task is done: `cd website && node scripts/stub-cms.mjs`. Build: `cd website && CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build`. Capture a build: `node scripts/cutover-diff.mjs capture <dir>` (Task 2). Keep captures under `/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad/`. Never stage `website/out`, `.next` or `.cms`.

## Decisions this plan makes beyond the spec

1. **Code content is an adapter over today's data.** Each `data/pages/<key>.js` builds its page's content from the existing `data/` exports plus the strings that were inline in JSX, so the copy keeps one home. Copy that moves wholesale — the homepage-only keys of `SITE`, `PAGE_FAQS`, the inline JSX strings — moves (it is deleted from its old place). Exports other pages still read stay. Deleting what the CMS now serves is the spec's cutover step 5, after production verification, and is not in this plan. *(Tasks 3–10)*
2. **Out of wave 1, by ownership:** the advisor cards (shared with `/features/ai-engine`, wave 2), the homepage stat labels and customer list (generated or shared with the segment pages), `CompetitorPeek`, and the Nav, Footer and demo form (`@shared`, wave 3). Table and accessibility chrome — `PlanMatrix`'s tier headings and screen-reader captions, the glossary letter navigation, the blog's "All" filter — stays in code. *(Tasks 8, 10)*
3. **FAQ categories can be reordered and removed, not added.** The spec lists them as a free list but keys them on `id: locked()`; under Plan 2's Decision 2 that means no additions. Adding a category is a code change (it needs a new anchor). *(Task 5)*
4. **A `cell` field type** for comparison tables: `true` (included), `false` (not included) or a short amount such as "Up to 10". *(Task 1)*
5. **A pricing row's cells are a free list,** held to one cell per tier by Pricing policy rather than by structure: Plan 2 forbids a fixed list inside a free list, and rows are a free list. *(Task 8)*
6. **`CMS_ROUTE_SOURCE`** lets the prebuild override a route's `contentSource` for one build — only against a CMS on this machine — so the cutover harness can build the same wave both ways without editing the registry. *(Task 2)*
7. **Each legal page carries its own `updated` date**, checked by Legal policy to be a real `YYYY-MM-DD` date. Today both pages share `LEGAL_UPDATED`. *(Task 3)*
8. **The homepage's brain skills keep `name` and `line` only.** `size` and `examples` on `SITE.brain.skills` are read by nothing. *(Task 10)*
9. **The stub CMS serves every page's code content by default,** as if every wave's seed had run, so local builds keep working once wave 1 is on the CMS. *(Task 2)*

## File Structure

**Server — `server/src/cms/pure/`**
- `fields.js` (modify) — `cell()`.
- `validate.js` (modify) — `cell` values.
- `policy/strings.js` (modify) — cell strings are scanned too.
- `schemas/legal.js`, `glossary.js`, `faq.js`, `blogIndex.js`, `bookDemo.js`, `pricing.js`, `home.js` (new); `schemas/index.js` (modify — registers each).
- `policy/legal.js`, `policy/pricing.js` (new); `policy/index.js` (modify — registers them).

**Website**
- `scripts/cutover-diff.mjs` (new) — capture a build; compare two captures; run a wave both ways.
- `scripts/fetch-cms-snapshot.mjs` (modify) — `CMS_ROUTE_SOURCE`, `routes` option.
- `scripts/stub-cms.mjs` (modify) — default pages from code content; importable.
- `scripts/seed-site-pages.mjs` (modify) — `--wave <n>`.
- `data/pages/legal.js`, `glossary.js`, `faq.js`, `blogIndex.js`, `bookDemo.js`, `pricing.js`, `home.js` (new).
- `lib/codeContent.js` (modify — registers each), `lib/integrity.js` (modify — homepage checks).
- `data/journeys.js` (modify — string character keys), `data/site.js` (modify — homepage-only keys move out), `data/page-faqs.js` (delete — moves into `data/pages/home.js`), `data/pricing.js` (modify — `{priceLine}` token).
- Pages: `app/page.js`, `app/pricing/page.js`, `app/faq/page.js`, `app/glossary/page.js`, `app/privacy/page.js`, `app/terms/page.js`, `app/book-demo/page.js`, `app/blog/page.js`, `app/blog/BlogIndex.jsx`.
- Components: `SectionIntro.jsx`, `LegalPage.jsx`, `PlanMatrix.jsx`, `Hero.jsx`, `Marquee.jsx`, `SegmentCard.jsx`, `FrameSequence.jsx` (and whichever component renders a journey step's character).
- Tests: `lib/wave1.test.js` (new, grown by every page task), `lib/cutoverDiff.test.js`, `lib/cmsRouteSource.test.js` (new), `lib/journeys.test.js`, `lib/homepage.test.js`, `lib/seedSitePages.test.js`, `lib/cmsSnapshot.test.js` (modify).

**Server — flip and list states**
- `server/src/cms/pure/siteRoutes.js` (modify — wave 1 on `cms`), `server/src/controllers/sitePages.controller.js` (modify — SEO and content states).

**Client**
- `pages/superadmin/SchemaForm.jsx` (modify — cell editor), `pages/superadmin/StaticPagesPage.jsx` (modify — two state columns).

**Docs** — `docs/RUNBOOK-website-content-cms-deploy.md` (modify), `CLAUDE.md` (modify).

---

### Task 1: A `cell` field for comparison tables

**Files:**
- Modify: `server/src/cms/pure/fields.js`, `server/src/cms/pure/validate.js`, `server/src/cms/pure/policy/strings.js`, `client/src/pages/superadmin/SchemaForm.jsx`
- Test: `server/src/cms/pure/fields.test.js`, `server/src/cms/pure/validate.test.js`, `server/src/cms/pure/pageCheck.test.js`, `client/src/pages/superadmin/__tests__/SchemaForm.test.jsx` (append to each)

**Interfaces:**
- Produces:
  - `cell({ max = 30 }) → { type: 'cell', max }`; `FIELD_TYPES` gains `'cell'`.
  - Validator: `true` and `false` pass as they are; a string is trimmed, must be one line, at most `max`, and may not hold a token; a blank string passes shape and fails complete (`required`); anything else is `bad_type`.
  - `contentStrings` yields a cell's value when it is a string, so the site-wide price rule sees "₹999" in a table cell.
  - `SchemaForm`: a cell renders as a select labelled with the field's label — options "Included" (`yes`), "Not included" (`no`), "Amount…" (`text`) — plus, for an amount, an input labelled `<label> amount`. A new cell starts as `false`.

- [ ] **Step 1: Write the failing tests**

In `server/src/cms/pure/fields.test.js`, change the import to include `cell`:

```js
import { text, textarea, url, image, group, list, locked, cell, FIELD_TYPES } from './fields.js';
```

replace the test `'FIELD_TYPES names all seven'` with:

```js
  test('FIELD_TYPES names all eight', () => {
    assert.deepEqual([...FIELD_TYPES].sort(), ['cell', 'group', 'image', 'list', 'locked', 'text', 'textarea', 'url']);
  });

  test('cell defaults to a 30-character amount and refuses a bad max', () => {
    assert.deepEqual(cell(), { type: 'cell', max: 30 });
    assert.deepEqual(cell({ max: 12 }), { type: 'cell', max: 12 });
    assert.throws(() => cell({ max: 0 }), /max/);
  });
```

Append inside `describe('validateContent', ...)` in `server/src/cms/pure/validate.test.js` (add `cell` to its `./fields.js` import):

```js
  describe('cell fields', () => {
    const S = { key: 'm', version: 1, tokens: [], fields: { cells: list({ item: cell({ max: 12 }) }) } };
    const v = (cells, level = 'shape') => validateContent({ schema: S, content: { cells }, live: { cells: [] }, route: '/pricing', level });

    test('included, not included and a short amount are all valid', () => {
      const r = v([true, false, ' Up to 10 ']);
      assert.deepEqual(r.errors, []);
      assert.deepEqual(r.content.cells, [true, false, 'Up to 10']);
    });

    test('anything else is refused', () => {
      assert.deepEqual(
        v([1, {}, 'x'.repeat(13), 'a\nb', '{priceFrom}']).errors.map((e) => `${e.rule}@${e.path}`),
        ['bad_type@cells[0]', 'bad_type@cells[1]', 'too_long@cells[2]', 'multiline@cells[3]', 'bad_token@cells[4]'],
      );
    });

    test('a blank amount can be saved but not submitted', () => {
      assert.deepEqual(v(['']).errors, []);
      assert.deepEqual(v([''], 'complete').errors.map((e) => `${e.rule}@${e.path}`), ['required@cells[0]']);
    });
  });
```

Append inside `describe('site-wide content policy', ...)` in `server/src/cms/pure/pageCheck.test.js` (add `cell` to its `./fields.js` import):

```js
  test('a rupee figure in a comparison cell is caught too', () => {
    const S = { key: 'm', version: 1, tokens: [], fields: { cells: list({ item: cell() }) } };
    const r = checkPage({ route: '/pricing', schema: S, content: { cells: ['₹999', true] }, level: 'policy' });
    assert.deepEqual(r.errors.map((e) => `${e.rule}@${e.field}`), ['price_figure@content.cells[0]']);
  });
```

Append at the end of `client/src/pages/superadmin/__tests__/SchemaForm.test.jsx`:

```jsx
describe('SchemaForm — comparison cells', () => {
  const CELLS = { key: 'm', version: 1, tokens: [], fields: { cells: { type: 'list', min: 0, max: null, fixed: false, item: { type: 'cell', max: 30 } } } };

  function CellHarness({ onChange = () => {} }) {
    const [value, setValue] = useState({ cells: [true, false, 'Up to 10'] });
    return <SchemaForm schema={CELLS} value={value} onChange={(v) => { setValue(v); onChange(v); }} />;
  }

  test('each cell shows included, not included, or its amount', () => {
    render(<CellHarness />);
    expect(screen.getByLabelText('Cells 1')).toHaveValue('yes');
    expect(screen.getByLabelText('Cells 2')).toHaveValue('no');
    expect(screen.getByLabelText('Cells 3')).toHaveValue('text');
    expect(screen.getByLabelText('Cells 3 amount')).toHaveValue('Up to 10');
    expect(screen.queryByLabelText('Cells 1 amount')).toBeNull();
  });

  test('switching a cell hands back true, false or its text', async () => {
    const onChange = vi.fn();
    render(<CellHarness onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Cells 1'), 'no');
    expect(last(onChange).cells[0]).toBe(false);
    await userEvent.selectOptions(screen.getByLabelText('Cells 2'), 'text');
    expect(last(onChange).cells[1]).toBe('');
    await userEvent.type(screen.getByLabelText('Cells 2 amount'), 'Unlimited');
    expect(last(onChange).cells[1]).toBe('Unlimited');
  });

  test('a new cell starts as not included', async () => {
    const onChange = vi.fn();
    render(<CellHarness onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add to Cells' }));
    expect(last(onChange).cells).toEqual([true, false, 'Up to 10', false]);
    expect(emptyValue({ type: 'cell', max: 30 })).toBe(false);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/cms/pure/fields.test.js src/cms/pure/validate.test.js src/cms/pure/pageCheck.test.js`
Expected: FAIL — `cell` is not exported.
Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SchemaForm.test.jsx`
Expected: the three new tests FAIL (no cell editor).

- [ ] **Step 3: Add the descriptor**

In `server/src/cms/pure/fields.js`, change the `FIELD_TYPES` line to:

```js
export const FIELD_TYPES = ['text', 'textarea', 'url', 'image', 'group', 'list', 'locked', 'cell'];
```

and add after `locked()`:

```js
/**
 * One cell of a comparison table: true (included), false (not included) or a
 * short amount such as "Up to 10" or "Unlimited".
 */
export function cell({ max = 30 } = {}) {
  return { type: 'cell', max: positive(max, 'cell max') };
}
```

- [ ] **Step 4: Validate cells**

In `server/src/cms/pure/validate.js`, add this function inside `validateContent`, directly before `function walk(`:

```js
  function cellValue(field, value, path) {
    if (value === true || value === false) return value;
    if (value === undefined || value === null) value = '';
    if (typeof value !== 'string') {
      add('bad_type', path, 'must be included, not included, or a short amount');
      return '';
    }
    const v = value.trim();
    if (/[\r\n]/.test(v)) add('multiline', path, 'must be a single line');
    if (v.length > field.max) add('too_long', path, `is ${v.length} characters; the limit is ${field.max}`);
    if (v && findTokens(v).length) add('bad_token', path, 'cannot hold a token');
    if (complete && !v) add('required', path, 'needs included, not included, or a short amount');
    return v;
  }
```

and add a case to the `switch` in `walk`, directly after the `'list'` case:

```js
      case 'cell': return cellValue(field, value, path);
```

In `server/src/cms/pure/policy/strings.js`, replace

```js
    if (field.type === 'text' || field.type === 'textarea') {
```

with

```js
    if (field.type === 'text' || field.type === 'textarea' || field.type === 'cell') {
```

and change the doc comment's first line to `/** Every text, textarea and cell string in a page's content, with its path. */`.

- [ ] **Step 5: Edit cells in the dashboard**

In `client/src/pages/superadmin/SchemaForm.jsx`:

1. In `emptyValue`, add before the final `return '';`:

```js
  if (field.type === 'cell') return false;
```

2. Add this component directly before `function LockedField(`:

```jsx
/** A comparison-table cell: included, not included, or a short amount. */
function CellField({ field, label, value, parts, ctx }) {
  const kind = value === true ? 'yes' : value === false ? 'no' : 'text';
  const id = fieldId(parts);
  const amount = typeof value === 'string' ? value : '';
  const choose = (e) => {
    const next = e.target.value;
    ctx.update(parts, next === 'yes' ? true : next === 'no' ? false : '');
  };
  return (
    <div>
      <label htmlFor={id} className="block text-sm text-gray-600">{label}</label>
      <div className="mt-1 flex gap-2">
        <select id={id} className="rounded border px-2 py-2 disabled:bg-gray-100 disabled:text-gray-500" value={kind} onChange={choose} disabled={ctx.disabled}>
          <option value="yes">Included</option>
          <option value="no">Not included</option>
          <option value="text">Amount…</option>
        </select>
        {kind === 'text' && (
          <input
            aria-label={`${label} amount`}
            className={INPUT}
            value={amount}
            maxLength={field.max}
            placeholder="Up to 10"
            onChange={(e) => ctx.update(parts, e.target.value)}
            disabled={ctx.disabled}
          />
        )}
      </div>
      <Problems problems={ctx.problems} path={pathString(parts)} />
    </div>
  );
}
```

3. In `Field`'s `switch`, add directly after the `'image'` case:

```jsx
    case 'cell':
      return <CellField {...props} />;
```

- [ ] **Step 6: Run the suites**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js`
Expected: PASS.
Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SchemaForm.test.jsx src/pages/superadmin/__tests__/noDarkClasses.test.jsx`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/src/cms/pure/fields.js server/src/cms/pure/fields.test.js server/src/cms/pure/validate.js server/src/cms/pure/validate.test.js server/src/cms/pure/policy/strings.js server/src/cms/pure/pageCheck.test.js client/src/pages/superadmin/SchemaForm.jsx client/src/pages/superadmin/__tests__/SchemaForm.test.jsx
git commit -m "feat(cms): a comparison-table cell field — included, not included, or an amount"
```

---

### Task 2: The cutover harness

**Files:**
- Create: `website/scripts/cutover-diff.mjs`
- Modify: `website/scripts/fetch-cms-snapshot.mjs`, `website/scripts/stub-cms.mjs`
- Test: `website/lib/cutoverDiff.test.js`, `website/lib/cmsRouteSource.test.js` (new)

**Interfaces:**
- Consumes: `CODE_CONTENT` (Plan 2, grown by Tasks 3–10), `SCHEMAS`, `SITE_ROUTES`.
- Produces:
  - `routesWithOverride(routes, override, url) → routes` in `fetch-cms-snapshot.mjs` — `override` is `CMS_ROUTE_SOURCE` (a JSON string or an object) mapping a route to `'code'` or `'cms'`; honoured only when `url`'s host is `127.0.0.1`, `localhost` or `[::1]`, else it throws; an unknown route or source throws. `fetchSnapshot` gains `routes = SITE_ROUTES` and `routeSource = process.env.CMS_ROUTE_SOURCE`, and writes the overridden routes into the snapshot; `validatePages` gains `routes = SITE_ROUTES` for its "cms routes need content" check.
  - `defaultPages(routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS)` in `stub-cms.mjs` — one feed page per route that has code content and a schema: `{ route, schemaKey, schemaVersion: schema.version, seo: null, content, lastAppliedAt: null }` (Decision 9). The stub serves it when `STUB_CMS_PAGES` is unset, and only starts a server when run directly.
  - `cutover-diff.mjs`: `routeFiles(route) → string[]` (`'/'` → `['index.html', 'index.txt']`, `'/faq'` → `['faq.html', 'faq.txt']`); `normalizeMarkup(html)` (drops `<script>`s other than JSON-LD, `<link … as="script">`, and React's `<!-- -->` text separators); `compareDirs({ a, b, routes, markup = false }) → [{ file, reason }]` (each capture holds a `BUILD_ID` file; each side's build id is replaced before comparing; markup mode compares `.html` only); CLI `capture <dir>`, `compare <dirA> <dirB> --routes /a,/b [--markup]`, `wave <n> [--port 4546]`.

- [ ] **Step 1: Write the failing tests**

`website/lib/cutoverDiff.test.js`:

```js
// The harness is what proves a refactor or a cutover changed nothing a
// visitor sees, so its own comparisons are tested here.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { routeFiles, normalizeMarkup, compareDirs } from '../scripts/cutover-diff.mjs';

function capture(files, buildId) {
  const dir = mkdtempSync(join(tmpdir(), 'capture-'));
  writeFileSync(join(dir, 'BUILD_ID'), buildId);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(dir, name, '..'), { recursive: true });
    writeFileSync(join(dir, name), body);
  }
  return dir;
}

describe('routeFiles', () => {
  test('maps a route to its exported HTML and RSC payload', () => {
    assert.deepEqual(routeFiles('/'), ['index.html', 'index.txt']);
    assert.deepEqual(routeFiles('/faq'), ['faq.html', 'faq.txt']);
    assert.deepEqual(routeFiles('/features/inventory'), ['features/inventory.html', 'features/inventory.txt']);
  });
});

describe('normalizeMarkup', () => {
  test('drops scripts, script preloads and text separators, and keeps JSON-LD', () => {
    const html = '<p>A<!-- --> B</p><script src="/_next/static/chunks/a1.js"></script>'
      + '<script>self.__next_f.push([1,"x"])</script><link rel="preload" as="script" href="/c.js"/>'
      + '<script type="application/ld+json">{"@type":"FAQPage"}</script>';
    assert.equal(normalizeMarkup(html), '<p>A B</p><script type="application/ld+json">{"@type":"FAQPage"}</script>');
  });
});

describe('compareDirs', () => {
  test('two builds of the same page differ only by build id — no differences', () => {
    const a = capture({ 'faq.html': '<a href="/_next/static/aaa/x">Q</a>', 'faq.txt': 'b:aaa' }, 'aaa');
    const b = capture({ 'faq.html': '<a href="/_next/static/bbb/x">Q</a>', 'faq.txt': 'b:bbb' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'] }), []);
  });

  test('a changed word is reported with the file', () => {
    const a = capture({ 'faq.html': '<p>Questions</p>', 'faq.txt': '' }, 'aaa');
    const b = capture({ 'faq.html': '<p>Answers</p>', 'faq.txt': '' }, 'bbb');
    const diffs = compareDirs({ a, b, routes: ['/faq'] });
    assert.equal(diffs.length, 1);
    assert.equal(diffs[0].file, 'faq.html');
    assert.match(diffs[0].reason, /Questions|Answers/);
  });

  test('a file on one side only is a difference', () => {
    const a = capture({ 'faq.html': '<p>Q</p>' }, 'aaa');
    const b = capture({ 'faq.html': '<p>Q</p>', 'faq.txt': 'x' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'] }).map((d) => d.file), ['faq.txt']);
  });

  test('markup mode ignores script churn but not visible text, and skips the RSC payload', () => {
    const a = capture({ 'faq.html': '<p>A<!-- --> B</p><script src="/1.js"></script>', 'faq.txt': 'one' }, 'aaa');
    const b = capture({ 'faq.html': '<p>A B</p><script src="/2.js"></script>', 'faq.txt': 'two' }, 'bbb');
    assert.deepEqual(compareDirs({ a, b, routes: ['/faq'], markup: true }), []);
    const c = capture({ 'faq.html': '<p>A C</p>' }, 'ccc');
    assert.equal(compareDirs({ a, b: c, routes: ['/faq'], markup: true }).length, 1);
  });
});
```

`website/lib/cmsRouteSource.test.js`:

```js
// CMS_ROUTE_SOURCE lets the cutover harness build a wave both ways. It must
// never be usable against the real CMS, or a live build could be pointed at
// the wrong source.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { routesWithOverride } from '../scripts/fetch-cms-snapshot.mjs';
import { defaultPages } from '../scripts/stub-cms.mjs';
import { text, group } from '../../server/src/cms/pure/fields.js';

const ROUTES = [
  { route: '/faq', schemaKey: 'faq', contentSource: 'code', wave: 1 },
  { route: '/terms', schemaKey: 'legal', contentSource: 'code', wave: 1 },
];

describe('routesWithOverride', () => {
  test('no override leaves the registry as it is', () => {
    assert.equal(routesWithOverride(ROUTES, undefined, 'https://api.restrobomb.com/api/v1/cms/build'), ROUTES);
  });

  test('against the local stub, a route can be switched either way', () => {
    const out = routesWithOverride(ROUTES, '{"/faq":"cms"}', 'http://127.0.0.1:4546');
    assert.equal(out.find((r) => r.route === '/faq').contentSource, 'cms');
    assert.equal(out.find((r) => r.route === '/terms').contentSource, 'code');
    assert.equal(routesWithOverride(ROUTES, { '/faq': 'cms' }, 'http://localhost:4546')[0].contentSource, 'cms');
  });

  test('against any other CMS it is refused', () => {
    assert.throws(() => routesWithOverride(ROUTES, '{"/faq":"cms"}', 'https://api.restrobomb.com/api/v1/cms/build'), /only for local builds/);
  });

  test('an unknown route or source is refused', () => {
    assert.throws(() => routesWithOverride(ROUTES, '{"/nope":"cms"}', 'http://127.0.0.1:4546'), /"\/nope"/);
    assert.throws(() => routesWithOverride(ROUTES, '{"/faq":"draft"}', 'http://127.0.0.1:4546'), /"code" or "cms"/);
  });
});

describe('defaultPages', () => {
  test('serves every route that has code content and a schema, as a seed would store it', () => {
    const schemas = { faq: { key: 'faq', version: 2, tokens: [], fields: { hero: group({ title: text() }) } } };
    const codeContent = { '/faq': { hero: { title: 'Questions' } } };
    assert.deepEqual(defaultPages(ROUTES, codeContent, schemas), [
      { route: '/faq', schemaKey: 'faq', schemaVersion: 2, seo: null, content: { hero: { title: 'Questions' } }, lastAppliedAt: null },
    ]);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd website && node --test lib/cutoverDiff.test.js lib/cmsRouteSource.test.js`
Expected: FAIL — `cutover-diff.mjs` not found; `routesWithOverride` and `defaultPages` not exported.

- [ ] **Step 3: The route-source override in the snapshot**

In `website/scripts/fetch-cms-snapshot.mjs`:

1. Add after `const TIMEOUT_MS = 30_000;`:

```js
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * CMS_ROUTE_SOURCE={"/faq":"cms"} overrides a route's contentSource for one
 * build. It exists for scripts/cutover-diff.mjs, which builds a wave's pages
 * both ways to prove the move changed nothing, and it is only honoured against
 * a CMS on this machine (the stub): a real build can never be pointed at the
 * other source by an environment variable.
 */
export function routesWithOverride(routes, override, url) {
  if (!override) return routes;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    host = '';
  }
  if (!LOCAL_HOSTS.has(host)) throw new Error('CMS_ROUTE_SOURCE is only for local builds against the stub CMS');
  const map = typeof override === 'string' ? JSON.parse(override) : override;
  for (const [route, source] of Object.entries(map)) {
    if (!routes.some((r) => r.route === route)) throw new Error(`CMS_ROUTE_SOURCE names "${route}", which is not in the registry`);
    if (source !== 'code' && source !== 'cms') throw new Error(`CMS_ROUTE_SOURCE: "${route}" must be "code" or "cms"`);
  }
  return routes.map((r) => (Object.hasOwn(map, r.route) ? { ...r, contentSource: map[r.route] } : r));
}
```

2. In `validatePages`, add `routes = SITE_ROUTES` to its options object, and in its final loop replace `for (const r of SITE_ROUTES) {` with `for (const r of routes) {`.

3. In `fetchSnapshot`, add `routes = SITE_ROUTES,` and `routeSource = process.env.CMS_ROUTE_SOURCE,` to its options, and directly after the `if (!url || !token) throw …` line add:

```js
  const registry = routesWithOverride(routes, routeSource, url);
```

then pass `routes: registry` in the options of the `validatePages(...)` call, and write `routes: registry` (instead of `routes: SITE_ROUTES`) into the snapshot object.

- [ ] **Step 4: Default pages in the stub CMS**

Replace the whole of `website/scripts/stub-cms.mjs` with the following, carrying the existing `POSTS` array over **exactly as it is in the current file** where marked:

```js
#!/usr/bin/env node
/**
 * A stand-in for the CMS build feed, for building the site locally without
 * MongoDB or the API. Never used in production.
 *
 *   node scripts/stub-cms.mjs            # serves on 127.0.0.1:4545, token "stub"
 *   STUB_CMS_PAGES=pages.json node scripts/stub-cms.mjs
 *
 * then: CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
 *
 * Without STUB_CMS_PAGES it serves every page's code content, as if every
 * wave's seed had run — so pages already cut over to the CMS still build.
 */

import http from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { CODE_CONTENT } from '../lib/codeContent.js';

const PORT = Number(process.env.STUB_CMS_PORT || 4545);
const TOKEN = 'stub';

const POSTS = [{
  slug: 'stub-post',
  title: 'Stub Post',
  metaTitle: 'Stub Post',
  metaDescription: 'A post that exists so the blog builds.',
  body: '## Stub\n\nA paragraph.',
  category: 'Operations',
  date: '2026-01-01',
  readTime: '1 min read',
  keywords: [],
  relatedSlugs: [],
  heroImage: '',
}];

export function defaultPages(routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS) {
  return routes
    .filter((r) => Object.hasOwn(codeContent, r.route) && Object.hasOwn(schemas, r.schemaKey))
    .map((r) => ({
      route: r.route,
      schemaKey: r.schemaKey,
      schemaVersion: schemas[r.schemaKey].version,
      seo: null,
      content: JSON.parse(JSON.stringify(codeContent[r.route])),
      lastAppliedAt: null,
    }));
}

const pages = () => (process.env.STUB_CMS_PAGES ? JSON.parse(readFileSync(process.env.STUB_CMS_PAGES, 'utf8')) : defaultPages());

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  http.createServer((req, res) => {
    if (req.headers['x-cms-build-token'] !== TOKEN) {
      res.writeHead(401).end();
      return;
    }
    const path = new URL(req.url, 'http://x').pathname;
    const body = path === '/posts' ? { posts: POSTS } : path === '/pages' ? { pages: pages() } : null;
    if (!body) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }).listen(PORT, '127.0.0.1', () => console.log(`[stub-cms] http://127.0.0.1:${PORT} (token "${TOKEN}")`));
}
```

`POSTS` above is the array the current file already serves. Before replacing the file, diff it against this version: if the current file's `POSTS` differs, or the file does anything this version drops (for example it already reads a query string), stop and report it rather than dropping the difference.

- [ ] **Step 5: The harness**

`website/scripts/cutover-diff.mjs`:

```js
#!/usr/bin/env node
/**
 * Proves a refactor or a cutover changed nothing a visitor sees.
 *
 *   node scripts/cutover-diff.mjs capture <dir>
 *       copy the last build's out/ to <dir>, with its build id
 *   node scripts/cutover-diff.mjs compare <dirA> <dirB> --routes /faq,/terms [--markup]
 *       compare two captures, page by page
 *   node scripts/cutover-diff.mjs wave <n> [--port 4546]
 *       build wave <n>'s pages from code, then from the CMS, and compare
 *       byte for byte (spec, "Cutover", step 4)
 *
 * Byte mode compares each route's HTML and its RSC payload after replacing
 * each side's build id. Markup mode is for refactors, where component code
 * changes on purpose: it compares HTML only, without Next's scripts, script
 * preloads and React's text separators — so it still catches any change to
 * text, attributes, links or JSON-LD.
 */

import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { defaultPages } from './stub-cms.mjs';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUILD_ID_TOKEN = '__BUILD_ID__';

export function routeFiles(route) {
  const base = route === '/' ? 'index' : route.slice(1);
  return [`${base}.html`, `${base}.txt`];
}

export function normalizeMarkup(html) {
  return html
    .replace(/<script\b(?![^>]*application\/ld\+json)[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/<link\b[^>]*\bas="script"[^>]*>/g, '')
    .replace(/<!-- -->/g, '');
}

function firstDifference(x, y) {
  let i = 0;
  while (i < x.length && i < y.length && x[i] === y[i]) i += 1;
  const from = Math.max(0, i - 40);
  return `at character ${i}: …${x.slice(from, i + 60)}… vs …${y.slice(from, i + 60)}…`;
}

export function compareDirs({ a, b, routes, markup = false }) {
  const idA = readFileSync(join(a, 'BUILD_ID'), 'utf8').trim();
  const idB = readFileSync(join(b, 'BUILD_ID'), 'utf8').trim();
  const diffs = [];
  for (const route of routes) {
    for (const file of routeFiles(route)) {
      if (markup && file.endsWith('.txt')) continue;
      const pa = join(a, file);
      const pb = join(b, file);
      const inA = existsSync(pa);
      const inB = existsSync(pb);
      if (!inA && !inB) continue;
      if (inA !== inB) {
        diffs.push({ file, reason: `only in the ${inA ? 'first' : 'second'} build` });
        continue;
      }
      let x = readFileSync(pa, 'utf8').replaceAll(idA, BUILD_ID_TOKEN);
      let y = readFileSync(pb, 'utf8').replaceAll(idB, BUILD_ID_TOKEN);
      if (markup) {
        x = normalizeMarkup(x);
        y = normalizeMarkup(y);
      }
      if (x !== y) diffs.push({ file, reason: firstDifference(x, y) });
    }
  }
  return diffs;
}

export function capture(dir, websiteDir = WEBSITE_DIR) {
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(websiteDir, 'out'), dir, { recursive: true });
  writeFileSync(join(dir, 'BUILD_ID'), readFileSync(join(websiteDir, '.next', 'BUILD_ID'), 'utf8'));
  return dir;
}

function build(env) {
  const r = spawnSync('npm', ['run', 'build'], { cwd: WEBSITE_DIR, env: { ...process.env, ...env }, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`npm run build failed with ${r.status}`);
}

async function waitForStub(port) {
  for (let i = 0; i < 50; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/pages`, { headers: { 'x-cms-build-token': 'stub' } });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the stub CMS did not come up on port ${port}`);
}

async function runWave(wave, port) {
  const routes = SITE_ROUTES.filter((r) => r.wave === wave && r.route.startsWith('/')).map((r) => r.route);
  const work = mkdtempSync(join(tmpdir(), `cutover-wave-${wave}-`));
  const pagesFile = join(work, 'pages.json');
  writeFileSync(pagesFile, JSON.stringify(defaultPages().filter((p) => routes.includes(p.route))));
  const missing = routes.filter((r) => !JSON.parse(readFileSync(pagesFile, 'utf8')).some((p) => p.route === r));
  if (missing.length) throw new Error(`no code content (or no schema) for: ${missing.join(', ')}`);

  const stub = spawn(process.execPath, [join(WEBSITE_DIR, 'scripts', 'stub-cms.mjs')], {
    env: { ...process.env, STUB_CMS_PORT: String(port), STUB_CMS_PAGES: pagesFile },
    stdio: 'inherit',
  });
  try {
    await waitForStub(port);
    const env = { CMS_BUILD_URL: `http://127.0.0.1:${port}`, CMS_BUILD_TOKEN: 'stub', CMS_MODE: 'live', SITE_PREVIEW: '' };
    const as = (source) => JSON.stringify(Object.fromEntries(routes.map((r) => [r, source])));
    build({ ...env, CMS_ROUTE_SOURCE: as('code') });
    const a = capture(join(work, 'code'));
    build({ ...env, CMS_ROUTE_SOURCE: as('cms') });
    const b = capture(join(work, 'cms'));
    return { routes, diffs: compareDirs({ a, b, routes }) };
  } finally {
    stub.kill();
  }
}

function report(diffs, label) {
  if (diffs.length === 0) {
    console.log(`[cutover-diff] ${label}: no differences`);
    return 0;
  }
  console.error(`[cutover-diff] ${label}: ${diffs.length} difference(s)`);
  for (const d of diffs) console.error(`  - ${d.file}: ${d.reason}`);
  return 1;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const flag = (name) => {
    const i = rest.indexOf(name);
    return i === -1 ? undefined : rest[i + 1];
  };
  if (command === 'capture') {
    console.log(`[cutover-diff] captured ${capture(rest[0])}`);
    return 0;
  }
  if (command === 'compare') {
    const routes = (flag('--routes') || '').split(',').filter(Boolean);
    if (routes.length === 0) throw new Error('--routes is required');
    return report(compareDirs({ a: rest[0], b: rest[1], routes, markup: rest.includes('--markup') }), routes.join(', '));
  }
  if (command === 'wave') {
    const { routes, diffs } = await runWave(Number(rest[0]), Number(flag('--port') || 4546));
    return report(diffs, `wave ${rest[0]} (${routes.join(', ')})`);
  }
  throw new Error('usage: cutover-diff.mjs capture <dir> | compare <a> <b> --routes /x,/y [--markup] | wave <n> [--port 4546]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => process.exit(code)).catch((err) => {
    console.error(`[cutover-diff] ${err.message}`);
    process.exit(1);
  });
}
```

- [ ] **Step 6: Run the website suite, then prove a no-op build compares clean**

Run: `cd website && npm test`
Expected: PASS — the new files, and the unchanged `cmsSnapshot.test.js` and `cmsSnapshotContent.test.js`.

Start the stub (background; `lsof -i :4545` empty first), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/noop-a
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/noop-b
node scripts/cutover-diff.mjs compare $S/noop-a $S/noop-b --routes /,/pricing,/faq,/glossary,/privacy,/terms,/book-demo,/blog
```

Expected: `no differences` — two builds of the same source are identical once the build id is set aside. If they are not, report the differing file and the `reason` line: the harness is only useful if repeated builds are reproducible, and anything non-deterministic must be understood before Task 13 relies on byte mode. Stop the stub.

- [ ] **Step 7: Commit**

```bash
git add website/scripts/cutover-diff.mjs website/scripts/fetch-cms-snapshot.mjs website/scripts/stub-cms.mjs website/lib/cutoverDiff.test.js website/lib/cmsRouteSource.test.js
git commit -m "feat(website): a harness that proves a refactor or a cutover changed nothing on the page"
```

---

### Task 3: Privacy and Terms

**Files:**
- Create: `server/src/cms/pure/schemas/legal.js`, `server/src/cms/pure/policy/legal.js`, `website/data/pages/legal.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `server/src/cms/pure/policy/index.js`, `website/lib/codeContent.js`, `website/components/site/LegalPage.jsx`, `website/app/privacy/page.js`, `website/app/terms/page.js`
- Test: `server/src/cms/pure/policy/legal.test.js`, `website/lib/wave1.test.js` (new)

**Interfaces:**
- Produces:
  - Schema `legal` (v1, no tokens): `slug` locked; `title` text 40; `intro` textarea 600; `updated` text 10; `sections` free list (min 1) of `{ h: text 120, p: free list (min 1) of textarea 3000 }`.
  - Policy `legalDate(content)` — `updated` must be a real `YYYY-MM-DD` date (Decision 7); `POLICIES.legal = [legalDate]`.
  - `PRIVACY_PAGE`, `TERMS_PAGE` in `website/data/pages/legal.js`; `CODE_CONTENT['/privacy']`, `CODE_CONTENT['/terms']`.
  - `LegalPage({ page })` reads the date from `page.updated`.
  - `website/lib/wave1.test.js` — created here; every later page task appends to it.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background; `lsof -i :4545` empty first), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t3-before
```

Expected: the build succeeds. Leave the stub running for Step 9.

- [ ] **Step 2: Write the failing tests**

`server/src/cms/pure/policy/legal.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { legalDate } from './legal.js';
import { POLICIES } from './index.js';

test('a real YYYY-MM-DD date passes', () => {
  assert.deepEqual(legalDate({ updated: '2026-08-16' }), []);
});

test('anything else is refused at updated', () => {
  for (const bad of ['', '16/08/2026', '2026-8-16', '2026-02-30', 'soon', undefined]) {
    const [e] = legalDate({ updated: bad });
    assert.equal(e?.rule, 'legal_date', `${JSON.stringify(bad)} should be refused`);
    assert.equal(e.path, 'updated');
  }
});

test('the legal pages run the date rule', () => {
  assert.ok(POLICIES.legal.includes(legalDate));
});
```

`website/lib/wave1.test.js`:

```js
// Wave 1 (Plan 3): each page's copy gathered into the shape of its schema.
// lib/schemaData.test.js proves each fits its schema and meets policy; these
// prove each one gathers today's copy rather than something else.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { CODE_CONTENT } from './codeContent.js';
import { PRIVACY, TERMS, LEGAL_UPDATED } from '../data/legal.js';

describe('/privacy and /terms', () => {
  test('carry every section of today\'s policy, dated as today', () => {
    for (const [route, source] of [['/privacy', PRIVACY], ['/terms', TERMS]]) {
      const page = CODE_CONTENT[route];
      assert.ok(page, `${route} has no code content`);
      assert.equal(page.slug, source.slug);
      assert.equal(page.title, source.title);
      assert.equal(page.intro, source.intro);
      assert.equal(page.updated, LEGAL_UPDATED);
      assert.deepEqual(page.sections, source.sections.map((s) => ({ h: s.h, p: s.p })));
    }
  });
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd server && node --test src/cms/pure/policy/legal.test.js`
Expected: FAIL — `./legal.js` not found.
Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/privacy has no code content`.

- [ ] **Step 4: The schema and its policy**

`server/src/cms/pure/schemas/legal.js`:

```js
/** /privacy and /terms. Sections and paragraphs are free lists; the slug is the route's. */

import { text, textarea, list, group, locked } from '../fields.js';

export default {
  key: 'legal',
  version: 1,
  tokens: [],
  fields: {
    slug: locked(),
    title: text({ max: 40 }),
    intro: textarea({ max: 600 }),
    updated: text({ max: 10 }),
    sections: list({
      min: 1,
      item: group({
        h: text({ max: 120 }),
        p: list({ min: 1, item: textarea({ max: 3000 }) }),
      }),
    }),
  },
};
```

`server/src/cms/pure/policy/legal.js`:

```js
/** Legal-page policy (Decision 7 of Plan 3): each page carries its own "last updated" date. */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function legalDate(content) {
  const value = typeof content?.updated === 'string' ? content.updated : '';
  // Date.parse guards toISOString(), which throws on an invalid date; the
  // startsWith refuses a day that does not exist (2026-02-30 rolls over to
  // 2 March).
  const real = ISO_DAY.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))
    && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  return real ? [] : [{ rule: 'legal_date', path: 'updated', message: 'must be the date it was last changed, written YYYY-MM-DD — for example 2026-08-16' }];
}

export const LEGAL_POLICIES = [legalDate];
```

In `server/src/cms/pure/policy/index.js`, add `import { LEGAL_POLICIES } from './legal.js';` under the existing imports and replace `export const POLICIES = {};` with:

```js
export const POLICIES = {
  legal: LEGAL_POLICIES,
};
```

In `server/src/cms/pure/schemas/index.js`, add `import legal from './legal.js';` under the existing imports and replace `export const SCHEMAS = {};` with:

```js
export const SCHEMAS = {
  legal,
};
```

- [ ] **Step 5: The code content**

`website/data/pages/legal.js`:

```js
/**
 * /privacy and /terms in the shape of the "legal" page schema
 * (server/src/cms/pure/schemas/legal.js): what getPage() serves while the
 * routes are on code, and what `seed-site-pages.mjs --wave 1` copies into the
 * CMS. Built from data/legal.js, so the copy keeps one home until the wave's
 * data is deleted after cutover.
 */

import { PRIVACY, TERMS, LEGAL_UPDATED } from '../legal.js';

function legalPage(p) {
  return {
    slug: p.slug,
    title: p.title,
    intro: p.intro,
    updated: LEGAL_UPDATED,
    sections: p.sections.map((s) => ({ h: s.h, p: [...s.p] })),
  };
}

export const PRIVACY_PAGE = legalPage(PRIVACY);
export const TERMS_PAGE = legalPage(TERMS);
```

Before relying on it, confirm `PRIVACY`, `TERMS` and their sections carry no field besides `slug`, `title`, `intro`, `sections`, `h` and `p`; if they do, stop and report it.

In `website/lib/codeContent.js`, add `import { PRIVACY_PAGE, TERMS_PAGE } from '../data/pages/legal.js';` under the doc comment and replace `export const CODE_CONTENT = {};` with:

```js
export const CODE_CONTENT = {
  '/privacy': PRIVACY_PAGE,
  '/terms': TERMS_PAGE,
};
```

- [ ] **Step 6: The pages read it**

In `website/components/site/LegalPage.jsx`: delete the line `import { LEGAL_UPDATED } from '../../data/legal';`, replace `${LEGAL_UPDATED}T00:00:00Z` with `${page.updated}T00:00:00Z`, and replace `dateTime={LEGAL_UPDATED}` with `dateTime={page.updated}`. If `LegalPage.jsx` reads anything else from `data/legal`, stop and report it.

Replace the whole of `website/app/privacy/page.js` with:

```js
import LegalPage from '../../components/site/LegalPage';
import { getPage } from '../../lib/content.js';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/privacy');

export default function PrivacyPage() {
  return <LegalPage page={getPage('/privacy')} />;
}
```

and the whole of `website/app/terms/page.js` with:

```js
import LegalPage from '../../components/site/LegalPage';
import { getPage } from '../../lib/content.js';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/terms');

export default function TermsPage() {
  return <LegalPage page={getPage('/terms')} />;
}
```

(If the current terms page's component is not named `TermsPage`, keep its current name.)

- [ ] **Step 7: Run the suites**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/cms/pure/policy/*.test.js`
Expected: PASS — including `schemas/index.test.js`, which now checks the registered `legal` schema.
Run: `cd website && npm test`
Expected: PASS — `wave1.test.js`, and `schemaData.test.js`, which now checks `/privacy` and `/terms` against the schema and policy (apply the Global Constraints rule if it reports `too_long`).

- [ ] **Step 8: Lint the changed website files**

Run: `cd website && npx eslint app/privacy/page.js app/terms/page.js components/site/LegalPage.jsx data/pages/legal.js lib/codeContent.js`
Expected: clean.

- [ ] **Step 9: The pages show what they showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t3-after
node scripts/cutover-diff.mjs compare $S/t3-before $S/t3-after --routes /privacy,/terms --markup
```

Expected: `no differences`. Record the output in your report. Stop the stub.

- [ ] **Step 10: Commit**

```bash
git add server/src/cms/pure/schemas/legal.js server/src/cms/pure/schemas/index.js server/src/cms/pure/policy/legal.js server/src/cms/pure/policy/legal.test.js server/src/cms/pure/policy/index.js website/data/pages/legal.js website/lib/codeContent.js website/lib/wave1.test.js website/components/site/LegalPage.jsx website/app/privacy/page.js website/app/terms/page.js
git commit -m "feat(cms): privacy and terms read their copy through the CMS content path"
```

---

### Task 4: Glossary (and the accent on section titles)

**Files:**
- Create: `server/src/cms/pure/schemas/glossary.js`, `website/data/pages/glossary.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `website/lib/codeContent.js`, `website/components/site/SectionIntro.jsx`, `website/app/glossary/page.js`
- Test: `website/lib/wave1.test.js` (append)

**Interfaces:**
- Produces:
  - `SectionIntro({ eyebrow, title, titleAccent, sub, note })` — when `titleAccent` is given, the title ends with it in the accent colour. This replaces the JSX `<span className="text-mesh-ember">` that four pages put inside their titles; Tasks 5, 6 and 8 use it too.
  - Schema `glossary` (v1, no tokens): `hero` `{ eyebrow: text 40, title: text 80, titleAccent: text 60, sub: textarea 400 }`; `seeItWorking` text 40; `terms` free list (min 1) of `{ term: text 60, full: optional text 120, definition: textarea 1500, related: optional url }`.
  - `GLOSSARY_PAGE`; `CODE_CONTENT['/glossary']`. A term with no `full` or `related` today carries `''`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t4-before
```

- [ ] **Step 2: Write the failing test**

In `website/lib/wave1.test.js`, add `import { GLOSSARY } from '../data/glossary.js';` under the existing imports, and append:

```js
describe('/glossary', () => {
  test('carries every term of today\'s glossary, in order, with today\'s heading', () => {
    const page = CODE_CONTENT['/glossary'];
    assert.ok(page, '/glossary has no code content');
    assert.equal(page.hero.eyebrow, 'Glossary');
    assert.equal(page.hero.title, 'The words the software uses,');
    assert.equal(page.hero.titleAccent, 'in plain ones.');
    assert.equal(page.seeItWorking, 'See it working');
    assert.deepEqual(page.terms, GLOSSARY.map((t) => ({ term: t.term, full: t.full ?? '', definition: t.definition, related: t.related ?? '' })));
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/glossary has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/glossary.js`:

```js
/** /glossary. Terms are a free list; the page groups them by first letter itself. */

import { text, textarea, url, list, group } from '../fields.js';

export default {
  key: 'glossary',
  version: 1,
  tokens: [],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    seeItWorking: text({ max: 40 }),
    terms: list({
      min: 1,
      item: group({
        term: text({ max: 60 }),
        full: text({ max: 120, optional: true }),
        definition: textarea({ max: 1500 }),
        related: url({ optional: true }),
      }),
    }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import glossary from './glossary.js';` and add `glossary,` to `SCHEMAS`.

- [ ] **Step 5: The code content**

`website/data/pages/glossary.js`:

```js
/** /glossary in the shape of the "glossary" schema. Terms come from data/glossary.js. */

import { GLOSSARY } from '../glossary.js';

export const GLOSSARY_PAGE = {
  hero: {
    eyebrow: 'Glossary',
    title: 'The words the software uses,',
    titleAccent: 'in plain ones.',
    sub: 'Every trade has its shorthand and restaurant software has more than most. Nothing here is a feature of ours — these are the industry terms, defined.',
  },
  seeItWorking: 'See it working',
  terms: GLOSSARY.map((t) => ({ term: t.term, full: t.full ?? '', definition: t.definition, related: t.related ?? '' })),
};
```

Confirm every `GLOSSARY` entry carries only `term`, `full`, `definition` and `related`; if one carries more, stop and report it.

In `website/lib/codeContent.js`, add `import { GLOSSARY_PAGE } from '../data/pages/glossary.js';` and add `'/glossary': GLOSSARY_PAGE,` to `CODE_CONTENT`.

- [ ] **Step 6: The accent prop**

In `website/components/site/SectionIntro.jsx`, change the signature to

```jsx
export default function SectionIntro({ eyebrow, title, titleAccent, sub, note }) {
```

replace the `<h2 …>{title}</h2>` element's children — the single `{title}` line — with

```jsx
        {title}
        {titleAccent && (
          <>
            {' '}
            <span className="text-mesh-ember">{titleAccent}</span>
          </>
        )}
```

and add this paragraph at the end of the doc comment: `` `titleAccent` is the title's closing words in the accent colour — what pages used to write as a `<span className="text-mesh-ember">` inside a JSX title, which a CMS field cannot hold. ``

- [ ] **Step 7: The page reads it**

In `website/app/glossary/page.js`:

1. Replace the import line that imports `GLOSSARY` from `'../../data/glossary'` with `import { getPage } from '../../lib/content.js';`.
2. Replace everything from the comment `/* Grouped by first letter, computed rather than declared:` to the end of the file with:

```jsx
/* Grouped by first letter, computed rather than declared: the old page hard-
   coded A-D / E-K / L-R / S-Z bands, which quietly went lopsided every time a
   term was added. */
function groups(terms) {
  const byLetter = new Map();
  for (const t of [...terms].sort((a, b) => a.term.localeCompare(b.term))) {
    const letter = t.term[0].toUpperCase();
    if (!byLetter.has(letter)) byLetter.set(letter, []);
    byLetter.get(letter).push(t);
  }
  return [...byLetter.entries()];
}

export default function GlossaryPage() {
  const page = getPage('/glossary');
  const sections = groups(page.terms);
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Glossary', url: '/glossary' },
  ]);
  const terms = definedTermSetSchema({
    name: 'RestroBomb restaurant glossary',
    description: 'Definitions of terms used in Indian restaurant operations and restaurant software.',
    // `|| undefined`: a term with no related page carries '' in the CMS, and
    // the schema builder must still see "no url" rather than an empty one.
    terms: page.terms.map((g) => ({ term: g.term, definition: g.definition, url: g.related || undefined })),
  });

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={terms} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro {...page.hero} />
          </Reveal>
          <Reveal delay={90}>
            <nav aria-label="Jump to letter" className="mt-9 flex flex-wrap gap-1.5">
              {sections.map(([letter]) => (
                <a
                  key={letter}
                  href={`#letter-${letter}`}
                  className="flex h-8 w-8 items-center justify-center rounded-full border border-glassline text-[12.5px] text-mid transition-colors hover:text-hi"
                >
                  {letter}
                </a>
              ))}
            </nav>
          </Reveal>
        </div>
      </section>

      {sections.map(([letter, items]) => (
        <section key={letter} id={`letter-${letter}`} className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
          <div className="mx-auto grid w-[min(1100px,92%)] gap-8 lg:grid-cols-[minmax(0,.3fr)_minmax(0,1.7fr)] lg:gap-16">
            <h2 className="text-[28px] font-semibold leading-none tracking-[-.03em] text-low" aria-label={`Terms beginning with ${letter}`}>
              {letter}
            </h2>
            <dl className="grid min-w-0 gap-x-12 gap-y-8 sm:grid-cols-2">
              {items.map((t) => (
                <Reveal key={t.term}>
                  <div className="min-w-0">
                    <dt className="text-[14.5px] font-semibold tracking-[-.01em] text-hi">
                      {t.term}
                      {t.full && t.full !== t.term && (
                        <span className="ml-2 font-normal text-[12.5px] text-low">{t.full}</span>
                      )}
                    </dt>
                    <dd className="mt-1.5 text-[13.5px] leading-relaxed text-mid">
                      {t.definition}
                      {t.related && (
                        <>
                          {' '}
                          <Link href={t.related} className="text-mesh-ember underline decoration-transparent underline-offset-4 transition-colors hover:decoration-current">
                            {page.seeItWorking}
                          </Link>
                        </>
                      )}
                    </dd>
                  </div>
                </Reveal>
              ))}
            </dl>
          </div>
        </section>
      ))}

      <SiteFooter />
      <StickyDemoBar sourcePage="glossary" />
    </main>
  );
}
```

Before replacing, compare this against the current file's function body: apart from `GLOSSARY` → `page.terms`, the `SectionIntro` props, the `url` line and the link text, it must be the same markup. If the current file differs in anything else, keep the current file's version of that part and report it.

- [ ] **Step 8: Run the suite and lint**

Run: `cd website && npm test && npx eslint app/glossary/page.js components/site/SectionIntro.jsx data/pages/glossary.js lib/codeContent.js`
Run: `cd server && node --test src/cms/pure/schemas/*.test.js`
Expected: PASS, lint clean.

- [ ] **Step 9: The page shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t4-after
node scripts/cutover-diff.mjs compare $S/t4-before $S/t4-after --routes /glossary,/faq,/blog,/pricing,/ --markup
```

Expected: `no differences` — `/glossary` unchanged, and the other pages that render `SectionIntro` unchanged by the new prop. Record the output. Stop the stub.

- [ ] **Step 10: Commit**

```bash
git add server/src/cms/pure/schemas/glossary.js server/src/cms/pure/schemas/index.js website/data/pages/glossary.js website/lib/codeContent.js website/lib/wave1.test.js website/components/site/SectionIntro.jsx website/app/glossary/page.js
git commit -m "feat(cms): the glossary reads its copy through the CMS content path"
```

---

### Task 5: FAQ

**Files:**
- Create: `server/src/cms/pure/schemas/faq.js`, `website/data/pages/faq.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `website/lib/codeContent.js`, `website/app/faq/page.js`
- Test: `website/lib/wave1.test.js` (append)

**Interfaces:**
- Produces:
  - Schema `faq` (v1, tokens `priceFrom`, `pricePeriod`, `priceLine`, `outletsLive`): `hero` `{ eyebrow: text 40, title: text 80, titleAccent: text 60, sub: textarea 400 }`; `categories` free list (min 1) keyed on `id: locked()` (Decision 3) of `{ id, title: text 60, questions: free list (min 1) of { q: text 200, a: textarea 2000 } }`; `closing` `{ title: text 80, sub: textarea 300 }`.
  - `FAQ_PAGE`; `CODE_CONTENT['/faq']`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t5-before
```

- [ ] **Step 2: Write the failing test**

In `website/lib/wave1.test.js`, add `import { FAQ_CATEGORIES } from '../data/faqs.js';` and append:

```js
describe('/faq', () => {
  test('carries every category and question of today\'s FAQ, in order', () => {
    const page = CODE_CONTENT['/faq'];
    assert.ok(page, '/faq has no code content');
    assert.equal(page.hero.title, 'Everything people ask');
    assert.equal(page.hero.titleAccent, 'before they sign.');
    assert.deepEqual(page.categories, FAQ_CATEGORIES.map((c) => ({ id: c.id, title: c.title, questions: c.questions.map((q) => ({ q: q.q, a: q.a })) })));
    assert.equal(page.closing.title, 'Still something unanswered?');
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/faq has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/faq.js`:

```js
/**
 * /faq. Questions are a free list. Categories are keyed on their anchor id, so
 * they can be reordered and removed but not added (Plan 3, Decision 3) —
 * adding one needs a new anchor, which is a code change.
 */

import { text, textarea, list, group, locked } from '../fields.js';

export default {
  key: 'faq',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine', 'outletsLive'],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    categories: list({
      min: 1,
      item: group({
        id: locked(),
        title: text({ max: 60 }),
        questions: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 2000 }) }) }),
      }),
    }),
    closing: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
    }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import faq from './faq.js';` and add `faq,` to `SCHEMAS`.

- [ ] **Step 5: The code content**

`website/data/pages/faq.js`:

```js
/** /faq in the shape of the "faq" schema. Questions come from data/faqs.js. */

import { FAQ_CATEGORIES } from '../faqs.js';

export const FAQ_PAGE = {
  hero: {
    eyebrow: 'Questions',
    title: 'Everything people ask',
    titleAccent: 'before they sign.',
    sub: 'Including the ones with an awkward answer. If something you need is not here, the form at the bottom reaches a person.',
  },
  categories: FAQ_CATEGORIES.map((c) => ({
    id: c.id,
    title: c.title,
    questions: c.questions.map((q) => ({ q: q.q, a: q.a })),
  })),
  closing: {
    title: 'Still something unanswered?',
    sub: 'Ask it here and a person will answer, including when the answer is no.',
  },
};
```

Confirm each category carries only `id`, `title` and `questions`, and each question only `q` and `a`; if not, stop and report it.

In `website/lib/codeContent.js`, add `import { FAQ_PAGE } from '../data/pages/faq.js';` and add `'/faq': FAQ_PAGE,`.

- [ ] **Step 6: The page reads it**

Replace the whole of `website/app/faq/page.js` with:

```jsx
import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import StructuredData from '../../components/StructuredData';
import { getPage } from '../../lib/content.js';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/faq');

export default function FaqPage() {
  const page = getPage('/faq');
  const all = page.categories.flatMap((c) => c.questions);
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Questions', url: '/faq' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(all)} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-10 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro {...page.hero} />
          </Reveal>

          {/* Jump links rather than an accordion of accordions — five sections
              on one page is a scroll, not a navigation problem. */}
          <Reveal delay={90}>
            <nav aria-label="Sections" className="mt-9 flex flex-wrap gap-2">
              {page.categories.map((c) => (
                <a
                  key={c.id}
                  href={`#${c.id}`}
                  className="rounded-full border border-glassline px-3.5 py-1.5 text-[12.5px] text-mid transition-colors hover:text-hi"
                >
                  {c.title}
                </a>
              ))}
            </nav>
          </Reveal>
        </div>
      </section>

      {page.categories.map((c) => (
        <section key={c.id} id={c.id} className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
          <div className="mx-auto grid w-[min(1100px,92%)] gap-8 lg:grid-cols-[minmax(0,.55fr)_minmax(0,1.45fr)] lg:gap-16">
            <Reveal>
              <h2 className="text-[24px] font-semibold leading-[1.12] tracking-[-.03em] text-hi md:text-[30px]">{c.title}</h2>
            </Reveal>
            <Reveal delay={60}>
              <Faq items={c.questions} />
            </Reveal>
          </div>
        </section>
      ))}

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">{page.closing.title}</h2>
              <p className="mt-4 text-[15px] text-mid">{page.closing.sub}</p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="faq" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="faq" />
    </main>
  );
}
```

- [ ] **Step 7: Run the suite and lint**

Run: `cd website && npm test && npx eslint app/faq/page.js data/pages/faq.js lib/codeContent.js`
Run: `cd server && node --test src/cms/pure/schemas/*.test.js`
Expected: PASS, lint clean. If `schemaData.test.js` reports a `price_figure` for an FAQ answer, today's `data/faqs.js` states a price other than ₹6,500 — stop and report it (that is a live-site bug `pricing.test.js` should already catch, not something to paper over).

- [ ] **Step 8: The page shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t5-after
node scripts/cutover-diff.mjs compare $S/t5-before $S/t5-after --routes /faq --markup
```

Expected: `no differences`. Record it. Stop the stub.

- [ ] **Step 9: Commit**

```bash
git add server/src/cms/pure/schemas/faq.js server/src/cms/pure/schemas/index.js website/data/pages/faq.js website/lib/codeContent.js website/lib/wave1.test.js website/app/faq/page.js
git commit -m "feat(cms): the FAQ reads its copy through the CMS content path"
```

---

### Task 6: Blog index

**Files:**
- Create: `server/src/cms/pure/schemas/blogIndex.js`, `website/data/pages/blogIndex.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `website/lib/codeContent.js`, `website/app/blog/page.js`, `website/app/blog/BlogIndex.jsx`
- Test: `website/lib/wave1.test.js` (append)

**Interfaces:**
- Produces: schema `blogIndex` (v1, no tokens): `hero` `{ eyebrow: text 40, title: text 80, titleAccent: text 60, sub: textarea 400 }`, `emptyState` text 80. `BLOG_INDEX_PAGE`; `CODE_CONTENT['/blog']`. `BlogIndex({ posts, emptyState })`. The posts themselves stay in the blog CMS; this is the index page's own copy.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t6-before
```

- [ ] **Step 2: Write the failing test**

Append to `website/lib/wave1.test.js`:

```js
describe('/blog', () => {
  test('carries the index page\'s own heading and empty state', () => {
    const page = CODE_CONTENT['/blog'];
    assert.ok(page, '/blog has no code content');
    assert.deepEqual(page.hero, {
      eyebrow: 'Writing',
      title: 'How the job actually',
      titleAccent: 'gets done.',
      sub: 'Notes on running the floor, the pass and the store — written against the same product the rest of this site shows you.',
    });
    assert.equal(page.emptyState, 'Nothing under that topic yet.');
  });
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/blog has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/blogIndex.js`:

```js
/** The /blog index page's own copy. The posts are edited in the blog CMS. */

import { text, textarea, group } from '../fields.js';

export default {
  key: 'blogIndex',
  version: 1,
  tokens: [],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
    emptyState: text({ max: 80 }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import blogIndex from './blogIndex.js';` and add `blogIndex,` to `SCHEMAS`.

- [ ] **Step 5: The code content**

`website/data/pages/blogIndex.js`:

```js
/** The /blog index page's own copy, in the shape of the "blogIndex" schema. */

export const BLOG_INDEX_PAGE = {
  hero: {
    eyebrow: 'Writing',
    title: 'How the job actually',
    titleAccent: 'gets done.',
    sub: 'Notes on running the floor, the pass and the store — written against the same product the rest of this site shows you.',
  },
  emptyState: 'Nothing under that topic yet.',
};
```

In `website/lib/codeContent.js`, add `import { BLOG_INDEX_PAGE } from '../data/pages/blogIndex.js';` and add `'/blog': BLOG_INDEX_PAGE,`.

- [ ] **Step 6: The page and its list read it**

In `website/app/blog/page.js`: add `import { getPage } from '../../lib/content.js';` with the other imports; inside `BlogPage`, directly after `const posts = all.map(({ body, ...rest }) => rest);`, add `const page = getPage('/blog');`; replace the whole `<SectionIntro … />` element with `<SectionIntro {...page.hero} />`; and replace `<BlogIndex posts={posts} />` with `<BlogIndex posts={posts} emptyState={page.emptyState} />`.

In `website/app/blog/BlogIndex.jsx`: add `emptyState` to the component's destructured props (next to `posts`), and replace the literal text `Nothing under that topic yet.` inside its `<p className="mt-9 text-[14px] text-mid">` with `{emptyState}`.

- [ ] **Step 7: Run the suite and lint**

Run: `cd website && npm test && npx eslint app/blog/page.js app/blog/BlogIndex.jsx data/pages/blogIndex.js lib/codeContent.js`
Run: `cd server && node --test src/cms/pure/schemas/*.test.js`
Expected: PASS, lint clean.

- [ ] **Step 8: The page shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t6-after
node scripts/cutover-diff.mjs compare $S/t6-before $S/t6-after --routes /blog --markup
```

Expected: `no differences`. (The empty state only renders when a filter matches nothing, so the markup check cannot see it; the `wave1.test.js` assertion is its evidence.) Record it. Stop the stub.

- [ ] **Step 9: Commit**

```bash
git add server/src/cms/pure/schemas/blogIndex.js server/src/cms/pure/schemas/index.js website/data/pages/blogIndex.js website/lib/codeContent.js website/lib/wave1.test.js website/app/blog/page.js website/app/blog/BlogIndex.jsx
git commit -m "feat(cms): the blog index reads its own copy through the CMS content path"
```

---

### Task 7: Book a demo

**Files:**
- Create: `server/src/cms/pure/schemas/bookDemo.js`, `website/data/pages/bookDemo.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `website/lib/codeContent.js`, `website/app/book-demo/page.js`
- Test: `website/lib/wave1.test.js` (append)

**Interfaces:**
- Produces: schema `bookDemo` (v1, no tokens): `title` text 80, `sub` text 200, `reassurance` free list (min 1, max 6) of text 80, `chatPrompt` text 40, `chatLink` text 40. `BOOK_DEMO_PAGE`; `CODE_CONTENT['/book-demo']`. The page's own heading replaces its use of `SITE.finale`, which stays for the segment pages (wave 2); the WhatsApp number still comes from `SITE.whatsapp`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t7-before
```

- [ ] **Step 2: Write the failing test**

Append to `website/lib/wave1.test.js`:

```js
describe('/book-demo', () => {
  test('carries the page\'s heading, reassurance list and chat line', () => {
    const page = CODE_CONTENT['/book-demo'];
    assert.ok(page, '/book-demo has no code content');
    assert.deepEqual(page, {
      title: 'Book a 15-minute demo.',
      sub: 'We’ll take an order by voice while you watch.',
      reassurance: ['A live voice order during the call', 'An exact pricing quote on the spot', 'No obligation, no card, no pressure'],
      chatPrompt: 'Prefer chat?',
      chatLink: 'WhatsApp us instead',
    });
  });
});
```

(`We’ll` uses the typographic apostrophe U+2019, as `SITE.finale.sub` does today.)

- [ ] **Step 3: Run it to verify it fails**

Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/book-demo has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/bookDemo.js`:

```js
/** /book-demo's own copy. The form itself is @shared (wave 3). */

import { text, list } from '../fields.js';

export default {
  key: 'bookDemo',
  version: 1,
  tokens: [],
  fields: {
    title: text({ max: 80 }),
    sub: text({ max: 200 }),
    reassurance: list({ min: 1, max: 6, item: text({ max: 80 }) }),
    chatPrompt: text({ max: 40 }),
    chatLink: text({ max: 40 }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import bookDemo from './bookDemo.js';` and add `bookDemo,` to `SCHEMAS`.

- [ ] **Step 5: The code content**

`website/data/pages/bookDemo.js`:

```js
/**
 * /book-demo's own copy, in the shape of the "bookDemo" schema. The heading
 * was SITE.finale, which the segment pages still read; this page now has its
 * own copy of it, so editing one never silently edits the other.
 */

export const BOOK_DEMO_PAGE = {
  title: 'Book a 15-minute demo.',
  sub: 'We’ll take an order by voice while you watch.',
  reassurance: [
    'A live voice order during the call',
    'An exact pricing quote on the spot',
    'No obligation, no card, no pressure',
  ],
  chatPrompt: 'Prefer chat?',
  chatLink: 'WhatsApp us instead',
};
```

Before committing, confirm `title` and `sub` are byte-identical to `SITE.finale.title` and `SITE.finale.sub` in `data/site.js`; if not, `data/site.js` wins — copy its text.

In `website/lib/codeContent.js`, add `import { BOOK_DEMO_PAGE } from '../data/pages/bookDemo.js';` and add `'/book-demo': BOOK_DEMO_PAGE,`.

- [ ] **Step 6: The page reads it**

Replace the whole of `website/app/book-demo/page.js` with:

```jsx
import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import DemoForm from '../../components/site/DemoForm';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import { IconCheck } from '../../components/site/icons';
import { SITE } from '../../data/site';
import { waLink } from '../../lib/lead';
import { getPage } from '../../lib/content.js';
import { pageMetadata } from '../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/book-demo');

export default function BookDemoPage() {
  const page = getPage('/book-demo');
  const wa = waLink(SITE.whatsapp.number, SITE.whatsapp.prefill);
  return (
    /* No `overflow-hidden` here — see app/page.js for why: any ancestor with a
       non-visible overflow becomes the sticky header's containing scroller and
       it stops pinning. MeshBackdrop clips its own orbs. */
    <main className="relative min-h-screen bg-void pt-16 text-hi">
      <MeshBackdrop />
      <SiteNav />
      <section className="relative z-10 mx-auto max-w-6xl px-6 py-16 md:py-24">
        <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
          <div>
            <h1 className="font-heading text-4xl md:text-5xl font-bold tracking-tight">{page.title}</h1>
            <p className="mt-4 text-xl text-low">{page.sub}</p>
            <ul className="mt-8 space-y-4">
              {page.reassurance.map((r) => (
                <li key={r} className="flex items-start gap-3 text-mid">
                  <IconCheck width={22} height={22} className="mt-0.5 shrink-0 text-ember" />
                  <span className="text-lg">{r}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="glass rounded-2xl p-6 md:p-8">
            <DemoForm sourcePage="book_demo" />
            {wa && (
              <p className="mt-4 text-center text-sm text-low">
                {page.chatPrompt}{' '}
                <a href={wa} target="_blank" rel="noopener noreferrer" className="font-semibold text-ember">
                  {page.chatLink}
                </a>
              </p>
            )}
          </div>
        </div>
      </section>
      <SiteFooter />
    </main>
  );
}
```

- [ ] **Step 7: Run the suite and lint**

Run: `cd website && npm test && npx eslint app/book-demo/page.js data/pages/bookDemo.js lib/codeContent.js`
Run: `cd server && node --test src/cms/pure/schemas/*.test.js`
Expected: PASS, lint clean.

- [ ] **Step 8: The page shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t7-after
node scripts/cutover-diff.mjs compare $S/t7-before $S/t7-after --routes /book-demo --markup
```

Expected: `no differences`. (The chat line only renders when `SITE.whatsapp.number` is set, which it is not today; its evidence is the `wave1.test.js` assertion.) Record it. Stop the stub.

- [ ] **Step 9: Commit**

```bash
git add server/src/cms/pure/schemas/bookDemo.js server/src/cms/pure/schemas/index.js website/data/pages/bookDemo.js website/lib/codeContent.js website/lib/wave1.test.js website/app/book-demo/page.js
git commit -m "feat(cms): book-a-demo reads its own copy through the CMS content path"
```

---

### Task 8: Pricing

**Files:**
- Create: `server/src/cms/pure/schemas/pricing.js`, `server/src/cms/pure/policy/pricing.js`, `website/data/pages/pricing.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `server/src/cms/pure/policy/index.js`, `website/lib/codeContent.js`, `website/data/pricing.js`, `website/components/site/PlanMatrix.jsx`, `website/app/pricing/page.js`
- Test: `server/src/cms/pure/policy/pricing.test.js` (new), `website/lib/wave1.test.js` (append)

**Interfaces:**
- Consumes: `cell()` (Task 1), `SectionIntro`'s `titleAccent` (Task 4).
- Produces:
  - Schema `pricing` (v1, tokens `priceFrom`, `pricePeriod`, `priceLine`):
    - `hero` `{ eyebrow: text 40, title: text 60, titleAccent: text 40, sub: textarea 600, quoteCta: text 40, exploreCta: text 40 }`
    - `why` `{ title: text 80, sub: textarea 300, items: free list (min 3) of { title: text 120, line: textarea 600 } }`
    - `tiersIntro` `{ title: text 80, sub: textarea 400 }`
    - `segments` fixed list of `{ key: locked, label: text 30, blurb: textarea 300, tiers: fixed list of text 20, groups: free list (min 1) of { title: text 60, rows: free list (min 1) of { label: text 120, cells: free list (min 1, max 3) of cell 30 } }, note: optional textarea 600 }` (Decision 5)
    - `matrixFooter` text 160
    - `everyPlan` `{ title: text 80, sub: textarea 300, items: free list (min 6) of text 160 }`
    - `faqTitle` text 80; `faqs` free list (min 1) of `{ q: text 200, a: textarea 1500 }`
    - `quote` `{ title: text 60, sub: textarea 400 }`
  - Pricing policy (`POLICIES.pricing`), ported from `website/lib/pricing.test.js`, each covering exactly what its test covers: `oneCellPerTier`, `noRowSameEverywhere`, `noPriceInMatrix`, `noEmoji`, `noUptime`, `asksWhyQuoted`. (Its list-length checks are the schema's `min`s; the site-wide `₹` and "full pricing is published" rules already apply.)
  - `PRICING_PAGE`; `CODE_CONTENT['/pricing']`. `PRICING_FAQS[0].a` in `data/pricing.js` carries `{priceLine}` instead of interpolating `PRICE_LINE` (spec, wave 1: "`PRICE_LINE` → token").
  - `PlanMatrix({ segments, footer })` — reads the segments and its closing line from props instead of importing `TIERS`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t8-before
```

- [ ] **Step 2: Write the failing tests**

`server/src/cms/pure/policy/pricing.test.js`:

```js
// The pricing page's own rules, ported from website/lib/pricing.test.js.
// Each has a passing and a failing case.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  oneCellPerTier, noRowSameEverywhere, noPriceInMatrix, noEmoji, noUptime, asksWhyQuoted, PRICING_POLICIES,
} from './pricing.js';
import { POLICIES } from './index.js';

const segment = (rows, extra = {}) => ({
  key: 'cafe', label: 'Cafe', blurb: 'Counter-led.', tiers: ['Starter', 'Growth'],
  groups: [{ title: 'Money', rows }], note: '', ...extra,
});
const GOOD = {
  segments: [segment([{ label: 'Online payments', cells: [false, true] }, { label: 'Tables', cells: ['Up to 10', 'Unlimited'] }])],
  everyPlan: { items: ['Unlimited devices and unlimited staff logins'] },
  why: { items: [{ title: 'It is priced per outlet', line: 'Not per device.' }] },
  faqs: [{ q: 'Why is the full price not on this page?', a: 'Because it depends.' }],
};
const withSegment = (s) => ({ ...GOOD, segments: [s] });
const rules = (errors) => errors.map((e) => `${e.rule}@${e.path}`);

describe('pricing policy', () => {
  test('today\'s shape passes every rule', () => {
    for (const rule of PRICING_POLICIES) assert.deepEqual(rule(GOOD), [], rule.name);
    assert.equal(POLICIES.pricing, PRICING_POLICIES);
  });

  test('a row needs one cell per tier', () => {
    const bad = withSegment(segment([{ label: 'Online payments', cells: [false, true, true] }]));
    assert.deepEqual(rules(oneCellPerTier(bad)), ['tier_cells@segments[0].groups[0].rows[0].cells']);
  });

  test('a row the same in every tier is refused, unless it is ticked beside rows that vary', () => {
    const same = withSegment(segment([{ label: 'Split bills', cells: [false, false] }]));
    assert.deepEqual(rules(noRowSameEverywhere(same)), ['tier_row_same@segments[0].groups[0].rows[0]']);
    const floor = withSegment(segment([{ label: 'Live floor map', cells: [true, true] }, { label: 'Waitlist', cells: [false, true] }]));
    assert.deepEqual(noRowSameEverywhere(floor), []);
    const allTicked = withSegment(segment([{ label: 'Live floor map', cells: [true, true] }]));
    assert.deepEqual(rules(noRowSameEverywhere(allTicked)), ['tier_row_same@segments[0].groups[0].rows[0]']);
  });

  test('the comparison never carries a price or a billing period', () => {
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([{ label: 'Tables', cells: ['₹500', 'Unlimited'] }])))), ['tier_price@segments[0].groups[0].rows[0].cells[0]']);
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([{ label: 'Billed per month', cells: [false, true] }])))), ['tier_period@segments[0].groups[0].rows[0].label']);
    assert.deepEqual(rules(noPriceInMatrix(withSegment(segment([], { note: 'Enterprise is quoted a year at a time.', groups: [] })))), ['tier_period@segments[0].note']);
  });

  test('no emoji in the plan list, the reasons or the FAQ', () => {
    assert.deepEqual(rules(noEmoji({ ...GOOD, everyPlan: { items: ['📊 Analytics'] } })), ['emoji@everyPlan.items[0]']);
    assert.deepEqual(rules(noEmoji({ ...GOOD, faqs: [{ q: 'Why not? 🤔', a: 'x' }] })), ['emoji@faqs[0].q']);
  });

  test('no uptime or availability promise', () => {
    assert.deepEqual(rules(noUptime({ ...GOOD, why: { items: [{ title: 'Reliable', line: 'A 99.9% uptime SLA.' }] } })), ['uptime@why.items[0].line']);
  });

  test('the FAQ keeps the question the page invites', () => {
    assert.deepEqual(rules(asksWhyQuoted({ ...GOOD, faqs: [{ q: 'Is it per outlet?', a: 'Yes.' }] })), ['faq_why_quoted@faqs']);
  });
});
```

In `website/lib/wave1.test.js`, add `import { IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, TIERS, PRICE_LINE } from '../data/pricing.js';` and `import { resolveContentTokens } from './content.js';` and `import { tokenValues } from './seo/tokens.js';`, then append:

```js
describe('/pricing', () => {
  test('carries today\'s reasons, plan list, FAQ and every comparison table', () => {
    const page = CODE_CONTENT['/pricing'];
    assert.ok(page, '/pricing has no code content');
    assert.deepEqual(page.why.items, WHY_QUOTED.map((w) => ({ title: w.title, line: w.line })));
    assert.deepEqual(page.everyPlan.items, IN_EVERY_PLAN);
    assert.deepEqual(page.faqs.map((f) => f.q), PRICING_FAQS.map((f) => f.q));
    assert.deepEqual(page.segments.map((s) => s.key), TIERS.map((t) => t.key));
    assert.deepEqual(page.segments[0].groups[0].rows[0], { label: TIERS[0].groups[0].rows[0].label, cells: TIERS[0].groups[0].rows[0].cells });
  });

  test('the price is written as tokens, and resolves to today\'s figure', () => {
    const page = CODE_CONTENT['/pricing'];
    assert.equal(page.hero.title, 'Starts at {priceFrom}');
    assert.equal(page.hero.titleAccent, '{pricePeriod}.');
    assert.match(page.faqs[0].a, /\{priceLine\} is the floor/);
    const resolved = resolveContentTokens(page, tokenValues('/pricing'));
    assert.ok(resolved.faqs[0].a.includes(`${PRICE_LINE} is the floor`));
  });
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd server && node --test src/cms/pure/policy/pricing.test.js`
Expected: FAIL — `./pricing.js` not found.
Run: `cd website && node --test lib/wave1.test.js`
Expected: FAIL — `/pricing has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/pricing.js`:

```js
/**
 * /pricing. The price itself is code-owned and written as {tokens}; the
 * comparison's segments and tier names are fixed (cells line up with them),
 * and its groups, rows and cells are free lists held in line by Pricing policy
 * (policy/pricing.js).
 */

import { text, textarea, list, group, locked, cell } from '../fields.js';

export default {
  key: 'pricing',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine'],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 60 }),
      titleAccent: text({ max: 40 }),
      sub: textarea({ max: 600 }),
      quoteCta: text({ max: 40 }),
      exploreCta: text({ max: 40 }),
    }),
    why: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
      items: list({ min: 3, item: group({ title: text({ max: 120 }), line: textarea({ max: 600 }) }) }),
    }),
    tiersIntro: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 400 }),
    }),
    segments: list({
      fixed: true,
      item: group({
        key: locked(),
        label: text({ max: 30 }),
        blurb: textarea({ max: 300 }),
        tiers: list({ fixed: true, item: text({ max: 20 }) }),
        groups: list({
          min: 1,
          item: group({
            title: text({ max: 60 }),
            rows: list({
              min: 1,
              item: group({
                label: text({ max: 120 }),
                cells: list({ min: 1, max: 3, item: cell({ max: 30 }) }),
              }),
            }),
          }),
        }),
        note: textarea({ max: 600, optional: true }),
      }),
    }),
    matrixFooter: text({ max: 160 }),
    everyPlan: group({
      title: text({ max: 80 }),
      sub: textarea({ max: 300 }),
      items: list({ min: 6, item: text({ max: 160 }) }),
    }),
    faqTitle: text({ max: 80 }),
    faqs: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 1500 }) }) }),
    quote: group({
      title: text({ max: 60 }),
      sub: textarea({ max: 400 }),
    }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import pricing from './pricing.js';` and add `pricing,` to `SCHEMAS`.

- [ ] **Step 5: The policy**

`server/src/cms/pure/policy/pricing.js`:

```js
/**
 * Pricing-page policy, ported from website/lib/pricing.test.js — which keeps
 * holding data/pricing.js to the same rules until that file is deleted. Each
 * rule covers exactly the fields its original test covers; the minimum list
 * lengths ("at least six things in every plan", "at least three reasons")
 * are the schema's `min`s.
 */

const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/u;
const UPTIME = /\b(SLA|uptime|\d+(\.\d+)?\s*%\s*(uptime|availability))\b/i;
const PERIOD = /\b(per month|a month|\/mo|per year|a year)\b/i;
const WHY_NOT_HERE = /why.*(not|quote)/i;

function allStrings(value, path, out = []) {
  if (typeof value === 'string') out.push({ path, value });
  else if (Array.isArray(value)) value.forEach((v, i) => allStrings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) allStrings(v, path ? `${path}.${k}` : k, out);
  }
  return out;
}

function eachRow(content, fn) {
  (content.segments || []).forEach((s, si) => (s.groups || []).forEach((g, gi) => (g.rows || []).forEach((r, ri) => {
    fn({ segment: s, group: g, row: r, path: `segments[${si}].groups[${gi}].rows[${ri}]` });
  })));
}

/** "every comparison row has one cell per tier" */
export function oneCellPerTier(content) {
  const errors = [];
  eachRow(content, ({ segment, row, path }) => {
    const cells = row.cells || [];
    const tiers = segment.tiers || [];
    if (cells.length !== tiers.length) {
      errors.push({ rule: 'tier_cells', path: `${path}.cells`, message: `has ${cells.length} cells for ${tiers.length} tiers — one per tier` });
    }
  });
  return errors;
}

/** "no comparison row is identical across every tier" — a ticked row may sit beside rows that vary. */
export function noRowSameEverywhere(content) {
  const errors = [];
  eachRow(content, ({ group, row, path }) => {
    const [first, ...rest] = row.cells || [];
    if (!rest.every((c) => c === first)) return;
    if (first === true && (group.rows || []).some((other) => new Set(other.cells).size > 1)) return;
    errors.push({ rule: 'tier_row_same', path, message: 'is the same in every tier, so it shows no difference — it belongs in "In it at every size"' });
  });
  return errors;
}

/** "the tier comparison never carries a price" */
export function noPriceInMatrix(content) {
  const errors = [];
  for (const { path, value } of allStrings(content.segments, 'segments')) {
    if (value.includes('₹')) errors.push({ rule: 'tier_price', path, message: 'states a price — the comparison shows what each tier includes, never what it costs' });
    else if (PERIOD.test(value)) errors.push({ rule: 'tier_period', path, message: 'states a billing period — the comparison never carries a price' });
  }
  return errors;
}

function pricingCopy(content) {
  return [
    ...allStrings(content.everyPlan?.items, 'everyPlan.items'),
    ...allStrings(content.why?.items, 'why.items'),
    ...allStrings(content.faqs, 'faqs'),
  ];
}

/** "no emoji in the pricing copy" */
export function noEmoji(content) {
  return pricingCopy(content)
    .filter(({ value }) => EMOJI.test(value))
    .map(({ path }) => ({ rule: 'emoji', path, message: 'contains an emoji — the site draws its icons and never uses emoji' }));
}

/** "no uptime or availability figure is promised" */
export function noUptime(content) {
  return pricingCopy(content)
    .filter(({ value }) => UPTIME.test(value))
    .map(({ path }) => ({ rule: 'uptime', path, message: 'promises uptime or availability, which nothing in the product measures' }));
}

/** "the pricing page still answers … why it is quoted" — the FAQ half. */
export function asksWhyQuoted(content) {
  const asked = (content.faqs || []).some((f) => WHY_NOT_HERE.test(f?.q || ''));
  return asked ? [] : [{ rule: 'faq_why_quoted', path: 'faqs', message: 'must keep a question facing why the price is not on the page' }];
}

export const PRICING_POLICIES = [oneCellPerTier, noRowSameEverywhere, noPriceInMatrix, noEmoji, noUptime, asksWhyQuoted];
```

In `server/src/cms/pure/policy/index.js`, add `import { PRICING_POLICIES } from './pricing.js';` and add `pricing: PRICING_POLICIES,` to `POLICIES`.

- [ ] **Step 6: The token in today's data**

In `website/data/pricing.js`, inside the first `PRICING_FAQS` entry's `a:` template literal, replace `${PRICE_LINE}` with `{priceLine}` and change nothing else. The template literal now contains no interpolation; that is intended — `getPage` resolves `{priceLine}` at build time.

- [ ] **Step 7: The code content**

`website/data/pages/pricing.js`:

```js
/**
 * /pricing in the shape of the "pricing" schema. The reasons, the plan list,
 * the FAQ and the comparison tables come from data/pricing.js; the headings
 * and buttons were inline in app/pricing/page.js. The price is written as
 * tokens so the CMS can never state a stale one.
 */

import { IN_EVERY_PLAN, WHY_QUOTED, PRICING_FAQS, TIERS } from '../pricing.js';

export const PRICING_PAGE = {
  hero: {
    eyebrow: 'Pricing',
    title: 'Starts at {priceFrom}',
    titleAccent: '{pricePeriod}.',
    sub: 'Per outlet, with unlimited devices and unlimited staff logins. No setup fee, no hardware to buy from us, and no commission on your own orders. What it comes to for you depends on what you actually run, so we quote it in fifteen minutes rather than guess it on a page.',
    quoteCta: 'Get your number',
    exploreCta: 'See what it does first',
  },
  why: {
    title: 'Why we quote it',
    sub: 'A missing price usually means an expensive one, so here is the actual reason.',
    items: WHY_QUOTED.map((w) => ({ title: w.title, line: w.line })),
  },
  tiersIntro: {
    title: 'What separates the tiers',
    sub: 'The number is quoted, but what you would actually be getting is not a secret. Pick the kind of place you run and here is every tier, line by line, read off the same config the product gates on.',
  },
  segments: TIERS.map((s) => ({
    key: s.key,
    label: s.label,
    blurb: s.blurb,
    tiers: [...s.tiers],
    groups: s.groups.map((g) => ({
      title: g.title,
      rows: g.rows.map((r) => ({ label: r.label, cells: [...r.cells] })),
    })),
    note: s.note ?? '',
  })),
  matrixFooter: 'Which tier fits is the thing the call settles — along with the number.',
  everyPlan: {
    title: 'In it at every size',
    sub: 'Whatever your quote comes to, none of this is the upgrade. It is the floor.',
    items: [...IN_EVERY_PLAN],
  },
  faqTitle: 'Questions people actually ask',
  faqs: PRICING_FAQS.map((f) => ({ q: f.q, a: f.a })),
  quote: {
    title: 'Get your number.',
    sub: 'Fifteen minutes on your own menu and your own channels, and you leave with one figure for the year — including when the answer is that you need less than you thought.',
  },
};
```

The `tiersIntro.sub` above is the JSX text in `app/pricing/page.js` with its line breaks and indentation collapsed to single spaces, which is how JSX renders it. Confirm every `TIERS` segment carries only `key`, `label`, `blurb`, `tiers`, `groups`, `note`, each group only `title`, `rows`, each row only `label`, `cells`; if not, stop and report it.

In `website/lib/codeContent.js`, add `import { PRICING_PAGE } from '../data/pages/pricing.js';` and add `'/pricing': PRICING_PAGE,`.

- [ ] **Step 8: The comparison reads its segments from props**

In `website/components/site/PlanMatrix.jsx`:

1. Delete the line `import { TIERS } from '../../data/pricing';`.
2. Change `export default function PlanMatrix() {` to `export default function PlanMatrix({ segments, footer }) {`.
3. Replace every other `TIERS` in the file with `segments` (three places: the `useEffect`'s `.some`, `segment = … .find … ?? … [0]`, and the tab `.map`).
4. Replace the closing paragraph's text `Which tier fits is the thing the call settles — along with the number.` with `{footer}`.

- [ ] **Step 9: The page reads it**

Replace the whole of `website/app/pricing/page.js` with:

```jsx
import SiteNav from '../../components/site/Nav';
import SiteFooter from '../../components/site/Footer';
import StickyDemoBar from '../../components/site/StickyDemoBar';
import MeshBackdrop from '../../components/site/MeshBackdrop';
import Reveal from '../../components/site/Reveal';
import SectionIntro from '../../components/site/SectionIntro';
import GlassPanel from '../../components/site/GlassPanel';
import DemoForm from '../../components/site/DemoForm';
import Faq from '../../components/site/Faq';
import PlanMatrix from '../../components/site/PlanMatrix';
import StructuredData from '../../components/StructuredData';
import { getPage } from '../../lib/content.js';
import { breadcrumbSchema, faqPageSchema } from '../../lib/seo/schema';
import { pageMetadata } from '../../lib/seo/meta.js';

/**
 * Pricing — one number and a conversation.
 *
 * There is no plan table here on purpose; see the note at the top of
 * data/pricing.js. A page that withholds a price has one job the old one did
 * not: say WHY, immediately and without squirming, because a missing number
 * reads as an expensive one. So the reason sits above the fold and the "what
 * you get regardless" list does the work the table used to.
 */
export const generateMetadata = () => pageMetadata('/pricing');

export default function PricingPage() {
  const page = getPage('/pricing');
  const crumbs = breadcrumbSchema([
    { name: 'Home', url: '/' },
    { name: 'Pricing', url: '/pricing' },
  ]);

  return (
    <main className="relative bg-void text-hi">
      <StructuredData data={crumbs} />
      <StructuredData data={faqPageSchema(page.faqs)} />
      <MeshBackdrop />
      <SiteNav />

      <section className="relative z-10 pt-14 pb-12 md:pt-20">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <SectionIntro eyebrow={page.hero.eyebrow} title={page.hero.title} titleAccent={page.hero.titleAccent} sub={page.hero.sub} />
          </Reveal>

          <Reveal delay={120}>
            <div className="mt-9 flex flex-wrap gap-3">
              <a
                href="#quote"
                data-track="pricing_quote"
                className="inline-flex rounded-full bg-gradient-to-b from-white to-[#e8e2ff] px-6 py-3 text-[14px] font-semibold text-[#170d2e] transition-opacity hover:opacity-90"
              >
                {page.hero.quoteCta}
              </a>
              <a
                href="/features/qr-ordering"
                className="inline-flex rounded-full border border-glassline px-6 py-3 text-[14px] font-semibold text-hi transition-colors hover:border-ember/40"
              >
                {page.hero.exploreCta}
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              {page.why.title}
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              {page.why.sub}
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ol className="space-y-6">
              {page.why.items.map((w, i) => (
                <li key={w.title} className="flex gap-4">
                  <span className="mt-0.5 w-5 shrink-0 font-mono text-[12px] tabular-nums text-low">{String(i + 1).padStart(2, '0')}</span>
                  <span>
                    <span className="block text-[14.5px] font-semibold tracking-[-.01em] text-hi">{w.title}</span>
                    <span className="mt-1 block max-w-[54ch] text-[13.5px] leading-relaxed text-mid">{w.line}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1100px,92%)]">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              {page.tiersIntro.title}
            </h2>
            <p className="mt-3 max-w-[62ch] text-[14px] leading-relaxed text-mid">
              {page.tiersIntro.sub}
            </p>
          </Reveal>
          <div className="mt-8"><PlanMatrix segments={page.segments} footer={page.matrixFooter} /></div>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto grid w-[min(1100px,92%)] gap-10 lg:grid-cols-[minmax(0,.8fr)_minmax(0,1.2fr)] lg:gap-16">
          <Reveal>
            <h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">
              {page.everyPlan.title}
            </h2>
            <p className="mt-3 max-w-[42ch] text-[13.5px] leading-relaxed text-mid">
              {page.everyPlan.sub}
            </p>
          </Reveal>
          <Reveal delay={70}>
            <ul className="grid gap-3 sm:grid-cols-2">
              {page.everyPlan.items.map((line) => (
                <li key={line} className="flex gap-2.5 text-[13.5px] leading-relaxed text-mid">
                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="mt-[4px] shrink-0 text-mesh-ember" aria-hidden="true">
                    <path d="M3 8.5l3.2 3.2L13 4.8" />
                  </svg>
                  <span className="min-w-0">{line}</span>
                </li>
              ))}
            </ul>
          </Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-14">
        <div className="mx-auto w-[min(820px,92%)]">
          <Reveal><h2 className="text-[26px] font-semibold leading-[1.12] tracking-[-.032em] text-hi md:text-[32px]">{page.faqTitle}</h2></Reveal>
          <Reveal delay={70}><div className="mt-7"><Faq items={page.faqs} /></div></Reveal>
        </div>
      </section>

      <section id="quote" className="relative z-10 scroll-mt-24 border-t border-glassline py-20">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal>
            <div className="mb-10 text-center">
              <h2 className="text-[30px] font-semibold leading-[1.1] tracking-[-.032em] text-hi md:text-[38px]">{page.quote.title}</h2>
              <p className="mt-4 text-[15px] text-mid">
                {page.quote.sub}
              </p>
            </div>
          </Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="pricing" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="pricing" />
    </main>
  );
}
```

- [ ] **Step 10: Run the suites and lint**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/cms/pure/policy/*.test.js`
Run: `cd website && npm test && npx eslint app/pricing/page.js components/site/PlanMatrix.jsx data/pages/pricing.js data/pricing.js lib/codeContent.js`
Expected: PASS — including the unchanged `pricing.test.js` against `data/pricing.js`, and `schemaData.test.js` running the new Pricing policy over today's copy — and lint clean.

- [ ] **Step 11: The page shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && npm run check:prices && node scripts/cutover-diff.mjs capture $S/t8-after
node scripts/cutover-diff.mjs compare $S/t8-before $S/t8-after --routes /pricing --markup
```

Expected: `check:prices` passes and `no differences` — including the pricing FAQ's JSON-LD and the price in the heading. Record it. Stop the stub.

- [ ] **Step 12: Commit**

```bash
git add server/src/cms/pure/schemas/pricing.js server/src/cms/pure/schemas/index.js server/src/cms/pure/policy/pricing.js server/src/cms/pure/policy/pricing.test.js server/src/cms/pure/policy/index.js website/data/pages/pricing.js website/data/pricing.js website/lib/codeContent.js website/lib/wave1.test.js website/components/site/PlanMatrix.jsx website/app/pricing/page.js
git commit -m "feat(cms): pricing reads its copy through the CMS content path, with its table rules as policy"
```

---

### Task 9: Journeys name their characters

**Files:**
- Create: `website/components/site/Character.jsx`
- Modify: `website/data/journeys.js`, `website/components/site/JourneyRail.jsx`, `website/components/site/JourneySteps.jsx`
- Test: `website/lib/journeys.test.js` (rewrite)

**Interfaces:**
- Produces:
  - `JOURNEYS` in `data/journeys.js` holds plain data: each step is `{ char: 'CharOwner', label, cta?, enter?, cut? }` with the character as a string key (spec, wave 1: "`journeys.js` string keys"), so the file loads in plain Node and its steps can live in the CMS. It no longer imports the character components or exports `CHARACTERS` (nothing reads it).
  - `Character({ name, ...props })` in `components/site/Character.jsx` — renders the character component exported from `characters.jsx` under that name, or nothing for an unknown name.
  - `JourneyRail` and `JourneySteps` render `<Character name={step.char} … />` where they rendered `<step.Char … />`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t9-before
```

- [ ] **Step 2: Rewrite the journeys test against the data itself**

Replace the whole of `website/lib/journeys.test.js` with:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { SHOTS } from '../scripts/capture/shots.js';
import { JOURNEYS } from '../data/journeys.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(readFileSync(join(root, 'public', 'frames', 'manifest.json'), 'utf8'));

// journeys.js names its characters as strings now, so it is plain data that
// node --test can import (it used to import the .jsx characters and had to be
// read as source). The checks are the same: a journey drifting out of step
// with its shots is the failure this guards.

test('every declared journey matches its sequence step for step', () => {
  const sequences = new Set(SHOTS.map((s) => s.id.split('/')[0]));
  for (const id of sequences) {
    const steps = JOURNEYS[id];
    if (!steps) continue; // no journey declared yet — the rail falls back to dots
    const frameCount = Object.keys(manifest.frames).filter((k) => k.startsWith(`${id}/`)).length;
    assert.equal(steps.length, frameCount, `journey "${id}" has ${steps.length} steps but ${frameCount} frames — the rail would fall back to dots`);
  }
});

test('journey steps are fully specified and uniquely labelled', () => {
  for (const [id, steps] of Object.entries(JOURNEYS)) {
    for (const s of steps) {
      assert.equal(typeof s.char, 'string', `${id}: "${s.label}" names its character with something other than a string`);
      assert.ok(s.char.startsWith('Char'), `${id}: "${s.label}" has no character`);
      assert.ok(s.label.length > 0 && s.label.length <= 24, `${id}: label "${s.label}" is too long for the rail`);
    }
    const labels = steps.map((s) => s.label);
    assert.equal(new Set(labels).size, labels.length, `${id} repeats a step label`);
  }
});

test('every character used by a journey is exported by characters.jsx', () => {
  const chars = readFileSync(join(root, 'components', 'site', 'characters.jsx'), 'utf8');
  const exported = new Set([...chars.matchAll(/export function (Char\w+)/g)].map(([, n]) => n));
  for (const [id, steps] of Object.entries(JOURNEYS)) {
    for (const s of steps) assert.ok(exported.has(s.char), `journey "${id}" uses ${s.char}, which characters.jsx does not export`);
  }
});

test('journeys.js is plain data — it imports nothing', () => {
  const source = readFileSync(join(root, 'data', 'journeys.js'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b/m, 'journeys.js imports something again; it has to load in plain Node');
});
```

- [ ] **Step 3: Run it to verify it fails**

Run: `cd website && node --test lib/journeys.test.js`
Expected: FAIL — importing `data/journeys.js` fails, because it imports `.jsx` components.

- [ ] **Step 4: Name the characters as strings**

Replace the whole of `website/data/journeys.js` with:

```js
/**
 * Who is doing what at each step of a frame sequence.
 *
 * Kept out of scripts/capture/shots.js on purpose: which screen to photograph
 * is a capture decision, but who the person is at that moment is a story
 * decision, and the two change for different reasons. Each entry lines up
 * positionally with that sequence's frames — the tests hold them to the same
 * length so a new shot cannot silently lose its character.
 *
 * `char` names a component exported by components/site/characters.jsx and is
 * drawn by components/site/Character.jsx. It is a string, not the component,
 * so this file is plain data: node --test can import it and the homepage's
 * copy of it can live in the CMS.
 */
/**
 * `enter` is how this frame arrives, borrowed from real app navigation rather
 * than from slideshows:
 *   open  — container transform: the card that was tapped grows into the screen
 *   fade  — same screen, content changed underneath you
 *   modal — a sheet presents over what you were looking at
 *   push  — you navigated somewhere else
 * `cta` is the words on the marker before that step fires.
 */
export const JOURNEYS = {
  floor: [
    { char: 'CharOwner', label: 'You see the floor', cta: 'Tap Spot 4' },
    { char: 'CharGuest', label: 'Guest sits down', enter: 'open', cta: 'Add an item' },
    { char: 'CharWaiter', label: 'Order goes in', enter: 'fade', cta: 'Punch it' },
    { char: 'CharCashier', label: 'Bill settled', enter: 'modal', cta: 'Settle & print' },
    { char: 'CharCook', label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  guest: [
    { char: 'CharGuest', label: 'They scan the table code', cta: 'Tap Add' },
    { char: 'CharWaiter', label: 'It suggests the pairing', enter: 'modal', cta: 'Add the special' },
    { char: 'CharGuest', label: 'Their cart, their bill', enter: 'push', cta: 'Place order' },
    { char: 'CharCook', label: 'Straight to the kitchen', enter: 'fade', cta: 'Notify me' },
  ],

  /* No guest screens at all. The delivery menu, cart and confirmation are the
     table-QR ones with a different label, and `guest` above already spends
     four frames on that flow — so this starts after the order has arrived and
     shows only the half that is yours: your lane, your rider, your app. */
  delivery: [
    { char: 'CharOwner', label: 'It lands in your lane', cta: 'Pick a rider' },
    { char: 'CharOwner', label: 'Assigned in one tap', enter: 'fade', cta: 'Send it out' },
    // Sending it out is a real tap with a real consequence, but the
    // consequence shows up on somebody else's phone — so it arrives as a fade,
    // a cut between devices, rather than as a navigation.
    { char: 'CharRider', label: 'Your rider, your app', enter: 'fade', cta: 'Open the run' },
    { char: 'CharRider', label: 'One tap starts it', enter: 'open', cta: 'Picked up' },
  ],

  kiosk: [
    { char: 'CharKiosk', label: 'It waits at the counter', cta: 'Tap to order' },
    { char: 'CharGuest', label: 'They order it themselves', enter: 'open', cta: 'Add Pancakes' },
    { char: 'CharCashier', label: 'It upsells, takes a tip', enter: 'push', cta: 'Checkout' },
    { char: 'CharCook', label: 'Token up, queue gone', enter: 'push', cta: 'Done' },
  ],

  marketing: [
    { char: 'CharOwner', label: 'Today’s move', cta: 'Use this' },
    { char: 'CharGuest', label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { char: 'CharOwner', label: 'Reviews in one place', enter: 'push', cut: true },
  ],

  /* Phone twins of the two desktop sequences. Same story, told on the screens
     the owner dashboard actually renders at that width — a 1600px capture
     scaled into a 360px column is unreadable, and cropping one would be
     showing a piece of a screen while claiming it is the screen. */
  'floor-m': [
    { char: 'CharOwner', label: 'The floor, in hand', cta: 'Tap Spot 21' },
    { char: 'CharGuest', label: 'The menu opens on it', enter: 'open', cta: 'Add Pancakes' },
    { char: 'CharWaiter', label: 'It totals and upsells', enter: 'modal', cta: 'Punch it' },
    { char: 'CharCook', label: 'Kitchen fires', enter: 'push', cta: 'Mark done' },
  ],

  'marketing-m': [
    { char: 'CharOwner', label: 'Today’s move', cta: 'Use this' },
    { char: 'CharGuest', label: 'Your own customers', enter: 'push', cta: 'Write with AI' },
    { char: 'CharOwner', label: 'Reviews in one place', enter: 'push', cut: true },
  ],
};
```

This is today's file with every `Char: CharX` written as `char: 'CharX'`, the `characters` import and the unused `CHARACTERS` export removed. Before replacing, diff the step values against the current file: every `label`, `cta`, `enter` and `cut` must be identical. If `CHARACTERS` is imported anywhere (`grep -rn CHARACTERS app components lib data`), stop and report it.

- [ ] **Step 5: Draw a character by name**

`website/components/site/Character.jsx`:

```jsx
import * as CHARACTERS from './characters';

/**
 * Draws the character that characters.jsx exports under `name` — how a
 * journey step (data/journeys.js), which names its character as a string,
 * gets its drawing. An unknown name draws nothing; the prebuild's integrity
 * check (lib/integrity.js) and lib/journeys.test.js refuse one before it
 * ships.
 */
export default function Character({ name, ...props }) {
  const Drawing = Object.hasOwn(CHARACTERS, name) ? CHARACTERS[name] : null;
  return Drawing ? <Drawing {...props} /> : null;
}
```

In `website/components/site/JourneyRail.jsx` and `website/components/site/JourneySteps.jsx`: add `import Character from './Character';` with the other imports, and change the element `<step.Char` to `<Character name={step.char}` — the rest of each element (its `className` and anything else) stays exactly as it is.

- [ ] **Step 6: Run the suite and lint**

Run: `cd website && npm test && npx eslint data/journeys.js components/site/Character.jsx components/site/JourneyRail.jsx components/site/JourneySteps.jsx`
Expected: PASS — including the unchanged `homepage.test.js`, whose "every sequence has a journey" check reads `journeys.js` as source and still finds each key — and lint clean.

- [ ] **Step 7: The pages show what they showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t9-after
node scripts/cutover-diff.mjs compare $S/t9-before $S/t9-after --routes /,/features/qr-ordering,/features/kitchen-display,/features/inventory,/features/analytics --markup
```

Expected: `no differences` — the homepage's journey rails draw the same characters, and the platform pages (which render frame sequences without journeys) are untouched. Record it. Stop the stub.

- [ ] **Step 8: Commit**

```bash
git add website/data/journeys.js website/components/site/Character.jsx website/components/site/JourneyRail.jsx website/components/site/JourneySteps.jsx website/lib/journeys.test.js
git commit -m "refactor(website): journeys name their characters, so the file is plain data"
```

---

### Task 10: The homepage

**Files:**
- Create: `server/src/cms/pure/schemas/home.js`, `website/data/pages/home.js`
- Modify: `server/src/cms/pure/schemas/index.js`, `website/lib/codeContent.js`, `website/lib/integrity.js`, `website/data/site.js`, `website/app/page.js`, `website/components/site/Hero.jsx`, `website/components/site/Marquee.jsx`, `website/components/site/SegmentCard.jsx`, `website/components/site/FrameSequence.jsx`, `website/lib/homepage.test.js`
- Delete: `website/data/page-faqs.js`
- Test: `website/lib/wave1.test.js` (append), `website/lib/homeIntegrity.test.js` (new)

**Interfaces:**
- Consumes: `JOURNEYS` with string characters (Task 9), `SectionIntro` (unchanged for these sections).
- Produces:
  - Schema `home` (v1, tokens `priceFrom`, `pricePeriod`, `priceLine`, `outletsLive`) — see Step 4. The rail's sections, the brain's twelve skills and each journey are fixed lists; the day, the how-it-works steps, the fork's pains and the FAQ are free lists.
  - `HOME_PAGE`; `CODE_CONTENT['/']`.
  - Components take their copy as props: `Hero({ hero, stats })`, `Marquee({ trustLine })`, `SegmentCard({ title, pains, href, prompt, cta })`, `FrameSequence({ …, journeys })` (a map of sequence id → steps; none passed means plain dots, as the platform pages already get).
  - `INTEGRITY.home` in `lib/integrity.js` — each journey has as many steps as its sequence has captured frames, names only characters `characters.jsx` exports, and every rail section is an id `app/page.js` renders (the spec's "homepage `SECTIONS` ids match rendered sections", plus the frame checks `homepage.test.js` and `journeys.test.js` make).
  - The homepage-only keys of `SITE` (`hero`, `counterFlow`, `guestOrder`, `delivery`, `kiosk`, `brain`, `marketing`, `compare`, `howItWorks`, `fork`) and `data/page-faqs.js` move into `data/pages/home.js` (Decision 1). Keys other pages read stay in `SITE`.

- [ ] **Step 1: Capture the site as it is**

Start the stub CMS (background), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && node scripts/cutover-diff.mjs capture $S/t10-before
```

Also confirm the keys this task moves are read only by `app/page.js` and `components/site/Hero.jsx`:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
grep -rnE "SITE\.(hero|counterFlow|guestOrder|delivery|kiosk|brain|marketing|compare|howItWorks|fork)\b|PAGE_FAQS|page-faqs" app components lib | grep -v "\.test\."
```

Expected: matches only in `app/page.js`, `components/site/Hero.jsx` and a comment in `lib/seo/schema.js`. If anything else reads one, stop and report it.

- [ ] **Step 2: Write the failing tests**

In `website/lib/wave1.test.js`, add `import { JOURNEYS } from '../data/journeys.js';` and append:

```js
describe('/', () => {
  test('carries the rail, the twelve skills, every journey and the FAQ', () => {
    const page = CODE_CONTENT['/'];
    assert.ok(page, '/ has no code content');
    assert.deepEqual(page.sections.map((s) => s.id), ['counter-flow', 'guest-order', 'delivery', 'kiosk', 'brain', 'marketing', 'compare', 'finale']);
    assert.equal(page.brain.skills.length, 12);
    assert.deepEqual(Object.keys(page.journeys), Object.keys(JOURNEYS));
    assert.deepEqual(page.journeys.floor[0], { char: 'CharOwner', label: 'You see the floor', cta: 'Tap Spot 4', enter: null, cut: false });
    assert.equal(page.faqs[0].question, 'What is RestroBomb?');
  });

  test('the price is written as tokens, and resolves to today\'s figure', () => {
    const page = CODE_CONTENT['/'];
    assert.equal(page.pricingAnchor.line, '{priceLine}, quoted per outlet.');
    const resolved = resolveContentTokens(page, tokenValues('/'));
    assert.equal(resolved.pricingAnchor.line, `${PRICE_LINE}, quoted per outlet.`);
    assert.ok(resolved.faqs.some((f) => f.answer.startsWith('It starts at ₹6,500 a year')));
  });
});
```

`website/lib/homeIntegrity.test.js`:

```js
// The homepage's CMS content points at code — captured frames, drawn
// characters, rendered section ids. The prebuild refuses content whose
// pointers no longer land.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { integrityProblems } from './integrity.js';
import { CODE_CONTENT } from './codeContent.js';

const home = () => JSON.parse(JSON.stringify(CODE_CONTENT['/']));
const check = (content) => integrityProblems({ route: '/', schemaKey: 'home', content });

test('today\'s homepage content passes', () => {
  assert.deepEqual(check(home()), []);
});

test('a journey out of step with its frames is caught', () => {
  const content = home();
  content.journeys.floor.pop();
  assert.match(check(content).join('\n'), /journey "floor" has 4 steps but 5 captured frames/);
});

test('a character characters.jsx does not export is caught', () => {
  const content = home();
  content.journeys.kiosk[0].char = 'CharDragon';
  assert.match(check(content).join('\n'), /"CharDragon"/);
});

test('a rail section the page does not render is caught', () => {
  const content = home();
  content.sections[0].id = 'nowhere';
  assert.match(check(content).join('\n'), /#nowhere/);
});
```

- [ ] **Step 3: Run them to verify they fail**

Run: `cd website && node --test lib/wave1.test.js lib/homeIntegrity.test.js`
Expected: FAIL — `/ has no code content`.

- [ ] **Step 4: The schema**

`server/src/cms/pure/schemas/home.js`:

```js
/**
 * The homepage. Structure that points at code is fixed: the section rail
 * (ids the page renders), the brain's twelve skills, and each frame
 * sequence's journey (one step per captured frame, each naming a drawn
 * character). Copy and the lists that are only copy are free.
 */

import { text, textarea, list, group, locked } from '../fields.js';

const intro = () => group({
  eyebrow: text({ max: 80 }),
  title: text({ max: 120 }),
  sub: textarea({ max: 700 }),
  note: text({ max: 40, optional: true }),
});

const journey = () => list({
  fixed: true,
  item: group({
    char: locked(),
    label: text({ max: 24 }),
    cta: text({ max: 40, optional: true }),
    enter: locked(),
    cut: locked(),
  }),
});

const segment = () => group({
  title: text({ max: 80 }),
  pains: list({ min: 1, max: 5, item: text({ max: 120 }) }),
  href: locked(),
});

export default {
  key: 'home',
  version: 1,
  tokens: ['priceFrom', 'pricePeriod', 'priceLine', 'outletsLive'],
  fields: {
    sections: list({ fixed: true, item: group({ id: locked(), label: text({ max: 30 }) }) }),
    hero: group({
      eyebrow: text({ max: 80 }),
      headline: textarea({ max: 120 }),
      headlineAccent: text({ max: 40 }),
      sub: textarea({ max: 300 }),
      ctaPrimary: text({ max: 40 }),
      ctaSecondary: text({ max: 40 }),
      panelTitle: text({ max: 60 }),
      panelTitleHindi: text({ max: 60 }),
      panelSample: text({ max: 60 }),
      panelNote: text({ max: 160 }),
    }),
    trustLine: text({ max: 120 }),
    counterFlow: intro(),
    guestOrder: intro(),
    delivery: intro(),
    kiosk: intro(),
    brain: group({
      eyebrow: text({ max: 80 }),
      title: text({ max: 120 }),
      sub: textarea({ max: 700 }),
      caveat: textarea({ max: 400 }),
      dayTitle: text({ max: 40 }),
      day: list({
        min: 1,
        max: 8,
        item: group({
          time: text({ max: 10 }),
          label: text({ max: 40 }),
          line: textarea({ max: 200 }),
          skill: text({ max: 60 }),
        }),
      }),
      skillsTitle: text({ max: 80 }),
      skillsNote: text({ max: 120 }),
      skills: list({ fixed: true, item: group({ name: text({ max: 40 }), line: text({ max: 160 }) }) }),
      cta: text({ max: 60 }),
    }),
    marketing: intro(),
    compare: group({
      eyebrow: text({ max: 80 }),
      title: text({ max: 120 }),
      sub: textarea({ max: 700 }),
    }),
    howItWorks: group({
      title: text({ max: 80 }),
      steps: list({ min: 1, max: 6, item: group({ title: text({ max: 80 }), desc: textarea({ max: 300 }) }) }),
    }),
    fork: group({
      title: text({ max: 80 }),
      prompt: text({ max: 40 }),
      cta: text({ max: 40 }),
      cafes: segment(),
      restaurants: segment(),
    }),
    pricingAnchor: group({
      line: text({ max: 120 }),
      note: textarea({ max: 300 }),
      pricingCta: text({ max: 40 }),
      demoCta: text({ max: 40 }),
    }),
    finale: group({
      title: text({ max: 80 }),
      sub: text({ max: 200 }),
    }),
    faqs: list({ min: 1, item: group({ question: text({ max: 200 }), answer: textarea({ max: 1500 }) }) }),
    journeys: group({
      floor: journey(),
      guest: journey(),
      delivery: journey(),
      kiosk: journey(),
      marketing: journey(),
      'floor-m': journey(),
      'marketing-m': journey(),
    }),
  },
};
```

In `server/src/cms/pure/schemas/index.js`, add `import home from './home.js';` and add `home,` to `SCHEMAS`.

- [ ] **Step 5: The code content**

Create `website/data/pages/home.js`. Its values are **moved** from `data/site.js` (`SITE.hero`, `.counterFlow`, `.guestOrder`, `.delivery`, `.kiosk`, `.brain`, `.marketing`, `.compare`, `.howItWorks`, `.fork`), from `data/page-faqs.js`, and from strings inline in `app/page.js`, `Hero.jsx` and `SegmentCard.jsx`. The text below is what those places hold today; where anything differs from its source, the source wins — copy it byte for byte (curly quotes and all). Carry over the explanatory comments that sat above the moved `SITE` keys, next to the same keys here.

```js
/**
 * The homepage in the shape of the "home" schema
 * (server/src/cms/pure/schemas/home.js): what getPage('/') serves while the
 * route is on code, and what `seed-site-pages.mjs --wave 1` copies into the
 * CMS. The homepage-only keys that used to live in data/site.js, the homepage
 * FAQ (data/page-faqs.js) and the copy that was inline in app/page.js,
 * Hero.jsx and SegmentCard.jsx live here now.
 *
 * Plain data: it must load in plain Node, so it cannot import data/site.js
 * (which imports JSON). The live numbers — outlets, orders, bills — are not
 * copy and stay generated in data/site.js.
 */

import { JOURNEYS } from '../journeys.js';

/* The rail's labels, and the only list of the page's sections. Every id here
   must be an id rendered by app/page.js — lib/integrity.js and
   lib/homepage.test.js hold them together. */
const sections = [
  { id: 'counter-flow', label: 'At the counter' },
  { id: 'guest-order', label: 'At the table' },
  { id: 'delivery', label: 'Delivery' },
  { id: 'kiosk', label: 'Kiosk' },
  { id: 'brain', label: 'The brain' },
  { id: 'marketing', label: 'Marketing' },
  { id: 'compare', label: 'Compare' },
  { id: 'finale', label: 'Book a demo' },
];

/* A locked value may not be absent (Plan 3, Global Constraints): a step with
   no `enter` or `cut` today carries null / false explicitly, and a step with
   no marker carries ''. FrameSequence reads '' as "no marker". */
const journeys = Object.fromEntries(Object.entries(JOURNEYS).map(([id, steps]) => [
  id,
  steps.map((s) => ({ char: s.char, label: s.label, cta: s.cta ?? '', enter: s.enter ?? null, cut: s.cut ?? false })),
]));

export const HOME_PAGE = {
  sections,
  hero: {
    eyebrow: 'The restaurant brain · 23 skills, always on',
    headline: 'Every other POS\nhands you a report.\nOurs hands you',
    headlineAccent: 'the fix.',
    sub: 'Ranked by the rupees at stake, written the way your manager would say it — with the button that does it already attached.',
    ctaPrimary: 'Book a demo',
    ctaSecondary: 'Watch the brain work',
    panelTitle: 'Aaj kya karna hai',
    panelTitleHindi: 'आज क्या करना है',
    panelSample: 'Sample day · Sip & Kush',
    panelNote: 'Illustrative advice in the brain’s own words. Hover to pause, scroll to step through.',
  },
  trustLine: 'Running live across Mumbai and up the western line',
  counterFlow: {
    eyebrow: 'One order, end to end',
    title: 'Tap a spot. Take the order. Done.',
    sub: 'Real screens from the running product — every pixel captured, none of it drawn.',
    note: 'Demo data',
  },
  guestOrder: {
    eyebrow: 'The order takes itself',
    title: 'The guest orders from their own phone.',
    sub: 'They scan the code on the table. No app to install, no waiter standing there waiting, nothing lost between the table and the kitchen.',
    note: 'Demo data',
  },
  delivery: {
    eyebrow: 'Delivery you own',
    title: 'Your delivery. Your rider. Your margin.',
    sub: 'They order from a link of your own — the same menu as the table QR. Everything after that is yours too: it lands in your delivery lane, you assign your own rider from your phone, and they run it in your app. No marketplace account, no commission on the way through, and the customer stays yours to message.',
    note: 'Demo data',
  },
  kiosk: {
    eyebrow: 'The counter that runs itself',
    title: 'A tablet takes the order while you make it.',
    sub: 'Self-order at the counter — with the upsell, the tip and the token built in. It resets itself between guests and locks behind a PIN so nobody wanders out of it.',
    note: 'Demo data',
  },
  brain: {
    eyebrow: 'The brain',
    title: 'You don’t check on it. It checks in with you.',
    sub: 'Every POS has a reports tab. You open it on the first of the month, if you remember. This one turns up during service, in the order the day happens, with the button already attached — which is the difference between software that has AI in it and software that changes how the day runs.',
    caveat: 'It reads your own data and it does not invent numbers. Low-risk moves it makes itself, on a countdown you can stop. Anything that touches your prices or your menu waits for you.',
    dayTitle: 'A Tuesday.',
    day: [
      { time: '07:40', label: 'Before you open', line: 'It has already read yesterday. One line, ranked by the rupees at stake.', skill: 'Pulse' },
      { time: '12:10', label: 'Mid-service', line: 'Paneer will not last till dinner. One tap puts it on the order.', skill: 'Inventory Alerts' },
      { time: '16:20', label: 'The dead hour', line: 'An offer, written for the regulars who have gone quiet. You approve it from your phone.', skill: 'Offer Engine · Churn' },
      { time: '19:05', label: 'Stock hits zero', line: 'The dish switches itself off — on the QR menu, the kiosk and the counter — before a guest can order it.', skill: 'Auto-86' },
      { time: '22:40', label: 'After close', line: '“Aaj kitna hua?” Asked in your own words, answered off your own numbers.', skill: 'Ask' },
      { time: 'Mon', label: 'Every Monday', line: 'Last week in a paragraph, waiting before you get to the shop.', skill: 'Weekly digest' },
    ],
    skillsTitle: 'Twelve skills running underneath that day',
    skillsNote: 'Each has a screen of its own in the dashboard.',
    skills: [
      { name: 'Ask', line: 'Anything, in your own words. It reads your own data to answer.' },
      { name: 'Pulse', line: 'The day so far, in a sentence — and what to do about it.' },
      { name: 'Menu Doctor', line: 'Which dishes earn, which just take up space on the menu.' },
      { name: 'Offer Engine', line: 'The offer worth running in a dead hour — and who to send it to.' },
      { name: 'Inventory Alerts', line: 'What runs out before service does.' },
      { name: 'Churn', line: 'The regulars who quietly stopped coming.' },
      { name: 'Prep Predictor', line: 'How much to prep today, from how the last four weeks went.' },
      { name: 'Bottlenecks', line: 'Where the kitchen loses its minutes.' },
      { name: 'Pricing', line: 'What a dish should cost, given what it costs you.' },
      { name: 'Staff Insights', line: 'Who is carrying the shift, and who is not.' },
      { name: 'Complaint Patterns', line: 'The same complaint, for the third time this week.' },
      { name: 'Revenue Forecast', line: 'Where this week ends if nothing changes.' },
    ],
    cta: 'See how the brain works',
  },
  marketing: {
    eyebrow: 'It doesn’t stop at the bill',
    title: 'The part a billing machine doesn’t do.',
    sub: 'Reviews, WhatsApp and your own customer list — the marketing you keep meaning to get to. Every morning it hands you the one thing worth doing today, already written.',
    note: 'Demo data',
  },
  compare: {
    eyebrow: 'Before you sign anything',
    title: 'Compare the list, not the pitch.',
    sub: 'Everything above this line is one system on one plan. We have not filled in anyone else’s column for them — take these ten questions to whoever you are paying now, and to us, and see which answers need a follow-up call.',
  },
  howItWorks: {
    title: 'Switching is the easy part',
    steps: [
      { title: 'We set you up in a day', desc: 'Menu, QR codes, printers, staff logins — our team does it with you.' },
      { title: 'Staff learns it in an hour', desc: 'If they can use WhatsApp, they can use RestroBomb.' },
      { title: 'Run it your way', desc: 'Voice, touch, or QR — every order lands in one system, one report.' },
    ],
  },
  fork: {
    title: 'Built different for cafes and dine-ins',
    prompt: 'Sound familiar?',
    cta: 'See how it works',
    cafes: {
      title: 'I run a cafe / QSR / tea shop',
      pains: ['Queue billing is slow at rush hour', 'No idea what today actually made', 'Customers never come back'],
      href: '/for/cafes',
    },
    restaurants: {
      title: 'I run a dine-in restaurant',
      pains: ['Wrong orders reach the kitchen', 'Waiters run back and forth all night', 'Dishes sell after the stock is gone'],
      href: '/for/restaurants',
    },
  },
  /* One figure and a conversation — see the note at the top of
     data/pricing.js. The price is a token so it can never go stale here. */
  pricingAnchor: {
    line: '{priceLine}, quoted per outlet.',
    note: 'Unlimited devices and staff. No setup fee, no commission. Your exact number takes fifteen minutes.',
    pricingCta: 'What it costs',
    demoCta: 'Book a demo',
  },
  finale: {
    title: 'Book a 15-minute demo.',
    sub: 'We’ll take an order by voice while you watch.',
  },
  /* Rewritten to the site's rules (see the history that was at the top of
     data/page-faqs.js): what we do, checkable, and nothing said on anybody
     else's behalf. */
  faqs: [
    { question: 'What is RestroBomb?', answer: 'One system for running a restaurant: billing at the counter, the guest ordering from their own phone, the kitchen display, your own delivery, a self-order kiosk, inventory, analytics and an AI brain. It runs in a browser on hardware you already own.' },
    { question: 'How is it different from what we use now?', answer: 'Mostly that it is one product rather than a base system with the useful parts sold as modules, and that the software turns up during service instead of in a report at month end. We have a page for each of the systems people ask us about, listing what we do and the questions worth putting to them — we do not fill in a column on anybody else’s behalf.' },
    { question: 'Do my customers need to download an app?', answer: 'No. They scan the code on the table and your menu opens in whatever browser their phone already has — a two-year-old Android as readily as a new iPhone.' },
    { question: 'How long does setup take?', answer: 'A cafe with a short menu is usually taking real orders the same afternoon. A larger kitchen with a long menu, variants and printers to pair takes a day. The slow part is reading your menu back to you line by line, and that is worth doing slowly.' },
    { question: 'What happens if the internet goes down?', answer: 'The kitchen board keeps showing what it already has and syncs when the connection returns, and orders your staff punch in are queued rather than lost. A guest with no signal cannot place a new order from their own phone — that is when your staff punch it in for them.' },
    { question: 'Does it handle Swiggy and Zomato orders?', answer: 'They can land in the same order list and the same kitchen board as everything else, so your staff work one queue instead of three tablets. That runs through a connector on the counter PC and is switched on per outlet, so it is worth a conversation about your setup.' },
    { question: 'How much does it cost?', answer: 'It starts at {priceFrom} {pricePeriod} and is quoted per outlet against what you actually run — unlimited devices, unlimited staff logins, no setup fee and no per-order commission. Fifteen minutes and you leave with one figure for the year.' },
    { question: 'Can we print bills and kitchen tickets?', answer: 'Yes. Thermal printers over Bluetooth or your network, through a print agent that runs on a Windows PC or an Android device. If you already have a printer it very likely works.' },
  ],
  journeys,
};
```

Then:

1. Delete the keys `hero`, `counterFlow`, `guestOrder`, `delivery`, `kiosk`, `brain`, `marketing`, `compare`, `howItWorks` and `fork` — and the comments that belong to them — from `SITE` in `website/data/site.js`. Leave every other key.
2. Delete `website/data/page-faqs.js`.
3. In `website/lib/codeContent.js`, add `import { HOME_PAGE } from '../data/pages/home.js';` and add `'/': HOME_PAGE,`.

- [ ] **Step 6: The homepage integrity check**

Replace the whole of `website/lib/integrity.js` with:

```js
/**
 * Code-integrity checks on CMS content, run by scripts/fetch-cms-snapshot.mjs.
 * Not editorial rules: they check that a value still points at something the
 * code has — a frame in public/frames/manifest.json, a drawn character, an id
 * the page renders. Those values are locked in the CMS, so these can only
 * break through a code change, which is why they live on the website side
 * (spec, "Content policy").
 *
 * Keyed by schemaKey. A check is (content, { route }) → string[]. They read
 * the website's own files relative to the working directory, which is
 * website/ for both the prebuild and npm test.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const read = (...parts) => readFileSync(join(process.cwd(), ...parts), 'utf8');

/** The homepage: journeys against captured frames and drawn characters; the rail against rendered ids. */
function homeIntegrity(content) {
  const manifest = JSON.parse(read('public', 'frames', 'manifest.json'));
  const characters = new Set([...read('components', 'site', 'characters.jsx').matchAll(/export function (Char\w+)/g)].map(([, n]) => n));
  const rendered = new Set([...read('app', 'page.js').matchAll(/\bid="([a-z-]+)"/g)].map(([, id]) => id));
  const problems = [];

  for (const [sequence, steps] of Object.entries(content.journeys || {})) {
    const frames = Object.keys(manifest.frames).filter((k) => k.startsWith(`${sequence}/`)).length;
    if (steps.length !== frames) problems.push(`journey "${sequence}" has ${steps.length} steps but ${frames} captured frames`);
    for (const step of steps) {
      if (!characters.has(step.char)) problems.push(`journey "${sequence}" names character "${step.char}", which characters.jsx does not export`);
    }
  }
  for (const section of content.sections || []) {
    if (!rendered.has(section.id)) problems.push(`the section rail links to #${section.id}, which the homepage does not render`);
  }
  return problems;
}

export const INTEGRITY = {
  home: homeIntegrity,
};

export function integrityProblems({ route, schemaKey, content }, checks = INTEGRITY) {
  const check = Object.hasOwn(checks, schemaKey) ? checks[schemaKey] : null;
  return check ? check(content, { route }) : [];
}
```

- [ ] **Step 7: The components take their copy as props**

`website/components/site/Hero.jsx` — replace the whole file with:

```jsx
import Button from './Button';
import AdvisorEscalator from './AdvisorEscalator';
import { BrainChip } from './StatusChips';
import { IconArrowRight } from './icons';

/** The homepage hero. Its copy is the page's CMS content (`hero`); the live numbers stay generated. */
export default function Hero({ hero, stats }) {
  return (
    <section className="relative overflow-hidden pb-20 pt-10 md:pb-28">
      <div className="relative z-10 mx-auto grid w-[min(1240px,93%)] items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <p className="text-[12px] uppercase tracking-[.17em] text-low">{hero.eyebrow}</p>

          <h1 className="mt-5 whitespace-pre-line text-[42px] font-semibold leading-[1.01] tracking-[-.042em] md:text-[66px]">
            <span className="bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent">
              {hero.headline}
            </span>{' '}
            <span className="inline-block whitespace-nowrap bg-[linear-gradient(110deg,#FBF4E2,#F0A64A_38%,#D35224)] bg-clip-text text-transparent">
              {hero.headlineAccent}
            </span>
          </h1>

          <p className="mt-6 max-w-[450px] text-base leading-[1.62] text-mid">{hero.sub}</p>

          <div className="mt-8 flex flex-wrap items-center gap-3.5">
            <Button href="/book-demo" track="home_hero">
              {hero.ctaPrimary}
              <IconArrowRight width={17} height={17} />
            </Button>
            {/* #brain, not #features: the button says "watch the brain work",
                and the feature-slider section it used to point at is gone. */}
            <Button href="#brain" variant="ghost" track="home_hero_how">{hero.ctaSecondary}</Button>
          </div>

          {/* A <dl> group may contain only <dt> then <dd> — a trailing <p> is invalid
              markup, and a visible label beside an sr-only <dt> makes screen readers
              announce it twice. So the label IS the <dt>, and flex-col-reverse puts the
              number on top visually while keeping <dt> first in the DOM. */}
          <dl className="mt-11 flex flex-wrap gap-9">
            {stats.map((s) => (
              <div key={s.label} className="flex flex-col-reverse">
                <dt className="mt-1 text-[11.5px] text-low">{s.label}</dt>
                <dd className="text-[30px] font-semibold tracking-[-.03em] tabular-nums text-hi">
                  {s.value.toLocaleString('en-IN')}{s.suffix}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div>
          <div className="relative z-10 mb-8 flex items-baseline justify-between px-1">
            <h2 className="text-[15.5px] font-semibold tracking-[-.012em]">
              {hero.panelTitle}
              <span lang="hi" className="ml-2.5 font-deva text-[17px] font-normal text-mid">{hero.panelTitleHindi}</span>
            </h2>
            <span className="text-[11.5px] text-low">{hero.panelSample}</span>
          </div>
          <AdvisorEscalator />
          <p className="mt-3 px-1 text-[11px] text-low">
            {hero.panelNote}
          </p>
        </div>
      </div>

      <div className="relative z-10 mx-auto mt-10 w-[min(1240px,93%)] lg:hidden">
        <BrainChip />
      </div>
    </section>
  );
}
```

`website/components/site/Marquee.jsx` — change `export default function Marquee() {` to `export default function Marquee({ trustLine }) {` and replace `{SITE.trustLine}` with `{trustLine}`. It still reads `SITE.customers` (generated).

`website/components/site/SegmentCard.jsx` — change the signature to `export default function SegmentCard({ title, pains, href, prompt, cta }) {`, replace the text `Sound familiar?` with `{prompt}`, and replace the text `See how it works` (the line before `<IconArrowRight`) with `{cta}`.

`website/components/site/FrameSequence.jsx`:
1. Delete the line `import { JOURNEYS } from '../../data/journeys';`.
2. Add `journeys` to the component's destructured props.
3. Replace `const declared = JOURNEYS[activeSequence];` with `const declared = journeys?.[activeSequence];`.
4. Replace `cta={journey?.[step]?.cta}` with `cta={journey?.[step]?.cta || undefined}` — CMS content writes a missing marker as `''`.
5. In the component's doc comment, add: `` `journeys` (sequence id → steps) comes from the page's content; without it every sequence gets plain step dots, as the platform pages do. ``

- [ ] **Step 8: The page reads it**

Replace the whole of `website/app/page.js` with:

```jsx
import { SITE } from '../data/site';
import SiteNav from '../components/site/Nav';
import SiteFooter from '../components/site/Footer';
import StickyDemoBar from '../components/site/StickyDemoBar';
import MeshBackdrop from '../components/site/MeshBackdrop';
import Hero from '../components/site/Hero';
import Marquee from '../components/site/Marquee';
import Reveal from '../components/site/Reveal';
import SectionHeading from '../components/site/SectionHeading';
import SectionIntro from '../components/site/SectionIntro';
import Button from '../components/site/Button';
import StatCounter from '../components/site/StatCounter';
import SegmentCard from '../components/site/SegmentCard';
import DemoForm from '../components/site/DemoForm';
import GlassPanel from '../components/site/GlassPanel';
import FrameSequence from '../components/site/FrameSequence';
import BrainDay from '../components/site/BrainDay';
import CompetitorPeek from '../components/site/CompetitorPeek';
import SectionRail from '../components/site/SectionRail';
import StructuredData from '../components/StructuredData';
import { organizationSchema, websiteSchema, softwareApplicationSchema, breadcrumbSchema, faqPageSchema } from '../lib/seo/schema';
import { getPage } from '../lib/content.js';
import { pageMetadata } from '../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/');

const homeBreadcrumbs = breadcrumbSchema([{ name: 'Home', url: '/' }]);

export default function Home() {
  // The copy is the page's CMS content (data/pages/home.js while on code).
  // Every id the section rail links to is rendered below — lib/integrity.js
  // and lib/homepage.test.js hold them together.
  const home = getPage('/');
  const homeFaqSchema = home.faqs.length > 0 ? faqPageSchema(home.faqs) : null;

  return (
    /* No `overflow-hidden` here. `<main>` sits between the document scroller and
       the sticky header, and any ancestor with a non-visible overflow becomes the
       sticky element's containing scroller — which never scrolls, so the nav stops
       pinning and scrolls away with the page. Measured: header top -1500 after a
       1500px scroll with overflow:hidden, 0 with overflow:visible. globals.css
       carries the same warning about <body>. Clip on the child that overflows —
       Hero and the escalator already do. */
    <main className="relative bg-void text-hi">
      <StructuredData data={organizationSchema()} />
      <StructuredData data={websiteSchema()} />
      <StructuredData data={softwareApplicationSchema()} />
      <StructuredData data={homeBreadcrumbs} />
      {homeFaqSchema && <StructuredData data={homeFaqSchema} />}

      <MeshBackdrop />
      <SiteNav />
      <SectionRail items={home.sections} />
      <Hero hero={home.hero} stats={SITE.stats} />

      {/* The numbers moved up here rather than out. They used to sit in their
          own band two thirds down the page — the trough NN/g's eyetracking
          puts at a quarter of the attention — and the hero, contrary to what
          the design assumed, never carried them. Proof belongs next to the
          claim it supports. */}
      <section className="relative z-10 border-y border-glassline py-12">
        <div className="mx-auto w-[min(1240px,93%)]">
          <Marquee trustLine={home.trustLine} />
          <div className="mt-9 grid grid-cols-3 gap-3 border-t border-glassline pt-9 sm:gap-6">
            {SITE.stats.map((s) => (<Reveal key={s.label} className="min-w-0"><StatCounter {...s} /></Reveal>))}
          </div>
        </div>
      </section>

      {/* Sections 2-5 are one run: the four ways an order arrives. Counter,
          the guest's own phone, your delivery, the kiosk. Each is a screenful,
          each is real captures, and together they replace the six-tab feature
          slider that used to argue the same thing with drawn panels. */}
      <section id="counter-flow" className="relative z-10 scroll-mt-28 py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro {...home.counterFlow} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="floor" mobileSequence="floor-m" journeys={home.journeys} className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="guest-order" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="guest" shape="phone" journeys={home.journeys} intro={<SectionIntro {...home.guestOrder} />} />
          </Reveal>
        </div>
      </section>

      <section id="delivery" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            {/* Mirrored: the frame sits left here and right in the sections
                either side of it, so the three portrait sections alternate
                instead of reading as one long column. */}
            <FrameSequence sequence="delivery" shape="phone" mirror journeys={home.journeys} intro={<SectionIntro {...home.delivery} />} />
          </Reveal>
        </div>
      </section>

      <section id="kiosk" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal>
            <FrameSequence sequence="kiosk" shape="tablet" journeys={home.journeys} intro={<SectionIntro {...home.kiosk} />} />
          </Reveal>
        </div>
      </section>

      <section id="brain" className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1040px,92%)]">
          {/* No screenshot here on purpose. These panels only fill with
              anything worth photographing when they are pointed at a real
              restaurant's data and a live model key, and a mocked-up
              dashboard would be exactly the invented UI this page forbids.
              The argument is made in words; the frames above prove the
              product the words belong to. */}
          <div className="grid gap-10 lg:grid-cols-[minmax(0,.92fr)_minmax(0,1.08fr)] lg:gap-16">
            <Reveal>
              <SectionIntro eyebrow={home.brain.eyebrow} title={home.brain.title} sub={home.brain.sub} />
              <p className="mt-4 max-w-[600px] text-[13px] leading-relaxed text-low">{home.brain.caveat}</p>
            </Reveal>
            {/* The day sits beside the argument rather than under it: the
                claim and its evidence should be readable in one glance. */}
            <Reveal delay={80}>
              <h3 className="font-mono text-[11px] uppercase tracking-[.16em] text-low">{home.brain.dayTitle}</h3>
              <BrainDay moments={home.brain.day} />
            </Reveal>
          </div>
          <Reveal delay={120}>
            <div className="mt-10 border-t border-glassline pt-6">
              <h3 className="text-[13px] font-semibold tracking-[-.01em] text-hi">
                {home.brain.skillsTitle}
                <span className="ml-2 font-normal text-low">{home.brain.skillsNote}</span>
              </h3>
              <p className="mt-2.5 max-w-[860px] text-[13.5px] leading-relaxed text-mid">
                {home.brain.skills.map((s, i) => (
                  <span key={s.name}>
                    {i > 0 && <span className="text-low"> · </span>}
                    {s.name}
                  </span>
                ))}
              </p>
            </div>
          </Reveal>
          <Reveal delay={140}>
            <div className="mt-8">
              <Button href="/features/ai-engine" variant="ghost" track="home_brain">{home.brain.cta}</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="marketing" className="relative z-10 scroll-mt-28 border-t border-glassline py-12">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro {...home.marketing} /></Reveal>
          <Reveal delay={80}><FrameSequence sequence="marketing" mobileSequence="marketing-m" journeys={home.journeys} className="mt-7" /></Reveal>
        </div>
      </section>

      <section id="compare" className="relative z-10 scroll-mt-28 border-t border-glassline py-14">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionIntro eyebrow={home.compare.eyebrow} title={home.compare.title} sub={home.compare.sub} /></Reveal>
          <Reveal delay={80}><div className="mt-8"><CompetitorPeek /></div></Reveal>
        </div>
      </section>

      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionHeading title={home.howItWorks.title} align="left" /></Reveal>
          <div className="grid gap-10 md:grid-cols-3">
            {home.howItWorks.steps.map((s, i) => (
              <Reveal key={s.title} delay={i * 120}>
                <div>
                  <span className="glass flex h-11 w-11 items-center justify-center rounded-full text-lg font-semibold">{i + 1}</span>
                  <h3 className="mt-5 text-xl font-semibold tracking-[-.02em] text-hi">{s.title}</h3>
                  <p className="mt-2 text-mid">{s.desc}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* The fork stays. Cutting it was tempting — the sections above already
          segment by channel — but it is the homepage's only doorway to
          /for/cafes and /for/restaurants, which are live and converted, and
          Wave 1 already shipped one whole class of orphaned-route bug. */}
      <section className="relative z-10 border-t border-glassline py-20">
        <div className="mx-auto w-[min(1040px,92%)]">
          <Reveal><SectionHeading title={home.fork.title} align="left" /></Reveal>
          <div className="grid gap-6 md:grid-cols-2">
            <Reveal><SegmentCard {...home.fork.cafes} prompt={home.fork.prompt} cta={home.fork.cta} /></Reveal>
            <Reveal delay={120}><SegmentCard {...home.fork.restaurants} prompt={home.fork.prompt} cta={home.fork.cta} /></Reveal>
          </div>
        </div>
      </section>

      <section className="relative z-10 py-20 text-center">
        <div className="mx-auto w-[min(760px,93%)]">
          <Reveal>
            <p className="text-3xl font-semibold tracking-[-.03em] text-hi md:text-4xl">{home.pricingAnchor.line}</p>
            <p className="mt-3 text-mid">{home.pricingAnchor.note}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Button href="/pricing" variant="ghost" track="home_pricing_anchor">{home.pricingAnchor.pricingCta}</Button>
              <Button href="/book-demo" track="home_pricing_anchor_demo">{home.pricingAnchor.demoCta}</Button>
            </div>
          </Reveal>
        </div>
      </section>

      <section id="finale" className="relative z-10 scroll-mt-24 border-t border-glassline py-24">
        <div className="mx-auto w-[min(680px,93%)]">
          <Reveal><SectionHeading title={home.finale.title} sub={home.finale.sub} /></Reveal>
          <GlassPanel className="p-6 md:p-8"><DemoForm sourcePage="home_finale" /></GlassPanel>
        </div>
      </section>

      <SiteFooter />
      <StickyDemoBar sourcePage="home" />
    </main>
  );
}
```

Every `<FrameSequence` keeps `sequence="…"` as its first attribute — `homepage.test.js` finds the rendered sequences by that pattern.

- [ ] **Step 9: Point the homepage tests at the content**

In `website/lib/homepage.test.js`:

1. Add `import { HOME_PAGE } from '../data/pages/home.js';` under the existing imports, and add `const home = readFileSync(join(root, 'data', 'pages', 'home.js'), 'utf8');` under `const site = …`.
2. Replace the test `'every section the rail lists is a section the page renders'` with:

```js
test('every section the rail lists is a section the page renders', () => {
  const ids = new Set([...page.matchAll(/\bid="([a-z-]+)"/g)].map(([, id]) => id));
  const listed = HOME_PAGE.sections.map((s) => s.id);
  assert.ok(listed.length > 0, 'the section list is gone');
  for (const id of listed) {
    assert.ok(ids.has(id), `the rail links to #${id}, which no section renders`);
  }
});
```

3. Replace the test `'the brain section names twelve skills, each with a line'` with:

```js
test('the brain section names twelve skills, each with a line', () => {
  const skills = HOME_PAGE.brain.skills;
  assert.equal(skills.length, 12, `expected twelve skills, found ${skills.length}`);
  for (const s of skills) assert.ok(s.name && s.line, `skill "${s.name}" has no line`);
  const names = skills.map((s) => s.name);
  assert.equal(new Set(names).size, names.length, 'a skill is listed twice');
});
```

4. In `'no plan price undercuts the real floor'`, run the same two assertions over `home` (comment-stripped the same way) as well as `site`.
5. In `'nothing references the deleted PII screenshot directories'`, change `for (const src of [page, site])` to `for (const src of [page, site, home])`.

- [ ] **Step 10: Run the suites and lint**

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/cms/pure/policy/*.test.js`
Run: `cd website && npm test && npx eslint app/page.js components/site/Hero.jsx components/site/Marquee.jsx components/site/SegmentCard.jsx components/site/FrameSequence.jsx data/pages/home.js data/site.js lib/codeContent.js lib/integrity.js`
Expected: PASS — `wave1.test.js`, `homeIntegrity.test.js`, `homepage.test.js`, `journeys.test.js`, `pricing.test.js` (its source sweep now covers `data/pages/home.js`, whose price is a token), and `schemaData.test.js` over the homepage — and lint clean.

- [ ] **Step 11: The homepage shows what it showed**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
S=/private/tmp/claude-501/-Users-swatitiwari-Desktop-restrobomb/4ef17600-b5e2-43f6-8e3c-0ed4bcfe5c14/scratchpad
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && npm run check:prices && node scripts/cutover-diff.mjs capture $S/t10-after
node scripts/cutover-diff.mjs compare $S/t10-before $S/t10-after --routes /,/for/cafes,/for/restaurants,/book-demo --markup
```

Expected: `check:prices` passes and `no differences` — the homepage, including its FAQ JSON-LD, and the segment pages and book-demo, which still read the `SITE` keys that stayed. Record it. Stop the stub.

- [ ] **Step 12: Commit**

```bash
git add server/src/cms/pure/schemas/home.js server/src/cms/pure/schemas/index.js website/data/pages/home.js website/data/site.js website/data/page-faqs.js website/lib/codeContent.js website/lib/integrity.js website/lib/wave1.test.js website/lib/homeIntegrity.test.js website/lib/homepage.test.js website/app/page.js website/components/site/Hero.jsx website/components/site/Marquee.jsx website/components/site/SegmentCard.jsx website/components/site/FrameSequence.jsx
git commit -m "feat(cms): the homepage reads its copy through the CMS content path"
```

---

### Task 11: Seeding a wave

**Files:**
- Modify: `website/scripts/seed-site-pages.mjs`
- Test: `website/lib/seedSitePages.test.js` (append)

**Interfaces:**
- Consumes: `CODE_CONTENT` (Tasks 3–10), `SCHEMAS`, `checkPage`.
- Produces:
  - `waveSeedOps({ wave, routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS }) → { ops, problems }` — one `updateOne` per route in the wave: filter `{ route, 'live.content': null }` (so content already in the CMS is never overwritten — spec, "Cutover", step 2), `$set` `live.content` (a JSON copy of the code content, tokens unresolved) and `live.schemaVersion`. `problems` names every route with no code content, no schema, or content that fails `checkPage(…, 'policy')`, and a wave with no routes. Any problem refuses the whole wave.
  - CLI: `node scripts/seed-site-pages.mjs --wave <n> [--dry-run]` beside the existing `--seo [--dry-run]`. A real run refuses when a wave route has no `SitePage` yet (run `--seo` first), then reports how many pages it wrote and how many already had content.

- [ ] **Step 1: Write the failing tests**

In `website/lib/seedSitePages.test.js`, change the seed import to `import { seoSeedOps, seoFromDefaults, waveSeedOps } from '../scripts/seed-site-pages.mjs';`, add `import { describe } from 'node:test';` if `describe` is not already imported, add `import { text } from '../../server/src/cms/pure/fields.js';`, and append:

```js
describe('waveSeedOps', () => {
  const FAQ = { key: 'faq', version: 3, tokens: [], fields: { title: text({ max: 20 }) } };
  const routes = [
    { route: '/faq', schemaKey: 'faq', wave: 1 },
    { route: '/later', schemaKey: 'faq', wave: 2 },
  ];

  test('writes each wave route\'s content only where the CMS has none yet', () => {
    const { ops, problems } = waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'Questions' } }, schemas: { faq: FAQ } });
    assert.deepEqual(problems, []);
    assert.deepEqual(ops, [{
      updateOne: {
        filter: { route: '/faq', 'live.content': null },
        update: { $set: { 'live.content': { title: 'Questions' }, 'live.schemaVersion': 3 } },
      },
    }]);
  });

  test('content that does not fit, missing content, a missing schema or an empty wave refuses it', () => {
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'x'.repeat(21) } }, schemas: { faq: FAQ } }).problems.join('\n'), /\/faq: title is 21 characters/);
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: {}, schemas: { faq: FAQ } }).problems.join('\n'), /\/faq: lib\/codeContent\.js has no content/);
    assert.match(waveSeedOps({ wave: 1, routes, codeContent: { '/faq': { title: 'Q' } }, schemas: {} }).problems.join('\n'), /no "faq" schema/);
    assert.match(waveSeedOps({ wave: 9, routes, codeContent: {}, schemas: {} }).problems.join('\n'), /no routes are in wave 9/);
  });

  test('wave 1 as built: all eight pages fit their schemas and meet policy', () => {
    const { ops, problems } = waveSeedOps({ wave: 1 });
    assert.deepEqual(problems, []);
    assert.deepEqual(ops.map((o) => o.updateOne.filter.route).sort(), ['/', '/blog', '/book-demo', '/faq', '/glossary', '/pricing', '/privacy', '/terms']);
  });
});
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd website && node --test lib/seedSitePages.test.js`
Expected: FAIL — `waveSeedOps` is not exported.

- [ ] **Step 3: Implement**

In `website/scripts/seed-site-pages.mjs`, add under the existing imports:

```js
import { SCHEMAS } from '../../server/src/cms/pure/schemas/index.js';
import { checkPage } from '../../server/src/cms/pure/pageCheck.js';
import { CODE_CONTENT } from '../lib/codeContent.js';
```

change the usage line in the file's doc comment to

```
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --seo [--dry-run]
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --wave <n> [--dry-run]
```

add after `seoSeedOps`:

```js
/**
 * A cutover wave's content (spec, "Cutover", step 2): each of the wave's
 * routes gets its code content written into live.content — only where
 * live.content is still unset, so an edit already made in the CMS is never
 * overwritten. Tokens stay unresolved; the build resolves them. Any page whose
 * content does not fit its schema or meet policy refuses the whole wave.
 */
export function waveSeedOps({ wave, routes = SITE_ROUTES, codeContent = CODE_CONTENT, schemas = SCHEMAS }) {
  const problems = [];
  const ops = [];
  const inWave = routes.filter((r) => r.wave === wave);
  if (inWave.length === 0) problems.push(`no routes are in wave ${wave}`);

  for (const r of inWave) {
    if (!Object.hasOwn(codeContent, r.route)) {
      problems.push(`${r.route}: lib/codeContent.js has no content for it`);
      continue;
    }
    const schema = Object.hasOwn(schemas, r.schemaKey) ? schemas[r.schemaKey] : null;
    if (!schema) {
      problems.push(`${r.route}: there is no "${r.schemaKey}" schema`);
      continue;
    }
    const content = JSON.parse(JSON.stringify(codeContent[r.route]));
    for (const e of checkPage({ route: r.route, schema, content, live: content, level: 'policy' }).errors) {
      problems.push(`${r.route}: ${e.message}`);
    }
    ops.push({
      updateOne: {
        filter: { route: r.route, 'live.content': null },
        update: { $set: { 'live.content': content, 'live.schemaVersion': schema.version } },
      },
    });
  }
  return { ops, problems };
}
```

and replace the whole `main` function with:

```js
const USAGE = 'usage: node scripts/seed-site-pages.mjs --seo [--dry-run] | --wave <n> [--dry-run]';

async function withSitePages(fn) {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI must be set');
  const client = new MongoClient(uri);
  try {
    await client.connect();
    return await fn(client.db().collection('sitepages'));
  } finally {
    await client.close();
  }
}

async function main(argv) {
  const dryRun = argv.includes('--dry-run');

  if (argv.includes('--seo')) {
    const ops = seoSeedOps();
    if (dryRun) {
      console.log(`[seed] would run ${ops.length} operations over ${SITE_ROUTES.length} routes`);
      return;
    }
    await withSitePages(async (pages) => {
      const result = await pages.bulkWrite(ops, { ordered: true });
      console.log(`[seed] upserted ${result.upsertedCount}, updated ${result.modifiedCount}`);
    });
    return;
  }

  const waveAt = argv.indexOf('--wave');
  if (waveAt !== -1) {
    const wave = Number(argv[waveAt + 1]);
    if (!Number.isInteger(wave)) {
      console.error(USAGE);
      process.exit(2);
    }
    const { ops, problems } = waveSeedOps({ wave });
    if (problems.length) throw new Error(`wave ${wave} cannot be seeded:\n  - ${problems.join('\n  - ')}`);
    const routes = ops.map((o) => o.updateOne.filter.route);
    if (dryRun) {
      console.log(`[seed] wave ${wave}: would write content for ${routes.length} page(s): ${routes.join(', ')}`);
      return;
    }
    await withSitePages(async (pages) => {
      const existing = await pages.countDocuments({ route: { $in: routes } });
      if (existing !== routes.length) {
        throw new Error(`only ${existing} of wave ${wave}'s ${routes.length} pages exist in the CMS — run --seo first`);
      }
      const result = await pages.bulkWrite(ops, { ordered: true });
      console.log(`[seed] wave ${wave}: wrote content for ${result.modifiedCount} page(s); ${routes.length - result.modifiedCount} already had content in the CMS and were left alone`);
    });
    return;
  }

  console.error(USAGE);
  process.exit(2);
}
```

- [ ] **Step 4: Run the tests and a dry run**

Run: `cd website && node --test lib/seedSitePages.test.js && node scripts/seed-site-pages.mjs --wave 1 --dry-run && node scripts/seed-site-pages.mjs --seo --dry-run`
Expected: PASS; `[seed] wave 1: would write content for 8 page(s): …`; the `--seo` dry run prints as before. Never run it without `--dry-run`: it writes to whatever `MONGODB_URI` points at.

- [ ] **Step 5: Commit**

```bash
git add website/scripts/seed-site-pages.mjs website/lib/seedSitePages.test.js
git commit -m "feat(cms): seed a cutover wave's content, never over an edit already made"
```

---

### Task 12: The page list shows SEO and content states apart

**Files:**
- Modify: `server/src/controllers/sitePages.controller.js`, `client/src/pages/superadmin/StaticPagesPage.jsx`
- Test: `server/src/controllers/sitePages.controller.test.js`, `client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx` (append / adjust)

**Interfaces:**
- Produces:
  - `GET /superadmin/cms/pages` rows gain `seoState` and `contentState`, each `'live' | 'draft' | 'in_review'`: with no draft both are `'live'`; with a draft, each part whose draft differs from live takes the draft's status, and each part that matches live stays `'live'` (spec, "StaticPagesPage": "SEO state and content state").
  - `StaticPagesPage` shows an "SEO" chip (not for `@shared`, which has no SEO) and a "Content" chip per row instead of the single status chip.

- [ ] **Step 1: Write the failing tests**

Append inside `describe('sitePages.controller', ...)` in `server/src/controllers/sitePages.controller.test.js`:

```js
  test('GET /pages reports SEO and content states separately', async () => {
    const id = await faqId();
    await SitePage.updateOne({ _id: id }, {
      $set: {
        live: { seo: { metaTitle: 'Live' }, content: { hero: { title: 'Same' } }, schemaVersion: 1 },
        draft: { seo: { metaTitle: 'Changed' }, content: { hero: { title: 'Same' } }, schemaVersion: 1 },
        draftStatus: 'in_review',
      },
    });
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    const faq = res._body.pages.find((p) => p.route === '/faq');
    assert.equal(faq.seoState, 'in_review');
    assert.equal(faq.contentState, 'live');
    const pricing = res._body.pages.find((p) => p.route === '/pricing');
    assert.equal(pricing.seoState, 'live');
    assert.equal(pricing.contentState, 'live');
  });
```

In `client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx`, give each fixture row explicit states — `@shared`: `seoState: 'live', contentState: 'live'`; `/`: `seoState: 'draft', contentState: 'draft'`; `/faq`: `seoState: 'in_review', contentState: 'live'` — and append:

```jsx
  test('each row shows its SEO and its content state; shared blocks have no SEO chip', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const faq = (await screen.findByText('FAQ')).closest('a');
    expect(within(faq).getByText('SEO').nextSibling).toHaveTextContent('In review');
    expect(within(faq).getByText('Content').nextSibling).toHaveTextContent('Live');
    const shared = screen.getByText(/shared blocks/i).closest('a');
    expect(within(shared).queryByText('SEO')).toBeNull();
    expect(within(shared).getByText('Content').nextSibling).toHaveTextContent('Live');
  });
```

- [ ] **Step 2: Run them to verify they fail**

Run: `cd server && node --test src/controllers/sitePages.controller.test.js`
Expected: FAIL — `seoState` is undefined.
Run: `cd client && npx vitest run src/pages/superadmin/__tests__/StaticPagesPage.test.jsx`
Expected: the new test FAILS.

- [ ] **Step 3: The states on the server**

In `server/src/controllers/sitePages.controller.js`, add above `function summary(page)`:

```js
const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * One draft covers a page's SEO and its content. The list shows them apart:
 * each part the draft actually changes takes the draft's status.
 */
function partStates(page) {
  if (!page.draft || page.draftStatus === 'none') return { seoState: 'live', contentState: 'live' };
  const pending = page.draftStatus;
  return {
    seoState: sameJson(page.draft.seo, page.live?.seo) ? 'live' : pending,
    contentState: sameJson(page.draft.content, page.live?.content) ? 'live' : pending,
  };
}
```

and add `...partStates(page),` to the object `summary` returns, directly after `draftStatus: page.draftStatus,`.

- [ ] **Step 4: The chips in the list**

In `client/src/pages/superadmin/StaticPagesPage.jsx`, replace the `STATE` constant with:

```js
const STATE = {
  live: { label: 'Live', cls: 'bg-emerald-50 text-emerald-600' },
  draft: { label: 'Draft', cls: 'bg-gray-100 text-gray-500' },
  in_review: { label: 'In review', cls: 'bg-amber-50 text-amber-600' },
};

function Chip({ name, state }) {
  const s = STATE[state] || STATE.live;
  return (
    <span className="inline-flex items-center gap-1">
      <span className="text-[11px] text-gray-400">{name}</span>
      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${s.cls}`}>{s.label}</span>
    </span>
  );
}
```

and in the row, delete `const state = STATE[p.draftStatus] || STATE.none;` and replace the single status `<span className={`rounded-full … ${state.cls}`}>{state.label}</span>` with:

```jsx
                    {p.route !== '@shared' && <Chip name="SEO" state={p.seoState} />}
                    <Chip name="Content" state={p.contentState} />
```

- [ ] **Step 5: Run the suites**

Run: `cd server && node --test src/controllers/sitePages.controller.test.js`
Run: `cd client && npx vitest run src/pages/superadmin/__tests__/StaticPagesPage.test.jsx src/pages/superadmin/__tests__/noDarkClasses.test.jsx`
Expected: PASS — the existing list tests too, now reading the chips (the FAQ row's only "In review" is its SEO chip; the shared row's only "Live" is its content chip).

- [ ] **Step 6: Commit**

```bash
git add server/src/controllers/sitePages.controller.js server/src/controllers/sitePages.controller.test.js client/src/pages/superadmin/StaticPagesPage.jsx client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx
git commit -m "feat(dashboard): the page list shows whether a page's SEO or its content is pending"
```

---

### Task 13: Wave 1 goes on the CMS

**Files:**
- Modify: `server/src/cms/pure/siteRoutes.js`, `server/src/cms/pure/siteRoutes.test.js`
- Modify (tests the flip legitimately changes): `server/src/controllers/sitePages.controller.test.js`, `server/src/services/sitePage.service.test.js`, `website/lib/cmsSnapshot.test.js`, `website/lib/cmsSnapshotContent.test.js`, and any other test that fails only because a wave-1 route now reads from the CMS

**Interfaces:**
- Produces: `contentSource: 'cms'` on `/`, `/pricing`, `/book-demo`, `/faq`, `/glossary`, `/blog`, `/privacy`, `/terms` (spec, "Cutover", step 3). Every other route stays `'code'`. From here a build needs the CMS to hold content for those eight routes — the stub does (Decision 9); production needs `--wave 1` first (Task 14's runbook).

- [ ] **Step 1: Write the failing test**

In `server/src/cms/pure/siteRoutes.test.js`, replace the test `'nothing is on the CMS yet — Plan 1 ships no content cutover'` with:

```js
  test('wave 1 is on the CMS, and nothing else is', () => {
    const onCms = SITE_ROUTES.filter((r) => r.contentSource === 'cms').map((r) => r.route).sort();
    assert.deepEqual(onCms, ['/', '/blog', '/book-demo', '/faq', '/glossary', '/pricing', '/privacy', '/terms']);
    for (const r of SITE_ROUTES) {
      assert.equal(r.contentSource === 'cms', r.wave === 1 && r.route.startsWith('/'), `${r.route} is on the wrong source for wave ${r.wave}`);
    }
  });
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd server && node --test src/cms/pure/siteRoutes.test.js`
Expected: FAIL — nothing is on the CMS.

- [ ] **Step 3: Flip the eight routes**

In `server/src/cms/pure/siteRoutes.js`, change `contentSource: 'code'` to `contentSource: 'cms'` on exactly the eight entries for `/`, `/pricing`, `/book-demo`, `/faq`, `/glossary`, `/blog`, `/privacy` and `/terms`, and nothing else.

- [ ] **Step 4: Update the tests the flip legitimately changes**

Run every suite and fix only failures caused by a wave-1 route now being on the CMS; any other failure is a real problem — stop and report it. The known ones:

1. `server/src/controllers/sitePages.controller.test.js`, test `'GET /pages lists every registry page with its source and wave'`: `/faq`'s `contentSource` is now `'cms'`.
2. `server/src/services/sitePage.service.test.js`, test `'a page still on code refuses content and says which wave frees it'`: use `/roi-calculator` (wave 2, still on code) instead of `/glossary`, and match `/wave 2/`.
3. `website/lib/cmsSnapshot.test.js` and `website/lib/cmsSnapshotContent.test.js`: tests whose feed carries no content for the eight routes now fail with "served from the CMS, but the CMS has no content for it". Those tests are about something else, so give them a registry with every route on code — define once near the top of each file

   ```js
   import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
   const ALL_ON_CODE = SITE_ROUTES.map((r) => ({ ...r, contentSource: 'code' }));
   ```

   (skip the import if the file already has it) and pass `routes: ALL_ON_CODE` in those tests' `fetchSnapshot` / `validatePages` options. Then add to `website/lib/cmsSnapshot.test.js`, inside `describe('validatePages', ...)`:

   ```js
     test('a route on the CMS with no content in the feed stops the build', () => {
       const { problems } = validatePages([]);
       assert.match(problems.join('\n'), /\/faq: served from the CMS, but the CMS has no content for it/);
     });
   ```

Run: `cd server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/cms/pure/policy/*.test.js src/services/sitePage.service.test.js src/controllers/sitePages.controller.test.js src/routes/cmsBuild.pages.test.js`
Run: `cd website && npm test`
Expected: PASS.

- [ ] **Step 5: Prove the flip changes nothing — byte for byte**

Check `lsof -i :4546` is empty, then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website && node scripts/cutover-diff.mjs wave 1
```

Expected: `[cutover-diff] wave 1 (/, /pricing, /book-demo, /faq, /glossary, /blog, /privacy, /terms): no differences` — the eight pages built from code and from the CMS are identical once the build id is set aside (spec, "Cutover", step 4). If any file differs, the migration lost or changed something: do not commit; report the `reason` lines.

- [ ] **Step 6: A normal build still works**

Start the stub CMS (background, default pages), then:

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && npm run check:prices
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub CMS_MODE=preview SITE_PREVIEW=1 npm run build
```

Expected: both builds succeed; the snapshot line reports the eight wave-1 pages among its pages; `check:prices` passes. Stop the stub.

- [ ] **Step 7: Commit**

```bash
git add server/src/cms/pure/siteRoutes.js server/src/cms/pure/siteRoutes.test.js server/src/controllers/sitePages.controller.test.js server/src/services/sitePage.service.test.js website/lib/cmsSnapshot.test.js website/lib/cmsSnapshotContent.test.js
git commit -m "feat(cms): wave 1 — home, pricing, FAQ, glossary, legal, book-a-demo and the blog index are served from the CMS"
```

(Add any other test file you had to change under Step 4 to the `git add`.)

---

### Task 14: Runbook, project notes, full verification

**Files:**
- Modify: `docs/RUNBOOK-website-content-cms-deploy.md`, `CLAUDE.md` (the worktree's, section "Website CMS — pages + SEO")

- [ ] **Step 1: The wave-1 section of the runbook**

Append to `docs/RUNBOOK-website-content-cms-deploy.md`:

````markdown
## Wave 1 cutover (Plan 3)

Home, Pricing, FAQ, Glossary, Privacy, Terms, Book a demo and the Blog index
move to the CMS. From this release a site build **needs their content in the
CMS**: a build with it missing fails (the live site keeps serving the last good
release), so the seed runs before anything builds.

1. Deploy the server and website code. **Do not restart the runner yet.**
2. Seed wave 1's content — idempotent, never overwrites an edit already made
   in the CMS:

   ```bash
   cd /var/www/restrobomb/website
   MONGODB_URI="$(grep ^MONGODB_URI ../server/.env | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//')" \
     node scripts/seed-site-pages.mjs --wave 1
   ```

   Expect `wave 1: wrote content for 8 page(s); 0 already had content`. A
   second run prints `wrote content for 0 page(s); 8 already had content`. If it
   says to run `--seo` first, run the SEO seed (Plan 1 runbook), then this.
3. Run the content migration (a no-op today, but part of every deploy):
   `cd ../server && node src/scripts/migrate-site-content.js`
4. Restart the API and the runner together: `pm2 restart <api-process> restrobomb-site-builder`.
5. Trigger a build (approve any trivial page edit) and watch the build card.
   The log shows `[cms] snapshot: 21 page(s)`.
6. Spot-check that nothing changed: `/`, `/pricing`, `/faq` read exactly as
   before. In the dashboard, Static Pages → FAQ → Content is now an editable
   form, and each row shows "SEO" and "Content" states.

Rollback: revert the commit `feat(cms): wave 1 — …` and redeploy. The pages go
back to code; the content already in the CMS stays and is used again on the
next cutover. The release rollback on the build card restores the previous
HTML instantly while that happens.

After a week of the pages being edited from the CMS without trouble, the
spec's cutover step 5 — deleting the wave's `data/` exports and the
`data/pages/` modules they feed — is a separate change.
````

- [ ] **Step 2: Project notes**

In the worktree's `CLAUDE.md`, section `### Website CMS — pages + SEO`, append:

```markdown
- **Wave 1 is on the CMS** (`/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog` index). Each page's code content lives in `website/data/pages/<key>.js` (an adapter over today's `data/` exports), registered in `lib/codeContent.js`; its schema is `server/src/cms/pure/schemas/<key>.js`. Pricing and legal pages have their own policy in `pure/policy/`. The comparison table uses the `cell()` field (included / not included / an amount).
- **Cutting a page over:** write its schema and its `data/pages` module, make the page read `getPage(route)`, check `node scripts/cutover-diff.mjs compare <before> <after> --routes <route> --markup` shows nothing changed, then seed with `seed-site-pages.mjs --wave <n>`, flip `contentSource`, and prove `node scripts/cutover-diff.mjs wave <n>` is byte-identical. `CMS_ROUTE_SOURCE` (local stub only) is how the harness builds a wave both ways.
- **Deploy order for a wave:** seed (`--wave n`) before the runner builds — a page on the CMS with no content fails the build.
```

- [ ] **Step 3: Run everything**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/server && node --test src/cms/pure/*.test.js src/cms/pure/schemas/*.test.js src/cms/pure/policy/*.test.js src/services/sitePage.service.test.js src/services/siteBuild.service.test.js src/services/siteBuildTarget.test.js src/services/blogPolicy.test.js src/services/blogPost.service.test.js src/controllers/sitePages.controller.test.js src/controllers/cms.controller.test.js src/routes/cmsBuild.pages.test.js src/routes/cmsBuild.posts.test.js
cd ../website && npm test
cd ../client && npx vitest run src/pages/superadmin src/layouts src/api
cd ../website && node scripts/cutover-diff.mjs wave 1
```

Expected: server and website PASS; client PASS except the 4 base failures named in the Global Constraints; the cutover harness reports `no differences`. Fix anything else before committing.

- [ ] **Step 4: Commit**

```bash
git add docs/RUNBOOK-website-content-cms-deploy.md CLAUDE.md
git commit -m "docs(cms): runbook and project notes for the wave 1 cutover"
```

---

## Spec coverage (Plan 3 scope)

| Spec requirement | Task |
|---|---|
| Wave 1 pages' schemas (`home`, `pricing`, `bookDemo`, `faq`, `glossary`, `blogIndex`, `legal`) | 3–8, 10 |
| Edit rules: free lists (FAQ questions, glossary terms, legal sections, pricing rows, reassurance lines), fixed lists (section rail, brain skills, journeys, pricing segments and tiers), locked references | 3–10 |
| Schema accepts its page's current `data/` export | 3–10 (`schemaData.test.js`, `wave1.test.js`) |
| Hero accents → `titleAccent` | 4, 5, 6, 8 |
| Book-demo reassurance to data | 7 |
| `PRICE_LINE` → `{priceLine}` token | 8, 10 |
| `journeys.js` string keys | 9 |
| `Hero.jsx` captions and the pricing page's inline copy to data | 8, 10 |
| Content policy port: prices (`pricing.test.js`) | 8 |
| Integrity checks in the prebuild: frame ids, homepage `SECTIONS` ids match rendered sections | 10 |
| `seed-site-pages.mjs --wave <n>`, conditional on `live.content` unset | 11 |
| `StaticPagesPage` SEO state and content state per row | 12 |
| Flip `contentSource` for the wave | 13 |
| Code-vs-cms HTML diff harness, byte-identical | 2, 13 |
| Per-wave deploy (seed, then flip) | 14 |

**Deferred (by design):** deleting wave 1's `data/` exports (spec step 5 — after production verification, a separate change); the competitor and platform-page policies and their integrity checks (wave 2, Plan 4); `@shared`, `/chotu` and the advisor cards (waves 2–3); the homepage stat labels and customer list (generated, not copy).
