# Website SEO CMS — Plan 1: SEO + Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every static page and blog post gets admin-editable SEO (meta title, meta description, canonical, social title/description/image, noindex) that the static build writes into each page's `<head>`, managed from a new "Static Pages" section of the superadmin dashboard behind the existing write → review → apply gate.

**Architecture:** One `SitePage` Mongo document per route (registry in `server/src/cms/pure/`), edited only through `sitePage.service.js`. Approve copies the draft into `live` and queues the existing `SiteBuild`. The website never talks to Mongo: a `prebuild` Node script fetches `/api/v1/cms/build/pages`, validates it with the same pure rules the server uses, and writes `website/.cms/pages.json`; pages call `pageMetadata(route)`, which merges CMS values field-by-field over code defaults.

**Tech Stack:** Node 24 ESM, Express, Mongoose 8, `node:test` + `mongodb-memory-server` (server), Next.js 16 static export (`output: 'export'`, `trailingSlash: false`), React 19 + Vite + Vitest + Testing Library + happy-dom (client).

**Spec:** `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md`

**This is Plan 1 of 5.** Plan 2 = content-editing infrastructure (schemas, validator, `SchemaForm`, preview builds). Plans 3–5 = cutover waves 1–3. Nothing in this plan edits page *content*; the Content tab ships read-only.

## Global Constraints

- All work happens in the worktree `/Users/swatitiwari/Desktop/restrobomb-crm` on branch `feature/website-cms-crm`. Never touch `/Users/swatitiwari/Desktop/restrobomb`.
- Leave the pre-existing uncommitted change to `website/scripts/migrate-blog-to-cms.test.mjs` alone; never stage it.
- `server/src/cms/pure/` files import nothing from outside `server/src/cms/pure/` (enforced by a test). No `node:` imports there either.
- Website files that plain Node imports (tests, scripts, anything under `lib/` or `data/` a test reaches) use explicit `.js` extensions on relative imports.
- Website tests must live at `website/lib/*.test.js` — `npm test` runs `node --test lib/*.test.js` and nothing else.
- Test files are exempt from `website/lib/pricing.test.js`'s ₹ sweep; non-test website source must not contain a `₹` figure other than `₹6,500`. Use the `{priceFrom}` token instead of typing the price in new source.
- SEO field names, everywhere: `metaTitle, metaDescription, canonical, ogTitle, ogDescription, ogImage, noindex`.
- Canonical: blank = self (`https://restrobomb.com<route>`); a custom value must match `^https://restrobomb\.com(/\S*)?$`.
- No `| RestroBomb` in `metaTitle` / `ogTitle` (the root layout template appends it).
- Competitor names (`Petpooja|DotPe|POSist|Posist|Torqus`) are banned in SEO text fields except on `/vs/*` routes.
- Tokens: `{priceFrom}`, `{pricePeriod}`, `{priceLine}`, `{outletsLive}` anywhere; `{competitorName}` on `/vs/*` only.
- Permissions: `content` = save, submit, discard. `content_publish` (and `root`) = also approve, reject. Reuse `canPublish` from `server/src/services/blogPost.service.js`.
- API error shape `{ error }`; policy failures `{ error, violations: [{ rule, field, message }] }` with status 422; shape failures same body with status 400; stale `draftRevision` → 409.
- Commit after every task with a Conventional Commit message ending in:
  ```
  Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_017hVP4qVbZPfrmGHt1dS9Gi
  ```

## File Structure

**Server — pure rules (new, `server/src/cms/pure/`)**
- `siteRoutes.js` — `SITE_ROUTES` registry, `PAGE_ROUTES`, `routeEntry()`, `isCompareRoute()`.
- `siteConstants.js` — `PRICE_FROM`, `PRICE_PERIOD`, `PRICE_LINE`.
- `tokens.js` — `TOKENS`, `findTokens()`, `tokenProblems()`.
- `seoRules.js` — `SEO_FIELDS`, `COMPETITOR_PATTERN`, `normalizeSeo()`, `checkSeo()`.
- `*.test.js` beside each, plus `purity.test.js`.

**Server — store + API**
- Create `server/src/models/SitePage.js`, `server/src/models/SitePageRevision.js`.
- Create `server/src/services/sitePage.service.js` (+ `.test.js`).
- Create `server/src/controllers/sitePages.controller.js` (+ `.test.js`).
- Modify `server/src/routes/cms.routes.js` (page routes), `server/src/routes/cmsBuild.routes.js` (`/pages` feed, + new `cmsBuild.pages.test.js`).
- Modify `server/src/models/BlogPost.js`, `server/src/services/blogPost.service.js`, `server/src/services/blogPolicy.js` (+ tests).

**Website**
- Create `lib/seo/defaults.js`, `lib/seo/tokens.js`, `lib/seo/meta.js`, `lib/content.js`.
- Create `scripts/fetch-cms-snapshot.mjs`, `scripts/seed-site-pages.mjs`, `scripts/stub-cms.mjs`.
- Create tests `lib/siteRoutes.test.js`, `lib/seoDefaults.test.js`, `lib/cmsSnapshot.test.js`, `lib/seoMeta.test.js`, `lib/seoSchema.test.js`, `lib/seedSitePages.test.js`.
- Modify `package.json` (`prebuild`, `predev`), `.gitignore` (`/.cms/`), `lib/seo/schema.js` (FAQ fix), `app/sitemap.js`, `lib/sitemap.test.js`, and the metadata export of all 20 `app/**/page.js` files plus `app/blog/[slug]/page.js`.

**Client**
- Create `src/api/sitePages.js`, `src/pages/superadmin/SeoForm.jsx`, `src/pages/superadmin/StaticPagesPage.jsx`, `src/pages/superadmin/StaticPageEditorPage.jsx` (+ tests in `src/pages/superadmin/__tests__/`).
- Modify `src/App.jsx`, `src/layouts/SuperadminLayout.jsx`, `src/layouts/__tests__/superadminBlogNav.test.jsx`, `src/pages/superadmin/BlogEditorPage.jsx` (+ its test), `src/pages/superadmin/AdminManagementPage.jsx`.

**Docs**
- Create `docs/RUNBOOK-website-seo-cms-deploy.md`; modify `CLAUDE.md`.

---

### Task 1: Pure registry, site constants, tokens

**Files:**
- Create: `server/src/cms/pure/siteRoutes.js`, `server/src/cms/pure/siteConstants.js`, `server/src/cms/pure/tokens.js`
- Test: `server/src/cms/pure/siteRoutes.test.js`, `server/src/cms/pure/tokens.test.js`, `server/src/cms/pure/purity.test.js`

**Interfaces:**
- Produces:
  - `SITE_ROUTES: Array<{ route: string, label: string, group: string, schemaKey: string, contentSource: 'code'|'cms', wave: 1|2|3, sitemap: null | { priority: number, changeFrequency: string } }>` (21 entries: `@shared` + 20 pages)
  - `PAGE_ROUTES` (the 20 entries whose `route` starts with `/`)
  - `routeEntry(route: string) → entry | null`
  - `isCompareRoute(route: string) → boolean`
  - `PRICE_FROM = '₹6,500'`, `PRICE_PERIOD = 'a year'`, `PRICE_LINE = 'Starts at ₹6,500 a year'`
  - `TOKENS: Record<string, 'any'|'compare'>`, `findTokens(text) → string[]`, `tokenProblems(text, route) → string[]`

- [ ] **Step 1: Write the failing tests**

`server/src/cms/pure/siteRoutes.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SITE_ROUTES, PAGE_ROUTES, routeEntry, isCompareRoute } from './siteRoutes.js';

describe('siteRoutes', () => {
  test('every route appears once', () => {
    const routes = SITE_ROUTES.map((r) => r.route);
    assert.equal(new Set(routes).size, routes.length);
  });

  test('twenty real pages plus the shared-blocks entry', () => {
    assert.equal(PAGE_ROUTES.length, 20);
    assert.equal(SITE_ROUTES.length, 21);
    assert.equal(SITE_ROUTES[0].route, '@shared');
  });

  test('every entry is complete and well-typed', () => {
    for (const r of SITE_ROUTES) {
      assert.ok(r.label && r.group && r.schemaKey, `${r.route} is missing label/group/schemaKey`);
      assert.ok(['code', 'cms'].includes(r.contentSource), `${r.route} contentSource`);
      assert.ok([1, 2, 3].includes(r.wave), `${r.route} wave`);
      if (r.route.startsWith('/')) {
        assert.ok(r.sitemap && typeof r.sitemap.priority === 'number', `${r.route} needs sitemap hints`);
      } else {
        assert.equal(r.sitemap, null, `${r.route} is not a URL, so it has no sitemap entry`);
      }
    }
  });

  test('nothing is on the CMS yet — Plan 1 ships no content cutover', () => {
    assert.deepEqual(SITE_ROUTES.filter((r) => r.contentSource === 'cms'), []);
  });

  test('routeEntry and isCompareRoute', () => {
    assert.equal(routeEntry('/pricing').schemaKey, 'pricing');
    assert.equal(routeEntry('/nope'), null);
    assert.equal(isCompareRoute('/vs/dotpe'), true);
    assert.equal(isCompareRoute('/pricing'), false);
    assert.equal(isCompareRoute(undefined), false);
  });
});
```

`server/src/cms/pure/tokens.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { TOKENS, findTokens, tokenProblems } from './tokens.js';
import { PRICE_FROM, PRICE_LINE } from './siteConstants.js';

describe('tokens', () => {
  test('findTokens lists every {name} in order', () => {
    assert.deepEqual(findTokens('From {priceFrom}, {outletsLive}+ outlets'), ['priceFrom', 'outletsLive']);
    assert.deepEqual(findTokens(''), []);
    assert.deepEqual(findTokens(undefined), []);
  });

  test('known tokens pass anywhere', () => {
    assert.deepEqual(tokenProblems('From {priceFrom} {pricePeriod}', '/pricing'), []);
  });

  test('an unknown token is a problem that names the real ones', () => {
    const [problem] = tokenProblems('From {price}', '/pricing');
    assert.match(problem, /\{price\} is not a token/);
    assert.match(problem, /\{priceFrom\}/);
  });

  test('{competitorName} only works on /vs/ pages', () => {
    assert.deepEqual(tokenProblems('vs {competitorName}', '/vs/dotpe'), []);
    assert.match(tokenProblems('vs {competitorName}', '/pricing')[0], /only works on the \/vs\//);
  });

  test('the token set is exactly the one the spec lists', () => {
    assert.deepEqual(Object.keys(TOKENS).sort(), ['competitorName', 'outletsLive', 'priceFrom', 'priceLine', 'pricePeriod']);
  });

  test('PRICE_LINE is built from PRICE_FROM', () => {
    assert.equal(PRICE_FROM, '₹6,500');
    assert.equal(PRICE_LINE, 'Starts at ₹6,500 a year');
  });
});
```

`server/src/cms/pure/purity.test.js`:

```js
// pure/ is imported by the server, by the website's prebuild script and by the
// website's tests. It can only be shared that way if it depends on nothing
// outside itself — no models, no services, no node: built-ins.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const PURE_DIR = dirname(fileURLToPath(import.meta.url));

function sources(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (name.endsWith('.js') && !name.endsWith('.test.js')) out.push(p);
  }
  return out;
}

test('nothing in pure/ imports from outside pure/', () => {
  const offenders = [];
  for (const file of sources(PURE_DIR)) {
    const src = readFileSync(file, 'utf8');
    for (const m of src.matchAll(/\b(?:import|export)\b[^'";]*?\bfrom\s*['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      const inside = spec.startsWith('.') && !relative(PURE_DIR, resolve(dirname(file), spec)).startsWith('..');
      if (!inside) offenders.push(`${relative(PURE_DIR, file)} imports "${spec}"`);
    }
    if (/\bimport\s*\(/.test(src)) offenders.push(`${relative(PURE_DIR, file)} uses a dynamic import`);
  }
  assert.deepEqual(offenders, []);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `cd server && node --test src/cms/pure/`
Expected: FAIL — `Cannot find module '.../siteRoutes.js'` (purity test passes vacuously; that is fine).

- [ ] **Step 3: Implement**

`server/src/cms/pure/siteConstants.js`:

```js
/**
 * The published starting price. Code-owned: the CMS references it with
 * {priceFrom} / {pricePeriod} / {priceLine} and can never change it.
 *
 * website/data/pricing.js holds the same values for the site itself (the
 * Next bundle cannot import server/); website/lib/seoDefaults.test.js asserts
 * the two agree. Change both together.
 */
export const PRICE_FROM = '₹6,500';
export const PRICE_PERIOD = 'a year';
export const PRICE_LINE = `Starts at ${PRICE_FROM} ${PRICE_PERIOD}`;
```

`server/src/cms/pure/siteRoutes.js`:

```js
/**
 * Every page the CMS can edit. Pages are code, so editors never add routes:
 * a route appears here in the same change that adds its page file
 * (website/lib/siteRoutes.test.js fails otherwise).
 *
 * Shared by the server, website/scripts/fetch-cms-snapshot.mjs (which copies
 * it into the build snapshot) and website tests — see purity.test.js.
 *
 * contentSource: 'code' until the page's cutover wave flips it to 'cms'.
 * sitemap: null for entries that are not URLs.
 */

const monthly = (priority) => ({ priority, changeFrequency: 'monthly' });

export const SITE_ROUTES = [
  { route: '@shared', label: 'Shared blocks (nav, footer, demo form, templates)', group: 'Global', schemaKey: 'shared', contentSource: 'code', wave: 3, sitemap: null },

  { route: '/', label: 'Home', group: 'Core', schemaKey: 'home', contentSource: 'code', wave: 3, sitemap: { priority: 1.0, changeFrequency: 'weekly' } },
  { route: '/pricing', label: 'Pricing', group: 'Core', schemaKey: 'pricing', contentSource: 'code', wave: 3, sitemap: { priority: 0.9, changeFrequency: 'weekly' } },
  { route: '/book-demo', label: 'Book a demo', group: 'Core', schemaKey: 'bookDemo', contentSource: 'code', wave: 1, sitemap: monthly(0.6) },
  { route: '/roi-calculator', label: 'Software cost calculator', group: 'Core', schemaKey: 'roi', contentSource: 'code', wave: 2, sitemap: monthly(0.6) },

  { route: '/features/qr-ordering', label: 'QR ordering', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/kitchen-display', label: 'Kitchen display', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/inventory', label: 'Inventory', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/analytics', label: 'Analytics', group: 'Features', schemaKey: 'platform', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/features/ai-engine', label: 'The Brain (AI engine)', group: 'Features', schemaKey: 'brain', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/for/cafes', label: 'For cafes & QSRs', group: 'Segments', schemaKey: 'segment', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/for/restaurants', label: 'For restaurants', group: 'Segments', schemaKey: 'segment', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/vs/petpooja', label: 'vs Petpooja', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/vs/dotpe', label: 'vs DotPe', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },
  { route: '/vs/posist', label: 'vs POSist', group: 'Compare', schemaKey: 'compare', contentSource: 'code', wave: 2, sitemap: monthly(0.8) },

  { route: '/faq', label: 'FAQ', group: 'Resources', schemaKey: 'faq', contentSource: 'code', wave: 1, sitemap: monthly(0.7) },
  { route: '/glossary', label: 'Glossary', group: 'Resources', schemaKey: 'glossary', contentSource: 'code', wave: 1, sitemap: monthly(0.6) },
  { route: '/blog', label: 'Blog index', group: 'Resources', schemaKey: 'blogIndex', contentSource: 'code', wave: 1, sitemap: { priority: 0.7, changeFrequency: 'weekly' } },
  { route: '/chotu', label: 'Chotu (voice)', group: 'Resources', schemaKey: 'chotu', contentSource: 'code', wave: 3, sitemap: monthly(0.7) },

  { route: '/privacy', label: 'Privacy policy', group: 'Legal', schemaKey: 'legal', contentSource: 'code', wave: 1, sitemap: { priority: 0.3, changeFrequency: 'yearly' } },
  { route: '/terms', label: 'Terms of service', group: 'Legal', schemaKey: 'legal', contentSource: 'code', wave: 1, sitemap: { priority: 0.3, changeFrequency: 'yearly' } },
];

export const PAGE_ROUTES = SITE_ROUTES.filter((r) => r.route.startsWith('/'));

export function routeEntry(route) {
  return SITE_ROUTES.find((r) => r.route === route) || null;
}

export function isCompareRoute(route) {
  return typeof route === 'string' && route.startsWith('/vs/');
}
```

`server/src/cms/pure/tokens.js`:

```js
/**
 * Values that must not go stale or be edited in the CMS are code-owned and
 * written as {tokens}; the website resolves them at build time
 * (website/lib/seo/tokens.js). This file only decides which names are legal
 * where — resolution lives on the website, where the values are.
 */

import { isCompareRoute } from './siteRoutes.js';

/** name → where it may appear: 'any' page, or only 'compare' (/vs/*) pages. */
export const TOKENS = {
  priceFrom: 'any',
  pricePeriod: 'any',
  priceLine: 'any',
  outletsLive: 'any',
  competitorName: 'compare',
};

const TOKEN = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

export function findTokens(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map((m) => m[1]);
}

export function tokenProblems(text, route) {
  const known = Object.keys(TOKENS).map((t) => `{${t}}`).join(', ');
  const problems = [];
  for (const name of findTokens(text)) {
    const scope = TOKENS[name];
    if (!scope) problems.push(`{${name}} is not a token this site knows. Tokens: ${known}.`);
    else if (scope === 'compare' && !isCompareRoute(route)) problems.push(`{${name}} only works on the /vs/ comparison pages.`);
  }
  return problems;
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `cd server && node --test src/cms/pure/`
Expected: PASS, all three files.

- [ ] **Step 5: Commit**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm
git add server/src/cms/pure/
git commit -m "feat(cms): page registry, price constants and token rules in a shared pure module"
```

---

### Task 2: SEO rules

**Files:**
- Create: `server/src/cms/pure/seoRules.js`
- Test: `server/src/cms/pure/seoRules.test.js`

**Interfaces:**
- Consumes: `isCompareRoute`, `tokenProblems`, `PRICE_FROM` (Task 1).
- Produces:
  - `SEO_FIELDS = ['metaTitle','metaDescription','canonical','ogTitle','ogDescription','ogImage','noindex']`
  - `SEO_TEXT_FIELDS = ['metaTitle','metaDescription','ogTitle','ogDescription']`
  - `COMPETITOR_PATTERN` (same regex as `blogPolicy.js` today)
  - `emptySeo() → { metaTitle:'', metaDescription:'', canonical:'', ogTitle:'', ogDescription:'', ogImage:'', noindex:false }`
  - `normalizeSeo(input) → { seo, errors }` — shape only; `errors: Array<{ rule, field, message }>`
  - `checkSeo(seo, { route }) → { errors, warnings }` — policy; same item shape

- [ ] **Step 1: Write the failing test**

`server/src/cms/pure/seoRules.test.js`:

```js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { SEO_FIELDS, emptySeo, normalizeSeo, checkSeo } from './seoRules.js';

const rules = (list) => list.map((v) => `${v.rule}:${v.field}`);

describe('normalizeSeo', () => {
  test('keeps only SEO fields, trims strings, fills blanks', () => {
    const { seo, errors } = normalizeSeo({ metaTitle: '  Hi  ', junk: 'x', noindex: true });
    assert.deepEqual(errors, []);
    assert.deepEqual(Object.keys(seo).sort(), [...SEO_FIELDS].sort());
    assert.equal(seo.metaTitle, 'Hi');
    assert.equal(seo.canonical, '');
    assert.equal(seo.noindex, true);
  });

  test('wrong types are shape errors', () => {
    const { errors } = normalizeSeo({ metaTitle: 5, noindex: 'yes' });
    assert.deepEqual(rules(errors).sort(), ['bad_type:metaTitle', 'bad_type:noindex']);
  });

  test('absurd lengths are shape errors, not warnings', () => {
    const { errors } = normalizeSeo({ metaDescription: 'x'.repeat(1001) });
    assert.deepEqual(rules(errors), ['too_long:metaDescription']);
  });

  test('a non-object is a shape error', () => {
    assert.deepEqual(rules(normalizeSeo('nope').errors), ['bad_type:seo']);
  });

  test('emptySeo has every field', () => {
    assert.deepEqual(Object.keys(emptySeo()).sort(), [...SEO_FIELDS].sort());
  });
});

describe('checkSeo', () => {
  const ok = { ...emptySeo(), metaTitle: 'Pricing — From {priceFrom} a Year', metaDescription: 'Starts at ₹6,500 a year.' };

  test('a clean page passes with no errors', () => {
    assert.deepEqual(checkSeo(ok, { route: '/pricing' }).errors, []);
  });

  test('canonical must be blank or on restrobomb.com over https', () => {
    for (const bad of ['http://restrobomb.com/x', 'https://www.restrobomb.com/x', 'https://evil.com/', '/pricing', 'https://restrobomb.com.evil.com/']) {
      assert.deepEqual(rules(checkSeo({ ...ok, canonical: bad }, { route: '/pricing' }).errors), ['canonical_off_domain:canonical'], bad);
    }
    for (const good of ['', 'https://restrobomb.com', 'https://restrobomb.com/', 'https://restrobomb.com/pricing']) {
      assert.deepEqual(checkSeo({ ...ok, canonical: good }, { route: '/pricing' }).errors, [], good);
    }
  });

  test('no "| RestroBomb" in either title', () => {
    const { errors } = checkSeo({ ...ok, metaTitle: 'Pricing | RestroBomb', ogTitle: 'X |RestroBomb' }, { route: '/pricing' });
    assert.deepEqual(rules(errors).sort(), ['brand_repeated:metaTitle', 'brand_repeated:ogTitle']);
  });

  test('competitor names are refused outside /vs/ and allowed on it', () => {
    const seo = { ...ok, ogDescription: 'Better than Petpooja' };
    assert.deepEqual(rules(checkSeo(seo, { route: '/pricing' }).errors), ['competitor_named:ogDescription']);
    assert.deepEqual(checkSeo(seo, { route: '/vs/petpooja' }).errors, []);
  });

  test('only the published price may appear as a rupee figure', () => {
    assert.deepEqual(rules(checkSeo({ ...ok, metaDescription: 'Now ₹4,999 a year' }, { route: '/pricing' }).errors), ['price_figure:metaDescription']);
    assert.deepEqual(checkSeo({ ...ok, metaDescription: 'From ₹ 6,500' }, { route: '/pricing' }).errors, []);
  });

  test('ogImage must be https', () => {
    assert.deepEqual(rules(checkSeo({ ...ok, ogImage: 'http://cdn/x.png' }, { route: '/faq' }).errors), ['og_image_not_https:ogImage']);
  });

  test('unknown and out-of-scope tokens are errors', () => {
    const { errors } = checkSeo({ ...ok, metaTitle: '{nope}', ogTitle: 'vs {competitorName}' }, { route: '/faq' });
    assert.deepEqual(rules(errors).sort(), ['bad_token:metaTitle', 'bad_token:ogTitle']);
  });

  test('long title and description only warn', () => {
    const { errors, warnings } = checkSeo({ ...ok, metaTitle: 'x'.repeat(61), metaDescription: 'y'.repeat(161) }, { route: '/faq' });
    assert.deepEqual(errors, []);
    assert.deepEqual(rules(warnings).sort(), ['long:metaDescription', 'long:metaTitle']);
  });

  test('a missing or null seo object checks as empty', () => {
    assert.deepEqual(checkSeo(null, { route: '/faq' }), { errors: [], warnings: [] });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/cms/pure/seoRules.test.js`
Expected: FAIL — `Cannot find module './seoRules.js'`.

- [ ] **Step 3: Implement `server/src/cms/pure/seoRules.js`**

```js
/**
 * SEO rules for static pages and blog posts. Two levels:
 *
 *   normalizeSeo — shape. Runs on every draft save; a draft may be unfinished
 *                  but never malformed.
 *   checkSeo     — policy. Blocking errors run at approve and again in the
 *                  website's prebuild; warnings are advice and never block.
 */

import { isCompareRoute } from './siteRoutes.js';
import { tokenProblems } from './tokens.js';
import { PRICE_FROM } from './siteConstants.js';

export const SEO_FIELDS = ['metaTitle', 'metaDescription', 'canonical', 'ogTitle', 'ogDescription', 'ogImage', 'noindex'];
export const SEO_TEXT_FIELDS = ['metaTitle', 'metaDescription', 'ogTitle', 'ogDescription'];

/** Same list the blog has refused in titles since before the CMS. */
export const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;

const OWN_DOMAIN = /^https:\/\/restrobomb\.com(\/\S*)?$/;
const BRAND_SUFFIX = /\|\s*RestroBomb/i;
/** Same pattern website/lib/pricing.test.js sweeps the source tree with. */
const PRICE_FIGURE = /₹\s?\d[\d,]{2,}/g;
/** Hard caps: past these a value is junk, not a long title. */
const MAX_CHARS = { metaTitle: 200, metaDescription: 1000, canonical: 500, ogTitle: 200, ogDescription: 1000, ogImage: 1000 };
/** Where search results truncate — advice only. */
const ADVISED = { metaTitle: 60, metaDescription: 160 };

export function emptySeo() {
  return { metaTitle: '', metaDescription: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };
}

export function normalizeSeo(input) {
  const errors = [];
  const add = (rule, field, message) => errors.push({ rule, field, message });
  const seo = emptySeo();

  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    add('bad_type', 'seo', 'SEO settings must be an object.');
    return { seo, errors };
  }

  for (const field of SEO_FIELDS) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    if (field === 'noindex') {
      if (typeof value !== 'boolean') add('bad_type', field, 'noindex must be true or false.');
      else seo.noindex = value;
      continue;
    }
    if (typeof value !== 'string') {
      add('bad_type', field, `${field} must be text.`);
      continue;
    }
    const trimmed = value.trim();
    if (trimmed.length > MAX_CHARS[field]) add('too_long', field, `${field} is over ${MAX_CHARS[field]} characters.`);
    else seo[field] = trimmed;
  }
  return { seo, errors };
}

export function checkSeo(seo, { route = '' } = {}) {
  const errors = [];
  const warnings = [];
  const err = (rule, field, message) => errors.push({ rule, field, message });
  const text = (field) => (typeof seo?.[field] === 'string' ? seo[field].trim() : '');

  const canonical = text('canonical');
  if (canonical && !OWN_DOMAIN.test(canonical)) {
    err('canonical_off_domain', 'canonical',
      'Canonical must be left blank (this page) or be an https://restrobomb.com/… address. Pointing it anywhere else tells Google to drop this page.');
  }

  for (const field of ['metaTitle', 'ogTitle']) {
    if (BRAND_SUFFIX.test(text(field))) {
      err('brand_repeated', field, `${field} repeats "| RestroBomb", which the site's title template already appends.`);
    }
  }

  for (const field of SEO_TEXT_FIELDS) {
    const value = text(field);
    if (!isCompareRoute(route)) {
      const m = value.match(COMPETITOR_PATTERN);
      if (m) err('competitor_named', field, `${field} names a competitor ("${m[1]}"). Only the /vs/ comparison pages may.`);
    }
    for (const figure of value.match(PRICE_FIGURE) || []) {
      if (figure.replace(/\s/g, '') !== PRICE_FROM) {
        err('price_figure', field, `${field} states ${figure}. The only price the site publishes is ${PRICE_FROM} — use {priceFrom}.`);
      }
    }
    for (const problem of tokenProblems(value, route)) err('bad_token', field, problem);
    if (ADVISED[field] && value.length > ADVISED[field]) {
      warnings.push({ rule: 'long', field, message: `${field} is ${value.length} characters; search results usually cut off after about ${ADVISED[field]}.` });
    }
  }

  const ogImage = text('ogImage');
  if (ogImage && !/^https:\/\//.test(ogImage)) {
    err('og_image_not_https', 'ogImage', 'The social image must be an https:// address.');
  }

  return { errors, warnings };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd server && node --test src/cms/pure/`
Expected: PASS (including `purity.test.js`).

- [ ] **Step 5: Commit**

```bash
git add server/src/cms/pure/seoRules.js server/src/cms/pure/seoRules.test.js
git commit -m "feat(cms): SEO shape and policy rules shared by server and website"
```

---

### Task 3: `SitePage` models and the single write path

**Files:**
- Create: `server/src/models/SitePage.js`, `server/src/models/SitePageRevision.js`, `server/src/services/sitePage.service.js`
- Test: `server/src/services/sitePage.service.test.js`

**Interfaces:**
- Consumes: `SITE_ROUTES` (Task 1), `normalizeSeo`, `checkSeo`, `emptySeo` (Task 2), `canPublish(actor)` from `blogPost.service.js`, `enqueueBuild({ triggeredBy, reason })` from `siteBuild.service.js`.
- Produces (all async, all throw `Error` with `.status` for business errors, or `PolicyError` with `.violations` and `.status`):
  - `ensurePages() → void`
  - `listPages() → SitePage[]` (lean, registry order)
  - `getPage(pageId) → SitePage` (lean)
  - `saveDraft({ pageId, seo, content, draftRevision, actor, note }) → { page, advice: { errors, warnings } }`
  - `transitionPage({ pageId, action: 'submit'|'approve'|'reject'|'discard', actor }) → { page, build }` (`build` is the `SiteBuild` for approve, else `null`)
  - `listRevisions(pageId) → SitePageRevision[]` newest first
  - `restoreRevision({ pageId, revisionId, actor }) → SitePage`
  - `class PolicyError extends Error { name = 'PolicyError'; violations; status }`
- Document shape (lean):
  ```
  { _id, route, label, group, schemaKey, order,
    live: { seo: SEO|null, content: any|null, schemaVersion: number },
    draft: { seo, content, schemaVersion } | null,
    draftStatus: 'none'|'draft'|'in_review', draftRevision: number,
    seoDefaults: SEO|null, lastAppliedAt: Date|null, lastAppliedBy: ObjectId|null, lastBuiltAt: Date|null }
  ```

Design notes the implementer must keep:
- Every state change is a **conditional** `findOneAndUpdate` on `draftRevision` (and on `draftStatus` for transitions). That is the optimistic-concurrency guard: a save made against a stale revision matches nothing and becomes a 409, and approve applies exactly the draft that policy checked.
- Any save moves the draft to `draft` status, even from `in_review` — a changed submission must be resubmitted.
- `content` is not editable in Plan 1: a `content` key in a save is a 400.
- `@shared` has no SEO: an `seo` key on it is a 400.

- [ ] **Step 1: Write the failing test**

`server/src/services/sitePage.service.test.js`:

```js
// The service is the only thing allowed to change a SitePage, so these tests
// are the contract: who may move a page's draft where, what reaches `live`,
// and what gets written down.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sitePage.service', () => {
  let mongoServer, SitePage, SitePageRevision, SiteBuild, svc;

  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content', 'content_publish'] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
    SitePageRevision = (await import('../models/SitePageRevision.js')).default;
    SiteBuild = (await import('../models/SiteBuild.js')).default;
    svc = await import('./sitePage.service.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SitePage.deleteMany({});
    await SitePageRevision.deleteMany({});
    await SiteBuild.deleteMany({});
  });

  async function page(route = '/faq') {
    await svc.ensurePages();
    return SitePage.findOne({ route }).lean();
  }

  const GOOD = { metaTitle: 'Questions — Setup and Price', metaDescription: 'How long it takes to go live.' };

  test('ensurePages creates one document per registry route, idempotently', async () => {
    await svc.ensurePages();
    await svc.ensurePages();
    assert.equal(await SitePage.countDocuments({}), 21);
    const faq = await SitePage.findOne({ route: '/faq' }).lean();
    assert.equal(faq.draftStatus, 'none');
    assert.equal(faq.draftRevision, 0);
    assert.equal(faq.live.seo, null);
  });

  test('listPages returns registry order with @shared first', async () => {
    const rows = await svc.listPages();
    assert.equal(rows[0].route, '@shared');
    assert.equal(rows[1].route, '/');
  });

  test('saving a draft never touches live, and writes one revision', async () => {
    const p = await page();
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    assert.equal(saved.draftStatus, 'draft');
    assert.equal(saved.draftRevision, 1);
    assert.equal(saved.draft.seo.metaTitle, GOOD.metaTitle);
    assert.equal(saved.live.seo, null);
    assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'save' }), 1);
  });

  test('a save against a stale draftRevision is refused with 409', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: editor }),
      (err) => err.status === 409,
    );
  });

  test('a malformed SEO payload is a 400 with violations, and nothing is saved', async () => {
    const p = await page();
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: { noindex: 'yes' }, draftRevision: 0, actor: writer }),
      (err) => err.status === 400 && err.violations[0].field === 'noindex',
    );
    assert.equal((await SitePage.findById(p._id).lean()).draft, null);
  });

  test('policy problems do not block a draft save — they come back as advice', async () => {
    const p = await page();
    const { advice } = await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'FAQ | RestroBomb' }, draftRevision: 0, actor: writer });
    assert.equal(advice.errors[0].rule, 'brand_repeated');
  });

  test('content is not editable yet', async () => {
    const p = await page();
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, content: { hero: {} }, draftRevision: 0, actor: writer }),
      (err) => err.status === 400,
    );
  });

  test('@shared has no SEO', async () => {
    const p = await page('@shared');
    await assert.rejects(
      () => svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer }),
      (err) => err.status === 400,
    );
  });

  test('a writer can submit and discard but cannot approve or reject', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    assert.equal(submitted.draftStatus, 'in_review');
    for (const action of ['approve', 'reject']) {
      await assert.rejects(() => svc.transitionPage({ pageId: p._id, action, actor: writer }), (err) => err.status === 403);
    }
    const { page: discarded } = await svc.transitionPage({ pageId: p._id, action: 'discard', actor: writer });
    assert.equal(discarded.draftStatus, 'none');
    assert.equal(discarded.draft, null);
  });

  test('approve applies the draft once, queues exactly one build, writes an apply revision', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    const { page: applied, build } = await svc.transitionPage({ pageId: p._id, action: 'approve', actor: editor });

    assert.equal(applied.live.seo.metaTitle, GOOD.metaTitle);
    assert.equal(applied.draft, null);
    assert.equal(applied.draftStatus, 'none');
    assert.ok(applied.lastAppliedAt);
    assert.equal(String(applied.lastAppliedBy), editor.id);
    assert.equal(build.status, 'pending');
    assert.equal(await SiteBuild.countDocuments({}), 1);
    assert.equal(await SitePageRevision.countDocuments({ pageId: p._id, kind: 'apply' }), 1);

    await assert.rejects(() => svc.transitionPage({ pageId: p._id, action: 'approve', actor: editor }), (err) => err.status === 400);
  });

  test('approve refuses a draft that breaks policy, and live is untouched', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: { canonical: 'https://evil.com/' }, draftRevision: 0, actor: writer });
    await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    await assert.rejects(
      () => svc.transitionPage({ pageId: p._id, action: 'approve', actor: editor }),
      (err) => err.name === 'PolicyError' && err.status === 422 && err.violations[0].rule === 'canonical_off_domain',
    );
    const after = await SitePage.findById(p._id).lean();
    assert.equal(after.live.seo, null);
    assert.equal(after.draftStatus, 'in_review');
    assert.equal(await SiteBuild.countDocuments({}), 0);
  });

  test('reject sends a submission back to draft', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    const { page: rejected } = await svc.transitionPage({ pageId: p._id, action: 'reject', actor: editor });
    assert.equal(rejected.draftStatus, 'draft');
    assert.equal(rejected.draft.seo.metaTitle, GOOD.metaTitle);
  });

  test('saving during review returns the page to draft', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: 0, actor: writer });
    const { page: submitted } = await svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer });
    // Every transition bumps draftRevision too, so the editor saves against
    // the revision the submit left behind.
    const { page: saved } = await svc.saveDraft({ pageId: p._id, seo: GOOD, draftRevision: submitted.draftRevision, actor: editor });
    assert.equal(saved.draftStatus, 'draft');
  });

  test('submit needs a draft; an unknown action is a 400', async () => {
    const p = await page();
    await assert.rejects(() => svc.transitionPage({ pageId: p._id, action: 'submit', actor: writer }), (err) => err.status === 400);
    await assert.rejects(() => svc.transitionPage({ pageId: p._id, action: 'publish', actor: editor }), (err) => err.status === 400);
  });

  test('restore copies an old snapshot forward into the draft without touching history', async () => {
    const p = await page();
    await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'First' }, draftRevision: 0, actor: writer });
    await svc.saveDraft({ pageId: p._id, seo: { metaTitle: 'Second' }, draftRevision: 1, actor: writer });
    const revisions = await svc.listRevisions(p._id);
    assert.equal(revisions[0].snapshot.seo.metaTitle, 'Second', 'newest first');
    const first = revisions[1];

    const restored = await svc.restoreRevision({ pageId: p._id, revisionId: first._id, actor: writer });
    assert.equal(restored.draft.seo.metaTitle, 'First');
    assert.equal(restored.live.seo, null, 'restore never applies');
    const after = await svc.listRevisions(p._id);
    assert.equal(after.length, 3);
    assert.equal(after[0].kind, 'restore');
    assert.equal(after[2].snapshot.seo.metaTitle, 'First', 'the old revision is unchanged');
  });

  test('a missing page is a 404', async () => {
    const id = new mongoose.Types.ObjectId();
    await assert.rejects(() => svc.getPage(id), (err) => err.status === 404);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd server && node --test src/services/sitePage.service.test.js`
Expected: FAIL — `Cannot find module '../models/SitePage.js'`.

- [ ] **Step 3: Write the models**

`server/src/models/SitePage.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * One editable page of the marketing site: its SEO and (from Plan 2) its
 * content. `live` is what the next site build renders; `draft` is pending
 * work. Every write goes through sitePage.service.js — never update this
 * model anywhere else.
 *
 * `live.seo`, `live.content` and `draft` are Mixed: their shape is owned by
 * server/src/cms/pure/ (seoRules.js now, page schemas in Plan 2), not by
 * Mongoose.
 */
const SitePageSchema = new Schema(
  {
    route: { type: String, required: true, unique: true },
    label: { type: String, default: '' },
    group: { type: String, default: '' },
    schemaKey: { type: String, default: '' },
    /** Position in SITE_ROUTES, for listing. */
    order: { type: Number, default: 0 },
    live: {
      seo: { type: Schema.Types.Mixed, default: null },
      content: { type: Schema.Types.Mixed, default: null },
      schemaVersion: { type: Number, default: 0 },
    },
    draft: { type: Schema.Types.Mixed, default: null },
    draftStatus: { type: String, enum: ['none', 'draft', 'in_review'], default: 'none' },
    /** Bumped on every draft change; the optimistic-concurrency token. */
    draftRevision: { type: Number, default: 0 },
    /** The code defaults, copied in by website/scripts/seed-site-pages.mjs.
     *  Informational only: the editor shows them as placeholders. */
    seoDefaults: { type: Schema.Types.Mixed, default: null },
    lastAppliedAt: { type: Date, default: null },
    lastAppliedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    lastBuiltAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default mongoose.model('SitePage', SitePageSchema);
```

`server/src/models/SitePageRevision.js`:

```js
import mongoose from 'mongoose';

const { Schema } = mongoose;

/**
 * Append-only history of a SitePage. One row per draft save, apply and
 * restore. Restore writes an old snapshot forward; rows are never edited.
 */
const SitePageRevisionSchema = new Schema(
  {
    pageId: { type: Schema.Types.ObjectId, ref: 'SitePage', required: true, index: true },
    /** { seo, content, schemaVersion } as it stood after the change. */
    snapshot: { type: Schema.Types.Mixed, required: true },
    kind: { type: String, enum: ['save', 'apply', 'restore'], required: true },
    editedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    note: { type: String, default: '' },
  },
  { timestamps: true }
);

SitePageRevisionSchema.index({ pageId: 1, createdAt: -1 });

export default mongoose.model('SitePageRevision', SitePageRevisionSchema);
```

- [ ] **Step 4: Write the service**

`server/src/services/sitePage.service.js`:

```js
/**
 * The single write path for SitePage, in the spirit of blogPost.service.js.
 *
 * Every change is a conditional update on `draftRevision`, so two editors can
 * never silently overwrite each other and approve always applies exactly the
 * draft that policy just checked.
 */

import SitePage from '../models/SitePage.js';
import SitePageRevision from '../models/SitePageRevision.js';
import { SITE_ROUTES } from '../cms/pure/siteRoutes.js';
import { normalizeSeo, checkSeo } from '../cms/pure/seoRules.js';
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

export async function ensurePages() {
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
        },
      },
      upsert: true,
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

export async function saveDraft({ pageId, seo, content, draftRevision, actor, note = '' }) {
  const page = await getPage(pageId);
  if (content !== undefined) throw fail('Content editing for this page is not available yet', 400);
  if (seo !== undefined && page.route === '@shared') throw fail('Shared blocks have no SEO of their own', 400);
  if (!Number.isInteger(draftRevision)) throw fail('draftRevision is required', 400);

  const draft = { ...baseDraft(page) };
  if (seo !== undefined) {
    const { seo: clean, errors } = normalizeSeo(seo);
    if (errors.length) throw new PolicyError(errors, { status: 400, message: 'SEO settings are malformed' });
    draft.seo = clean;
  }

  const saved = await SitePage.findOneAndUpdate(
    { _id: pageId, draftRevision },
    { $set: { draft, draftStatus: 'draft' }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!saved) throw fail(STALE, 409);

  await record(saved._id, saved.draft, 'save', actor, note);
  return { page: saved, advice: checkSeo(saved.draft.seo, { route: saved.route }) };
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

export async function transitionPage({ pageId, action, actor }) {
  const page = await getPage(pageId);
  const status = page.draftStatus;

  if (action === 'submit') {
    if (status !== 'draft') throw fail(`Only a draft can be submitted (this page is "${status}")`, 400);
    return { page: await move(page, ['draft'], { draftStatus: 'in_review' }), build: null };
  }

  if (action === 'discard') {
    if (status === 'none') throw fail('There is no draft to discard', 400);
    return { page: await move(page, ['draft', 'in_review'], { draft: null, draftStatus: 'none' }), build: null };
  }

  if (action === 'reject') {
    requirePublisher(actor);
    if (status !== 'in_review') throw fail('Only a page in review can be rejected', 400);
    return { page: await move(page, ['in_review'], { draftStatus: 'draft' }), build: null };
  }

  if (action === 'approve') {
    requirePublisher(actor);
    if (status !== 'in_review') throw fail('Only a page in review can be approved', 400);
    const { errors } = checkSeo(page.draft?.seo, { route: page.route });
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

export async function restoreRevision({ pageId, revisionId, actor }) {
  const page = await getPage(pageId);
  const revision = await SitePageRevision.findOne({ _id: revisionId, pageId }).lean();
  if (!revision) throw fail('Revision not found', 404);

  const restored = await SitePage.findOneAndUpdate(
    { _id: page._id, draftRevision: page.draftRevision },
    { $set: { draft: revision.snapshot, draftStatus: 'draft' }, $inc: { draftRevision: 1 } },
    { new: true },
  ).lean();
  if (!restored) throw fail(STALE, 409);

  await record(restored._id, restored.draft, 'restore', actor, `restored revision ${revisionId}`);
  return restored;
}
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd server && node --test src/services/sitePage.service.test.js`
Expected: PASS, every test.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/SitePage.js server/src/models/SitePageRevision.js server/src/services/sitePage.service.js server/src/services/sitePage.service.test.js
git commit -m "feat(cms): SitePage store with a draft, review and apply gate for page SEO"
```

---

### Task 4: Page API and the build feed

**Files:**
- Create: `server/src/controllers/sitePages.controller.js`
- Modify: `server/src/routes/cms.routes.js` (add page routes), `server/src/routes/cmsBuild.routes.js` (add `/pages`)
- Test: `server/src/controllers/sitePages.controller.test.js`, `server/src/routes/cmsBuild.pages.test.js`

**Interfaces:**
- Consumes: everything `sitePage.service.js` exports (Task 3), `routeEntry` (Task 1), `canPublish`.
- Produces HTTP (all under `/api/v1/superadmin/cms`, gated `requirePermission('content','content_publish')`):
  - `GET /pages` → `{ pages: Summary[], viewer: { canPublish } }`, `Summary = { _id, route, label, group, draftStatus, contentSource, wave, hasLiveSeo, lastAppliedAt }`
  - `GET /pages/:id` → `{ page, entry, viewer }` (`entry` = registry entry)
  - `PATCH /pages/:id/draft` body `{ seo?, content?, draftRevision, note? }` → `{ page, advice }`
  - `POST /pages/:id/transition` body `{ action }` → `{ page, build }`
  - `GET /pages/:id/revisions` → `{ revisions }`
  - `POST /pages/:id/revisions/:revisionId/restore` → `{ page }`
- Produces HTTP (build feed, `verifyBuildToken`): `GET /api/v1/cms/build/pages` → `{ pages: [{ route, schemaKey, schemaVersion, seo, content, lastAppliedAt }] }` — **live values only**; `?mode=` other than absent/`live` → 400 (preview mode arrives in Plan 2).

- [ ] **Step 1: Write the failing controller test**

`server/src/controllers/sitePages.controller.test.js`:

```js
// Status codes and payload shape. The rules themselves are covered in
// sitePage.service.test.js.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('sitePages.controller', () => {
  let mongoServer, SitePage, ctrl;
  const editor = { id: new mongoose.Types.ObjectId().toString(), role: 'root', permissions: [] };
  const writer = { id: new mongoose.Types.ObjectId().toString(), role: 'support', permissions: ['content'] };

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
    ctrl = await import('./sitePages.controller.js');
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await SitePage.deleteMany({});
  });

  function fakeRes() {
    return {
      _status: 200, _body: undefined,
      status(s) { this._status = s; return this; },
      json(b) { this._body = b; return this; },
    };
  }
  const noNext = (err) => { throw err; };

  async function faqId() {
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    return res._body.pages.find((p) => p.route === '/faq')._id;
  }

  test('GET /pages lists every registry page with its source and wave', async () => {
    const res = fakeRes();
    await ctrl.listPages({ user: writer }, res, noNext);
    assert.equal(res._body.pages.length, 21);
    const faq = res._body.pages.find((p) => p.route === '/faq');
    assert.equal(faq.contentSource, 'code');
    assert.equal(faq.wave, 1);
    assert.equal(faq.hasLiveSeo, false);
    assert.equal(res._body.viewer.canPublish, false);
  });

  test('GET /pages/:id returns the page, its registry entry and the viewer', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.getPage({ params: { id }, user: editor }, res, noNext);
    assert.equal(res._body.page.route, '/faq');
    assert.equal(res._body.entry.schemaKey, 'faq');
    assert.equal(res._body.viewer.canPublish, true);
  });

  test('PATCH draft returns the page and advice', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: { metaTitle: 'FAQ | RestroBomb' }, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 200);
    assert.equal(res._body.page.draftStatus, 'draft');
    assert.equal(res._body.advice.errors[0].rule, 'brand_repeated');
  });

  test('a stale revision is a 409', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 409);
    assert.match(res._body.error, /someone else/i);
  });

  test('a malformed payload is a 400 carrying violations', async () => {
    const id = await faqId();
    const res = fakeRes();
    await ctrl.updateDraft({ params: { id }, body: { seo: { noindex: 'yes' }, draftRevision: 0 }, user: writer }, res, noNext);
    assert.equal(res._status, 400);
    assert.equal(res._body.violations[0].field, 'noindex');
  });

  test('approving a policy-breaking draft is a 422 carrying violations', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: { canonical: 'https://evil.com/' }, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    await ctrl.transitionPage({ params: { id }, body: { action: 'submit' }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve' }, user: editor }, res, noNext);
    assert.equal(res._status, 422);
    assert.equal(res._body.violations[0].rule, 'canonical_off_domain');
  });

  test('a writer approving is a 403', async () => {
    const id = await faqId();
    await ctrl.updateDraft({ params: { id }, body: { seo: {}, draftRevision: 0 }, user: writer }, fakeRes(), noNext);
    await ctrl.transitionPage({ params: { id }, body: { action: 'submit' }, user: writer }, fakeRes(), noNext);
    const res = fakeRes();
    await ctrl.transitionPage({ params: { id }, body: { action: 'approve' }, user: writer }, res, noNext);
    assert.equal(res._status, 403);
  });

  test('an unknown id is a 404; a malformed id is a 404 too', async () => {
    for (const id of [new mongoose.Types.ObjectId().toString(), 'not-an-id']) {
      const res = fakeRes();
      await ctrl.getPage({ params: { id }, user: writer }, res, noNext);
      assert.equal(res._status, 404, id);
    }
  });
});
```

- [ ] **Step 2: Write the failing feed test**

`server/src/routes/cmsBuild.pages.test.js`:

```js
// The build feed is what the website renders. It must carry live values and
// never a draft — a draft on the live site is the one thing the review gate
// exists to prevent.

import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('GET /api/v1/cms/build/pages', () => {
  let mongoServer, SitePage, app;
  const TOKEN = 'test-build-token';

  before(async () => {
    process.env.CMS_BUILD_TOKEN = TOKEN;
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    SitePage = (await import('../models/SitePage.js')).default;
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
    await SitePage.deleteMany({});
  });

  test('refuses a request without the token', async () => {
    await request(app).get('/api/v1/cms/build/pages').expect(401);
  });

  test('returns live SEO and never the draft', async () => {
    await SitePage.create({
      route: '/faq', schemaKey: 'faq',
      live: { seo: { metaTitle: 'Live title' }, content: null, schemaVersion: 0 },
      draft: { seo: { metaTitle: 'Draft title' }, content: null, schemaVersion: 0 },
      draftStatus: 'in_review',
    });
    const res = await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', TOKEN).expect(200);
    assert.equal(res.body.pages.length, 1);
    const [faq] = res.body.pages;
    assert.deepEqual(Object.keys(faq).sort(), ['content', 'lastAppliedAt', 'route', 'schemaKey', 'schemaVersion', 'seo']);
    assert.equal(faq.seo.metaTitle, 'Live title');
    assert.ok(!JSON.stringify(res.body).includes('Draft title'));
  });

  test('an empty store is a valid, empty feed', async () => {
    const res = await request(app).get('/api/v1/cms/build/pages').set('x-cms-build-token', TOKEN).expect(200);
    assert.deepEqual(res.body, { pages: [] });
  });

  test('preview mode is not available yet', async () => {
    await request(app).get('/api/v1/cms/build/pages?mode=preview').set('x-cms-build-token', TOKEN).expect(400);
  });
});
```

- [ ] **Step 3: Run both to verify they fail**

Run: `cd server && node --test src/controllers/sitePages.controller.test.js src/routes/cmsBuild.pages.test.js`
Expected: FAIL — controller module missing; feed returns 404 for `/pages`.

- [ ] **Step 4: Implement the controller**

`server/src/controllers/sitePages.controller.js`:

```js
import mongoose from 'mongoose';
import * as pages from '../services/sitePage.service.js';
import { canPublish } from '../services/blogPost.service.js';
import { routeEntry } from '../cms/pure/siteRoutes.js';

/**
 * Service errors carry their status (and, for policy/shape failures, the
 * violations). Anything untagged is unexpected and goes to the global handler.
 */
function sendError(res, next, err) {
  if (err.name === 'PolicyError') {
    return res.status(err.status || 422).json({ error: err.message, violations: err.violations });
  }
  if (err.status) return res.status(err.status).json({ error: err.message });
  return next(err);
}

/** A malformed ObjectId would otherwise surface as a 500 CastError. */
const validId = (id) => mongoose.isValidObjectId(id);
const notFound = (res) => res.status(404).json({ error: 'Page not found' });

function summary(page) {
  const entry = routeEntry(page.route) || {};
  return {
    _id: page._id,
    route: page.route,
    label: page.label,
    group: page.group,
    draftStatus: page.draftStatus,
    contentSource: entry.contentSource || 'code',
    wave: entry.wave ?? null,
    hasLiveSeo: !!page.live?.seo,
    lastAppliedAt: page.lastAppliedAt || null,
  };
}

export async function listPages(req, res, next) {
  try {
    const rows = await pages.listPages();
    res.json({ pages: rows.map(summary), viewer: { canPublish: canPublish(req.user) } });
  } catch (err) { sendError(res, next, err); }
}

export async function getPage(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const page = await pages.getPage(req.params.id);
    res.json({ page, entry: routeEntry(page.route), viewer: { canPublish: canPublish(req.user) } });
  } catch (err) { sendError(res, next, err); }
}

export async function updateDraft(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const { seo, content, draftRevision, note } = req.body || {};
    const result = await pages.saveDraft({ pageId: req.params.id, seo, content, draftRevision, actor: req.user, note: note || '' });
    res.json(result);
  } catch (err) { sendError(res, next, err); }
}

export async function transitionPage(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const result = await pages.transitionPage({ pageId: req.params.id, action: req.body?.action, actor: req.user });
    res.json(result);
  } catch (err) { sendError(res, next, err); }
}

export async function listRevisions(req, res, next) {
  try {
    if (!validId(req.params.id)) return notFound(res);
    res.json({ revisions: await pages.listRevisions(req.params.id) });
  } catch (err) { sendError(res, next, err); }
}

export async function restoreRevision(req, res, next) {
  try {
    if (!validId(req.params.id) || !validId(req.params.revisionId)) return notFound(res);
    const page = await pages.restoreRevision({ pageId: req.params.id, revisionId: req.params.revisionId, actor: req.user });
    res.json({ page });
  } catch (err) { sendError(res, next, err); }
}
```

- [ ] **Step 5: Mount the routes**

In `server/src/routes/cms.routes.js`, add the import beside the existing `cms` import:

```js
import * as sitePages from '../controllers/sitePages.controller.js';
```

and, after the `/posts/...` routes and before `/build/latest`, add:

```js
router.get('/pages', ...write(), sitePages.listPages);
router.get('/pages/:id', ...write(), sitePages.getPage);
router.patch('/pages/:id/draft', ...write(), sitePages.updateDraft);
router.post('/pages/:id/transition', ...write(), sitePages.transitionPage);
router.get('/pages/:id/revisions', ...write(), sitePages.listRevisions);
router.post('/pages/:id/revisions/:revisionId/restore', ...write(), sitePages.restoreRevision);
```

- [ ] **Step 6: Add the feed**

In `server/src/routes/cmsBuild.routes.js`, add `import SitePage from '../models/SitePage.js';` beside the `BlogPost` import, and before `export default router;` add:

```js
/**
 * Every page's LIVE SEO and content — what the website's prebuild snapshot
 * reads (website/scripts/fetch-cms-snapshot.mjs). Drafts never appear here.
 * An empty list is valid: every page then renders its code defaults.
 */
router.get('/pages', verifyBuildToken, async (req, res, next) => {
  try {
    if (req.query.mode !== undefined && req.query.mode !== 'live') {
      return res.status(400).json({ error: 'mode must be "live"' });
    }
    const rows = await SitePage.find({}).sort({ order: 1 }).lean();
    res.json({
      pages: rows.map((p) => ({
        route: p.route,
        schemaKey: p.schemaKey,
        schemaVersion: p.live?.schemaVersion || 0,
        seo: p.live?.seo || null,
        content: p.live?.content ?? null,
        lastAppliedAt: p.lastAppliedAt || null,
      })),
    });
  } catch (err) { next(err); }
});
```

- [ ] **Step 7: Run to verify they pass**

Run: `cd server && node --test src/controllers/sitePages.controller.test.js src/routes/cmsBuild.pages.test.js`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add server/src/controllers/sitePages.controller.js server/src/controllers/sitePages.controller.test.js server/src/routes/cms.routes.js server/src/routes/cmsBuild.routes.js server/src/routes/cmsBuild.pages.test.js
git commit -m "feat(cms): superadmin page API and a live-only build feed for page SEO"
```

---

### Task 5: SEO fields on blog posts

**Files:**
- Modify: `server/src/models/BlogPost.js`, `server/src/services/blogPost.service.js:41-44` (`WRITABLE`), `server/src/services/blogPolicy.js`
- Test: `server/src/services/blogPolicy.test.js`, `server/src/services/blogPost.service.test.js` (append)

**Interfaces:**
- Consumes: `checkSeo`, `COMPETITOR_PATTERN` (Task 2).
- Produces: `BlogPost` fields `canonical: String ''`, `ogTitle: String ''`, `ogDescription: String ''`, `ogImage: String ''`, `noindex: Boolean false`; all five in `WRITABLE`; `validateForPublish` reports `checkSeo` errors for those fields. `blogPolicy.js` keeps exporting `COMPETITOR_PATTERN` (now re-exported from pure).

- [ ] **Step 1: Write the failing tests**

Append to `server/src/services/blogPolicy.test.js` (it already imports `test`, `describe`, `assert` and `validateForPublish`; the block defines its own `base` post so it does not depend on the file's other helpers):

```js
describe('validateForPublish — SEO fields', () => {
  const base = {
    slug: 'how-to-reduce-wrong-orders', title: 'How to Reduce Wrong Orders',
    metaTitle: 'How to Reduce Wrong Orders', metaDescription: 'Wrong orders cost money.',
    body: 'Words.', category: 'Operations', date: '2026-03-10', relatedSlugs: [],
  };
  const rulesOf = async (post) => (await validateForPublish(post)).violations.map((v) => `${v.rule}:${v.field}`);

  test('blank SEO fields add no violations', async () => {
    assert.deepEqual(await rulesOf(base), []);
  });

  test('an off-domain canonical blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, canonical: 'https://medium.com/x' }), ['canonical_off_domain:canonical']);
  });

  test('a social title repeating the brand blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, ogTitle: 'Wrong orders | RestroBomb' }), ['brand_repeated:ogTitle']);
  });

  test('a non-https social image blocks publishing', async () => {
    assert.deepEqual(await rulesOf({ ...base, ogImage: 'http://cdn.example/x.png' }), ['og_image_not_https:ogImage']);
  });

  test('metaTitle is still checked once, by the existing rule', async () => {
    assert.deepEqual(await rulesOf({ ...base, metaTitle: 'Beat Petpooja' }), ['competitor_named:metaTitle']);
  });
});
```

Append inside the existing `describe('blogPost.service', ...)` in `server/src/services/blogPost.service.test.js`:

```js
  test('the SEO fields are writable and default to blank', async () => {
    const post = await svc.createPost({ data: goodData(), actor: writer });
    assert.equal(post.canonical, '');
    assert.equal(post.noindex, false);
    const saved = await svc.savePost({
      postId: post._id,
      data: { canonical: 'https://restrobomb.com/blog/x', ogTitle: 'Social', ogDescription: 'Card', ogImage: 'https://cdn/x.png', noindex: true },
      actor: writer,
    });
    assert.equal(saved.canonical, 'https://restrobomb.com/blog/x');
    assert.equal(saved.ogTitle, 'Social');
    assert.equal(saved.ogDescription, 'Card');
    assert.equal(saved.ogImage, 'https://cdn/x.png');
    assert.equal(saved.noindex, true);
  });
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd server && node --test src/services/blogPolicy.test.js src/services/blogPost.service.test.js`
Expected: FAIL — canonical/ogTitle/ogImage violations missing; `post.canonical` is `undefined`.

- [ ] **Step 3: Implement**

`server/src/models/BlogPost.js` — after `heroImage`, add:

```js
    /** SEO overrides. Blank means "derive it": canonical = this post's own
     *  URL, social title/description = metaTitle/metaDescription, social image
     *  = the site default. Rules: server/src/cms/pure/seoRules.js. */
    canonical: { type: String, default: '' },
    ogTitle: { type: String, default: '' },
    ogDescription: { type: String, default: '' },
    ogImage: { type: String, default: '' },
    /** Robots noindex + dropped from the sitemap. Still listed on /blog. */
    noindex: { type: Boolean, default: false },
```

`server/src/services/blogPost.service.js` — replace `WRITABLE`:

```js
const WRITABLE = [
  'slug', 'title', 'metaTitle', 'metaDescription', 'body',
  'category', 'date', 'keywords', 'relatedSlugs', 'heroImage',
  'canonical', 'ogTitle', 'ogDescription', 'ogImage', 'noindex',
];
```

`server/src/services/blogPolicy.js`:
1. Replace `export const COMPETITOR_PATTERN = /\b(Petpooja|DotPe|POSist|Posist|Torqus)\b/;` with:

```js
import { COMPETITOR_PATTERN, checkSeo } from '../cms/pure/seoRules.js';

/** One competitor list for posts and pages alike; see cms/pure/seoRules.js. */
export { COMPETITOR_PATTERN };
```

(Move the `import` to the top of the file with any other imports; keep the `export { ... }` where the old constant was.)

2. In `validateForPublish`, immediately before `const body = String(post?.body ?? '');`, add:

```js
  // The SEO fields added for the pages CMS share the pages' rules. Only the
  // new fields go through checkSeo — metaTitle/metaDescription are already
  // policed above, and checking them twice would report every problem twice.
  const seo = checkSeo(
    { canonical: post?.canonical, ogTitle: post?.ogTitle, ogDescription: post?.ogDescription, ogImage: post?.ogImage },
    { route: `/blog/${post?.slug || ''}` },
  );
  for (const v of seo.errors) add(v.rule, v.field, v.message);
```

- [ ] **Step 4: Run to verify they pass, then run the whole CMS suite**

Run: `cd server && node --test src/services/blogPolicy.test.js src/services/blogPost.service.test.js src/controllers/cms.controller.test.js src/cms/pure/`
Expected: PASS (existing blog tests unchanged and green).

- [ ] **Step 5: Commit**

```bash
git add server/src/models/BlogPost.js server/src/services/blogPost.service.js server/src/services/blogPolicy.js server/src/services/blogPolicy.test.js server/src/services/blogPost.service.test.js
git commit -m "feat(cms): canonical, social and noindex fields on blog posts under the shared SEO rules"
```

---

### Task 6: Website SEO defaults and registry guards

**Files:**
- Create: `website/lib/seo/defaults.js`
- Test: `website/lib/seoDefaults.test.js`, `website/lib/siteRoutes.test.js`

**Interfaces:**
- Consumes: `PAGE_ROUTES` (Task 1), `checkSeo`, `emptySeo` (Task 2), `PRICE_FROM/PRICE_PERIOD/PRICE_LINE` from `server/src/cms/pure/siteConstants.js`.
- Produces: `SEO_DEFAULTS: Record<route, { metaTitle, metaDescription, ogTitle?, ogDescription? }>` — today's live copy for all 20 routes, with the price and outlet count written as `{priceFrom}` / `{outletsLive}`.

This file must stay importable by plain Node (the seed script and tests read it), so: explicit `.js` extensions, no JSON imports, no JSX.

- [ ] **Step 1: Write the failing tests**

`website/lib/siteRoutes.test.js`:

```js
// The CMS registry (server/src/cms/pure/siteRoutes.js) and the page files
// under app/ must describe the same site. A page with no registry entry is a
// page nobody can edit; an entry with no page is an editor editing nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

function pageRoutes(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) pageRoutes(p, out);
    else if (name === 'page.js') {
      const rel = relative(APP, dirname(p)).split(sep).join('/');
      if (rel.includes('[')) continue; // dynamic routes (blog/[slug]) are posts, not pages
      out.push(rel === '' ? '/' : `/${rel}`);
    }
  }
  return out;
}

test('every app/ page has a registry entry and every registry entry has a page', () => {
  assert.deepEqual(pageRoutes(APP).sort(), PAGE_ROUTES.map((r) => r.route).sort());
});
```

`website/lib/seoDefaults.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SEO_DEFAULTS } from './seo/defaults.js';
import { PAGE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { checkSeo, emptySeo } from '../../server/src/cms/pure/seoRules.js';
import * as pure from '../../server/src/cms/pure/siteConstants.js';
import { PRICE_FROM, PRICE_PERIOD, PRICE_LINE } from '../data/pricing.js';

test('there is a default for every page route and nothing else', () => {
  assert.deepEqual(Object.keys(SEO_DEFAULTS).sort(), PAGE_ROUTES.map((r) => r.route).sort());
});

test('every default has a title and a description', () => {
  for (const [route, d] of Object.entries(SEO_DEFAULTS)) {
    assert.ok(d.metaTitle?.trim(), `${route} metaTitle`);
    assert.ok(d.metaDescription?.trim(), `${route} metaDescription`);
  }
});

test('every default passes the rules the CMS will enforce — the seed copies them into live', () => {
  for (const [route, d] of Object.entries(SEO_DEFAULTS)) {
    const { errors } = checkSeo({ ...emptySeo(), ...d }, { route });
    assert.deepEqual(errors, [], `${route}: ${errors.map((e) => e.message).join('; ')}`);
  }
});

test('the server’s copy of the price matches the site’s', () => {
  assert.equal(pure.PRICE_FROM, PRICE_FROM);
  assert.equal(pure.PRICE_PERIOD, PRICE_PERIOD);
  assert.equal(pure.PRICE_LINE, PRICE_LINE);
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd website && node --test lib/siteRoutes.test.js lib/seoDefaults.test.js`
Expected: `siteRoutes.test.js` PASSES already (registry matches today's pages — if it fails, the registry in Task 1 is wrong; fix it there). `seoDefaults.test.js` FAILS — `Cannot find module './seo/defaults.js'`.

- [ ] **Step 3: Implement `website/lib/seo/defaults.js`**

The strings are today's `export const metadata` values, copied exactly. Where the Twitter description differed from the OG description, the OG one wins (the spec gives Twitter the same copy as Open Graph).

```js
/**
 * Each page's SEO as the code ships it. Two jobs:
 *  - the fallback for any field the CMS leaves blank (lib/seo/meta.js);
 *  - the starting values the seed copies into each SitePage's live.seo
 *    (scripts/seed-site-pages.mjs), so editors start from the real text.
 *
 * Plain data, importable by plain Node: .js extensions, no JSON, no JSX.
 * The price and the outlet count are tokens, resolved at build time.
 * No "| RestroBomb" in any title — the root layout template appends it.
 */

import { PLATFORM } from '../../data/platformPages.js';
import { SEGMENTS } from '../../data/segments.js';
import { COMPETITORS } from '../../data/competitors.js';

const fromData = (metaTitle, metaDescription) => ({ metaTitle, metaDescription });

export const SEO_DEFAULTS = {
  '/': {
    metaTitle: 'RestroBomb — One System to Run Your Entire Restaurant',
    metaDescription: 'Billing, QR ordering, kitchen display, live inventory and AI insights — one system for cafes, QSRs and restaurants across India. Live in {outletsLive}+ outlets. Book a demo.',
  },
  '/pricing': {
    metaTitle: 'Pricing — From {priceFrom} a Year, Quoted Per Outlet',
    metaDescription: 'Starts at {priceFrom} a year. Priced per outlet with unlimited devices and staff, no setup fee and no per-order commission. Fifteen minutes and you get one number for the year.',
    ogTitle: 'RestroBomb pricing — from {priceFrom} a year',
    ogDescription: 'Priced per outlet. Unlimited devices and staff, no setup fee, no commission. One number for the year, after fifteen minutes on your actual menu.',
  },
  '/book-demo': {
    metaTitle: 'Book a Demo',
    metaDescription: 'Book a free 15-minute RestroBomb demo for your cafe or restaurant. We’ll take an order by voice while you watch. Same-day callback.',
  },
  '/roi-calculator': {
    metaTitle: 'What Your Current Software Costs You in a Year',
    metaDescription: 'Add up the licence, anything paid up front and any commission, and see the annual figure and the cost per order. Software cost only — nothing about it is estimated.',
    ogTitle: 'What your current software costs you in a year',
    ogDescription: 'The licence, the up-front and the commission, added up on your own numbers. No estimated revenue uplift, because we have not measured one.',
  },
  '/features/qr-ordering': fromData(PLATFORM['qr-ordering'].metaTitle, PLATFORM['qr-ordering'].metaDescription),
  '/features/kitchen-display': fromData(PLATFORM['kitchen-display'].metaTitle, PLATFORM['kitchen-display'].metaDescription),
  '/features/inventory': fromData(PLATFORM.inventory.metaTitle, PLATFORM.inventory.metaDescription),
  '/features/analytics': fromData(PLATFORM.analytics.metaTitle, PLATFORM.analytics.metaDescription),
  '/features/ai-engine': {
    metaTitle: 'The Brain — AI that acts on your restaurant’s own numbers',
    metaDescription: 'Not a reports tab. RestroBomb’s brain reads the database that just billed your table, ranks what it finds by the rupees at stake, and attaches the button. See the twelve skills and exactly what it is allowed to do without asking.',
    ogDescription: 'Twelve skills, a day in the life, and the permission model in full.',
  },
  '/for/cafes': fromData(SEGMENTS.cafes.meta.title, SEGMENTS.cafes.meta.description),
  '/for/restaurants': fromData(SEGMENTS.restaurants.meta.title, SEGMENTS.restaurants.meta.description),
  '/vs/petpooja': fromData(COMPETITORS.petpooja.metaTitle, COMPETITORS.petpooja.metaDescription),
  '/vs/dotpe': fromData(COMPETITORS.dotpe.metaTitle, COMPETITORS.dotpe.metaDescription),
  '/vs/posist': fromData(COMPETITORS.posist.metaTitle, COMPETITORS.posist.metaDescription),
  '/faq': {
    metaTitle: 'Questions — Setup, Price, and What It Actually Does',
    metaDescription: 'How long it takes to go live, what it costs per outlet, what happens when the internet drops, how the kitchen board and inventory work, and how to switch.',
    ogTitle: 'RestroBomb — questions people actually ask',
    ogDescription: 'Setup, price, what happens when the internet drops, how the kitchen board and inventory work, and how switching goes.',
  },
  '/glossary': {
    metaTitle: 'Glossary — KOT, KDS, BOM, Par Level and the Rest',
    metaDescription: 'Plain definitions of the terms restaurant software uses: KOT, KDS, POS, BOM, par level, food cost percentage, variance, AOV, table turnover and more.',
    ogTitle: 'Restaurant glossary — the words the software uses',
    ogDescription: 'Plain definitions of KOT, KDS, POS, BOM, par level, food cost percentage, variance and the rest.',
  },
  '/blog': {
    metaTitle: 'Writing — Restaurant Operations, From People Who Run the Software',
    metaDescription: 'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory that counts itself, and what the numbers are actually telling you.',
    ogTitle: 'RestroBomb — writing on restaurant operations',
    ogDescription: 'Notes on running an Indian cafe or restaurant: QR ordering, the kitchen pass, inventory, and reading your own numbers.',
  },
  '/chotu': {
    metaTitle: 'Chotu — The Restaurant Software You Talk To',
    metaDescription: 'Say “Suno Chotu” and he takes the order. Then he speaks first — into your chef’s ear, by name, and keeps asking until somebody answers. Hear the real voice.',
    ogTitle: 'Chotu — the restaurant software you talk to',
    ogDescription: 'He takes the order, asks the kitchen himself, and never goes quiet. One ticket from the floor to the tandoor and back, in his real voice.',
  },
  '/privacy': {
    metaTitle: 'Privacy — What We Collect, and Whose It Is',
    metaDescription: 'What we collect about you, what we hold on behalf of your restaurant about its diners, who else sees it, how long it is kept, and how to get it back.',
    ogTitle: 'RestroBomb privacy policy',
    ogDescription: 'What we collect, whose data is whose under the DPDP Act, who else sees it, and how long it is kept.',
  },
  '/terms': {
    metaTitle: 'Terms — What We Provide, and What Happens If You Leave',
    metaDescription: 'The agreement between your restaurant and RestroBomb: what we provide, how billing works, what your data is and how to take it with you, and the limits of what we promise.',
    ogTitle: 'RestroBomb terms of service',
    ogDescription: 'What we provide, how billing works, what your data is, and the limits of what we promise.',
  },
};
```

Before moving on, diff each literal above against the `metadata` export of its page file (`git grep -n "title:\|description:" website/app`) — the copy must be byte-identical apart from the two token substitutions (`₹6,500` → `{priceFrom}` in `/pricing`, the interpolated count → `{outletsLive}` in `/`).

- [ ] **Step 4: Run to verify they pass**

Run: `cd website && node --test lib/siteRoutes.test.js lib/seoDefaults.test.js lib/pricing.test.js`
Expected: PASS. (`/vs/*` defaults name competitors — allowed by the `/vs/` exemption; `/for/cafes` and `/vs/petpooja|posist` state `₹6,500`, which equals `PRICE_FROM`.)

- [ ] **Step 5: Commit**

```bash
git add website/lib/seo/defaults.js website/lib/seoDefaults.test.js website/lib/siteRoutes.test.js
git commit -m "feat(website): per-route SEO defaults and guards tying the CMS registry to app/"
```

---

### Task 7: Prebuild snapshot

**Files:**
- Create: `website/scripts/fetch-cms-snapshot.mjs`
- Modify: `website/package.json` (scripts), `website/.gitignore`
- Test: `website/lib/cmsSnapshot.test.js`

**Interfaces:**
- Consumes: `SITE_ROUTES`, `routeEntry` (Task 1), `checkSeo` (Task 2), feed shape (Task 4).
- Produces:
  - `DEFAULT_SNAPSHOT_PATH` = `website/.cms/pages.json`
  - `validatePages(pages) → { problems: string[], kept: Page[] }`
  - `fetchSnapshot({ url, token, out, fetchImpl }) → Promise<{ out, count }>` — throws on any failure, **having deleted `out` first**
  - Snapshot file: `{ fetchedAt, routes: SITE_ROUTES, pages: [{ route, schemaKey, schemaVersion, seo, content, lastAppliedAt }] }`
  - npm: `prebuild` and `predev` run it.

- [ ] **Step 1: Write the failing test**

`website/lib/cmsSnapshot.test.js`:

```js
// The snapshot is the build's only view of the CMS pages. Every failure must
// leave NO snapshot behind — a stale file from an earlier run would let a
// broken build quietly ship yesterday's SEO.

import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { fetchSnapshot, validatePages } from '../scripts/fetch-cms-snapshot.mjs';

const feed = (pages, { status = 200 } = {}) => async (url, init) => {
  feed.lastUrl = url;
  feed.lastHeaders = init.headers;
  return { ok: status < 300, status, statusText: 'x', json: async () => ({ pages }) };
};

describe('fetchSnapshot', () => {
  let out;
  beforeEach(() => {
    out = join(mkdtempSync(join(tmpdir(), 'cms-snap-')), 'pages.json');
    writeFileSync(out, '{"stale":true}');
  });

  const opts = (fetchImpl) => ({ url: 'http://cms.test/api/v1/cms/build/', token: 't0k', out, fetchImpl });

  test('writes routes and pages, and asks the feed with the token', async () => {
    const { count } = await fetchSnapshot(opts(feed([{ route: '/faq', schemaKey: 'faq', schemaVersion: 0, seo: { metaTitle: 'FAQ' }, content: null, lastAppliedAt: null }])));
    assert.equal(count, 1);
    assert.equal(feed.lastUrl, 'http://cms.test/api/v1/cms/build/pages');
    assert.equal(feed.lastHeaders['x-cms-build-token'], 't0k');
    const snap = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(snap.routes.length, 21);
    assert.equal(snap.pages[0].seo.metaTitle, 'FAQ');
  });

  test('an empty feed is a valid snapshot', async () => {
    await fetchSnapshot(opts(feed([])));
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).pages, []);
  });

  test('a failed fetch throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(feed([], { status: 502 }))), /502/);
    assert.equal(existsSync(out), false);
  });

  test('a network error throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot(opts(async () => { throw new Error('ECONNREFUSED'); })), /ECONNREFUSED/);
    assert.equal(existsSync(out), false);
  });

  test('missing env throws and leaves no snapshot', async () => {
    await assert.rejects(() => fetchSnapshot({ url: '', token: '', out, fetchImpl: feed([]) }), /CMS_BUILD_URL/);
    assert.equal(existsSync(out), false);
  });

  test('a policy violation fails the build and leaves no snapshot', async () => {
    await assert.rejects(
      () => fetchSnapshot(opts(feed([{ route: '/faq', seo: { canonical: 'https://evil.com/' } }]))),
      /\/faq: Canonical/,
    );
    assert.equal(existsSync(out), false);
  });
});

describe('validatePages', () => {
  test('pages for routes the registry does not know are dropped, not fatal', () => {
    const { problems, kept } = validatePages([{ route: '/gone', seo: null }, { route: '/faq', seo: null }]);
    assert.deepEqual(problems, []);
    assert.deepEqual(kept.map((p) => p.route), ['/faq']);
  });

  test('a non-array feed is a problem', () => {
    assert.equal(validatePages(undefined).problems.length, 1);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd website && node --test lib/cmsSnapshot.test.js`
Expected: FAIL — `Cannot find module '../scripts/fetch-cms-snapshot.mjs'`.

- [ ] **Step 3: Implement `website/scripts/fetch-cms-snapshot.mjs`**

```js
#!/usr/bin/env node
/**
 * prebuild / predev: fetch every page's live SEO (and, from Plan 2, content)
 * from the CMS once, check it with the same rules the server enforces, and
 * write website/.cms/pages.json for the build to read from disk.
 *
 * Why a separate step instead of fetching inside Next: a fetch in a Server
 * Component is patched by Next (static bailout under output:'export', and a
 * Data Cache that persists between builds on the VPS). A plain Node script
 * before `next build` is invisible to both, runs once rather than per worker,
 * and — unlike the Next bundle — can import server/src/cms/pure/ directly,
 * so the rules here are the server's rules, not a copy.
 *
 * Every failure deletes the snapshot before throwing. A stale snapshot left
 * behind would let a failed fetch ship the previous run's SEO silently.
 */

import { mkdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SITE_ROUTES, routeEntry } from '../../server/src/cms/pure/siteRoutes.js';
import { checkSeo } from '../../server/src/cms/pure/seoRules.js';

const WEBSITE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SNAPSHOT_PATH = join(WEBSITE_DIR, '.cms', 'pages.json');
const TIMEOUT_MS = 30_000;

export function validatePages(pages) {
  if (!Array.isArray(pages)) return { problems: ['the CMS feed did not return a pages array'], kept: [] };

  const problems = [];
  const kept = [];
  for (const p of pages) {
    if (!routeEntry(p?.route)) {
      console.warn(`[cms] ignoring a page for unknown route "${p?.route}"`);
      continue;
    }
    if (p.seo) {
      for (const e of checkSeo(p.seo, { route: p.route }).errors) problems.push(`${p.route}: ${e.message}`);
    }
    kept.push({
      route: p.route,
      schemaKey: p.schemaKey ?? '',
      schemaVersion: p.schemaVersion ?? 0,
      seo: p.seo ?? null,
      content: p.content ?? null,
      lastAppliedAt: p.lastAppliedAt ?? null,
    });
  }

  for (const r of SITE_ROUTES) {
    if (r.contentSource === 'cms' && !kept.some((k) => k.route === r.route && k.content)) {
      problems.push(`${r.route}: served from the CMS, but the CMS has no content for it`);
    }
  }
  return { problems, kept };
}

export async function fetchSnapshot({
  url = process.env.CMS_BUILD_URL,
  token = process.env.CMS_BUILD_TOKEN,
  out = process.env.CMS_SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH,
  fetchImpl = fetch,
} = {}) {
  await rm(out, { force: true });
  if (!url || !token) throw new Error('CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site');

  const res = await fetchImpl(`${url.replace(/\/$/, '')}/pages`, {
    headers: { 'x-cms-build-token': token },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`CMS page fetch failed: ${res.status} ${res.statusText}`);

  const { pages } = await res.json();
  const { problems, kept } = validatePages(pages);
  if (problems.length) throw new Error(`CMS pages failed validation:\n  - ${problems.join('\n  - ')}`);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, JSON.stringify({ fetchedAt: new Date().toISOString(), routes: SITE_ROUTES, pages: kept }, null, 2));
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

- [ ] **Step 4: Wire it into npm and git**

`website/package.json` — in `"scripts"`, add these two lines directly above `"build"`:

```json
    "prebuild": "node scripts/fetch-cms-snapshot.mjs",
    "predev": "node scripts/fetch-cms-snapshot.mjs",
```

`website/.gitignore` — after the `/current` line, add:

```
# CMS page snapshot written by scripts/fetch-cms-snapshot.mjs before every
# build and dev run. Generated from the live CMS; never source.
/.cms/
```

- [ ] **Step 5: Run to verify it passes**

Run: `cd website && node --test lib/cmsSnapshot.test.js`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add website/scripts/fetch-cms-snapshot.mjs website/lib/cmsSnapshot.test.js website/package.json website/.gitignore
git commit -m "feat(website): prebuild snapshot of CMS pages, validated with the server's own rules"
```

---

### Task 8: `pageMetadata` / `postMetadata`

**Files:**
- Create: `website/lib/content.js`, `website/lib/seo/tokens.js`, `website/lib/seo/meta.js`
- Test: `website/lib/seoMeta.test.js`

**Interfaces:**
- Consumes: snapshot file (Task 7), `SEO_DEFAULTS` (Task 6).
- Produces:
  - `content.js`: `snapshotPath() → string`, `readSnapshot() → { routes, pages: Map<route, Page> }` (throws a clear error if missing), `pageRecord(route) → Page|null`, `siteRoutes() → SITE_ROUTES`, `_resetSnapshotForTests()`
  - `tokens.js`: `tokenValues(route) → { priceFrom, pricePeriod, priceLine, outletsLive, competitorName? }`, `resolveTokens(text, values) → string` (throws on an unknown token)
  - `meta.js`: `SITE_URL`, `DEFAULT_OG_IMAGE`, `buildMetadata({ path, seo, defaults, values, type, publishedTime }) → Metadata`, `pageMetadata(route, { values }?) → Metadata`, `postMetadata(post) → Metadata`

Rules `buildMetadata` implements (from the spec, "Website rendering → Metadata"):
- Each field: CMS value if non-blank, else default. Tokens resolved when `values` is given (pages), never for posts.
- `alternates.canonical`: always absolute. A custom value is used only if it matches the own-domain rule; anything else falls back to self. (The server already refuses such a value; this is defence in depth, so a bad value can never reach a `<head>`.)
- `openGraph`: `{ type, url: canonical, title: ogTitle || title, description: ogDescription || description, images, siteName: 'RestroBomb', locale: 'en_IN', publishedTime? }`.
- `twitter`: `{ card: 'summary_large_image', title, description, images }` — the Open Graph title/description/image.
- `robots: { index: false, follow: true }` only when `seo.noindex === true`.

- [ ] **Step 1: Write the failing test**

`website/lib/seoMeta.test.js`:

```js
import { test, describe, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildMetadata, pageMetadata, postMetadata, DEFAULT_OG_IMAGE } from './seo/meta.js';
import { resolveTokens, tokenValues } from './seo/tokens.js';
import { _resetSnapshotForTests } from './content.js';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const VALUES = { priceFrom: '₹6,500', pricePeriod: 'a year', priceLine: 'Starts at ₹6,500 a year', outletsLive: 31 };
const DEFAULTS = { metaTitle: 'Default title', metaDescription: 'Default description', ogTitle: 'Default social' };

describe('resolveTokens', () => {
  test('replaces known tokens', () => {
    assert.equal(resolveTokens('From {priceFrom}, {outletsLive}+ outlets', VALUES), 'From ₹6,500, 31+ outlets');
  });
  test('an unknown token fails loudly', () => {
    assert.throws(() => resolveTokens('{nope}', VALUES), /\{nope\}/);
  });
  test('tokenValues reads the price and the live outlet count; /vs/ pages get the vendor name', () => {
    const v = tokenValues('/vs/dotpe');
    assert.equal(v.priceFrom, '₹6,500');
    assert.equal(typeof v.outletsLive, 'number');
    assert.equal(v.competitorName, 'DotPe');
    assert.equal(tokenValues('/faq').competitorName, undefined);
  });
});

describe('buildMetadata', () => {
  test('blank CMS fields fall back to defaults field by field', () => {
    const md = buildMetadata({ path: '/faq', seo: { metaTitle: 'CMS title', metaDescription: '  ' }, defaults: DEFAULTS, values: VALUES });
    assert.equal(md.title, 'CMS title');
    assert.equal(md.description, 'Default description');
    assert.equal(md.openGraph.title, 'Default social');
  });

  test('no seo at all renders the defaults', () => {
    const md = buildMetadata({ path: '/faq', seo: null, defaults: DEFAULTS, values: VALUES });
    assert.equal(md.title, 'Default title');
  });

  test('canonical is always absolute, and an off-domain value never renders', () => {
    assert.equal(buildMetadata({ path: '/faq', seo: {}, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/faq');
    assert.equal(buildMetadata({ path: '/', seo: {}, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/');
    assert.equal(buildMetadata({ path: '/faq', seo: { canonical: 'https://restrobomb.com/questions' }, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/questions');
    assert.equal(buildMetadata({ path: '/faq', seo: { canonical: 'https://evil.com/' }, defaults: DEFAULTS }).alternates.canonical, 'https://restrobomb.com/faq');
  });

  test('social title/description fall back to meta; twitter mirrors open graph', () => {
    const md = buildMetadata({ path: '/x', seo: {}, defaults: { metaTitle: 'T', metaDescription: 'D' } });
    assert.equal(md.openGraph.title, 'T');
    assert.equal(md.openGraph.description, 'D');
    assert.equal(md.openGraph.url, 'https://restrobomb.com/x');
    assert.deepEqual(md.openGraph.images, [DEFAULT_OG_IMAGE]);
    assert.deepEqual(md.twitter, { card: 'summary_large_image', title: 'T', description: 'D', images: ['/og.png'] });
  });

  test('a custom social image replaces the default everywhere', () => {
    const md = buildMetadata({ path: '/x', seo: { ogImage: 'https://cdn/x.png' }, defaults: DEFAULTS });
    assert.deepEqual(md.openGraph.images, [{ url: 'https://cdn/x.png' }]);
    assert.deepEqual(md.twitter.images, ['https://cdn/x.png']);
  });

  test('noindex adds robots; otherwise there is no robots key', () => {
    assert.deepEqual(buildMetadata({ path: '/x', seo: { noindex: true }, defaults: DEFAULTS }).robots, { index: false, follow: true });
    assert.equal('robots' in buildMetadata({ path: '/x', seo: { noindex: false }, defaults: DEFAULTS }), false);
  });

  test('tokens resolve in every text field', () => {
    const md = buildMetadata({ path: '/pricing', seo: { ogDescription: '{priceLine}' }, defaults: { metaTitle: 'From {priceFrom}', metaDescription: 'x' }, values: VALUES });
    assert.equal(md.title, 'From ₹6,500');
    assert.equal(md.openGraph.description, 'Starts at ₹6,500 a year');
  });
});

describe('pageMetadata and postMetadata', () => {
  const dir = mkdtempSync(join(tmpdir(), 'seo-meta-'));
  const snap = join(dir, 'pages.json');

  beforeEach(() => {
    process.env.CMS_SNAPSHOT_PATH = snap;
    _resetSnapshotForTests();
  });
  after(() => {
    delete process.env.CMS_SNAPSHOT_PATH;
    _resetSnapshotForTests();
  });

  test('pageMetadata merges the snapshot over the route’s defaults', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [{ route: '/faq', seo: { metaTitle: 'Edited in the CMS' } }] }));
    const md = pageMetadata('/faq', { values: VALUES });
    assert.equal(md.title, 'Edited in the CMS');
    assert.match(md.description, /How long it takes to go live/);
    assert.equal(md.alternates.canonical, 'https://restrobomb.com/faq');
  });

  test('a route with no CMS record renders its defaults', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [] }));
    assert.equal(pageMetadata('/pricing', { values: VALUES }).title, 'Pricing — From ₹6,500 a Year, Quoted Per Outlet');
  });

  test('an unknown route is a programming error', () => {
    writeFileSync(snap, JSON.stringify({ routes: SITE_ROUTES, pages: [] }));
    assert.throws(() => pageMetadata('/nope', { values: VALUES }), /\/nope/);
  });

  test('a missing snapshot says how to make one', () => {
    process.env.CMS_SNAPSHOT_PATH = join(dir, 'missing.json');
    _resetSnapshotForTests();
    assert.throws(() => pageMetadata('/faq', { values: VALUES }), /fetch-cms-snapshot/);
  });

  test('postMetadata: article type, publish date, the post’s own SEO fields, no token resolution', () => {
    const md = postMetadata({ slug: 'wrong-orders', metaTitle: 'Wrong {orders}', metaDescription: 'D', date: '2026-03-10', ogTitle: '', noindex: true });
    assert.equal(md.title, 'Wrong {orders}');
    assert.equal(md.openGraph.type, 'article');
    assert.equal(md.openGraph.publishedTime, '2026-03-10');
    assert.equal(md.alternates.canonical, 'https://restrobomb.com/blog/wrong-orders');
    assert.deepEqual(md.robots, { index: false, follow: true });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd website && node --test lib/seoMeta.test.js`
Expected: FAIL — `Cannot find module './seo/meta.js'`.

- [ ] **Step 3: Implement `website/lib/content.js`**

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

export function _resetSnapshotForTests() {
  cached = null;
}
```

- [ ] **Step 4: Implement `website/lib/seo/tokens.js`**

```js
/**
 * Resolves the CMS {tokens} to the values the code owns. Which tokens are
 * legal where is decided by server/src/cms/pure/tokens.js at save time; here
 * an unknown token is a bug that fails the build rather than printing
 * "{something}" into a page title.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PRICE_FROM, PRICE_PERIOD, PRICE_LINE } from '../../data/pricing.js';
import { COMPETITORS } from '../../data/competitors.js';

export function tokenValues(route = '') {
  // Read, not imported: plain Node refuses a JSON import without an import
  // attribute, and this file must work under both Node and Next.
  const stats = JSON.parse(readFileSync(join(process.cwd(), 'data', 'stats.json'), 'utf8'));
  const values = { priceFrom: PRICE_FROM, pricePeriod: PRICE_PERIOD, priceLine: PRICE_LINE, outletsLive: stats.outletsLive };
  if (route.startsWith('/vs/')) {
    const vendor = COMPETITORS[route.slice('/vs/'.length)];
    if (vendor) values.competitorName = vendor.name;
  }
  return values;
}

export function resolveTokens(text, values) {
  return String(text ?? '').replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (match, name) => {
    if (!values || !(name in values)) throw new Error(`Unknown token {${name}} in "${text}"`);
    return String(values[name]);
  });
}
```

- [ ] **Step 5: Implement `website/lib/seo/meta.js`**

```js
/**
 * Every page's and post's <head> metadata, built one way. Next writes the
 * result into each page's static HTML at build time.
 *
 * The rules mirror server/src/cms/pure/seoRules.js; the canonical guard is
 * repeated here on purpose, so an off-domain canonical can never reach a
 * page even if one got past the server.
 */

import { SEO_DEFAULTS } from './defaults.js';
import { resolveTokens, tokenValues } from './tokens.js';
import { pageRecord } from '../content.js';

export const SITE_URL = 'https://restrobomb.com';
export const DEFAULT_OG_IMAGE = { url: '/og.png', width: 1200, height: 630, alt: 'RestroBomb — the restaurant OS with a brain' };
const OWN_DOMAIN = /^https:\/\/restrobomb\.com(\/\S*)?$/;

function field(seo, key, fallback) {
  const value = typeof seo?.[key] === 'string' ? seo[key].trim() : '';
  return value || fallback || '';
}

export function buildMetadata({ path, seo, defaults = {}, values = null, type = 'website', publishedTime }) {
  const r = (text) => (values ? resolveTokens(text, values) : text);

  const title = r(field(seo, 'metaTitle', defaults.metaTitle));
  const description = r(field(seo, 'metaDescription', defaults.metaDescription));
  const custom = field(seo, 'canonical');
  const canonical = custom && OWN_DOMAIN.test(custom) ? custom : `${SITE_URL}${path}`;
  const ogTitle = r(field(seo, 'ogTitle', defaults.ogTitle)) || title;
  const ogDescription = r(field(seo, 'ogDescription', defaults.ogDescription)) || description;
  const image = field(seo, 'ogImage', defaults.ogImage);
  const images = image ? [{ url: image }] : [DEFAULT_OG_IMAGE];

  const metadata = {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      type,
      url: canonical,
      title: ogTitle,
      description: ogDescription,
      images,
      siteName: 'RestroBomb',
      locale: 'en_IN',
      ...(publishedTime ? { publishedTime } : {}),
    },
    twitter: { card: 'summary_large_image', title: ogTitle, description: ogDescription, images: images.map((i) => i.url) },
  };
  if (seo?.noindex === true) metadata.robots = { index: false, follow: true };
  return metadata;
}

export function pageMetadata(route, { values = tokenValues(route) } = {}) {
  const defaults = SEO_DEFAULTS[route];
  if (!defaults) throw new Error(`No SEO defaults for route "${route}" — add it to lib/seo/defaults.js`);
  return buildMetadata({ path: route, seo: pageRecord(route)?.seo, defaults, values });
}

/** Posts carry their own SEO fields and never use tokens. */
export function postMetadata(post) {
  return buildMetadata({
    path: `/blog/${post.slug}`,
    seo: post,
    type: 'article',
    publishedTime: post.date || undefined,
  });
}
```

- [ ] **Step 6: Run to verify it passes**

Run: `cd website && node --test lib/seoMeta.test.js`
Expected: PASS. (The `unknown route` test throws from `SEO_DEFAULTS` lookup before reading the snapshot; the `missing snapshot` test reaches `readSnapshot` because `/faq` has defaults.)

- [ ] **Step 7: Commit**

```bash
git add website/lib/content.js website/lib/seo/tokens.js website/lib/seo/meta.js website/lib/seoMeta.test.js
git commit -m "feat(website): one metadata builder for every page and post, merging CMS SEO over defaults"
```

---

### Task 9: Every page on `pageMetadata`, plus a local stub CMS to build against

**Files:**
- Create: `website/scripts/stub-cms.mjs`
- Modify (metadata export only): `website/app/page.js`, `app/pricing/page.js`, `app/book-demo/page.js`, `app/roi-calculator/page.js`, `app/features/{qr-ordering,kitchen-display,inventory,analytics,ai-engine}/page.js`, `app/for/{cafes,restaurants}/page.js`, `app/vs/{petpooja,dotpe,posist}/page.js`, `app/faq/page.js`, `app/glossary/page.js`, `app/blog/page.js`, `app/chotu/page.js`, `app/privacy/page.js`, `app/terms/page.js`, `app/blog/[slug]/page.js`

**Interfaces:**
- Consumes: `pageMetadata(route)`, `postMetadata(post)` (Task 8), `fetchPostBySlug` (existing `lib/cms.js`).
- Produces: `scripts/stub-cms.mjs` — an HTTP server on `127.0.0.1:${STUB_CMS_PORT || 4545}` answering `GET /posts` and `GET /pages` for token `stub`. `/pages` serves the JSON array in the file named by `STUB_CMS_PAGES` (default: `[]`). Plans 3–5 reuse it for the code-vs-cms HTML diff.

No page renders differently in this task except that every page now carries a complete, absolute set of canonical / Open Graph / Twitter tags (the spec's consistency fix). Copy is unchanged.

- [ ] **Step 1: Create the stub CMS**

`website/scripts/stub-cms.mjs`:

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
 */

import http from 'node:http';
import { readFileSync } from 'node:fs';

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

const pages = () => (process.env.STUB_CMS_PAGES ? JSON.parse(readFileSync(process.env.STUB_CMS_PAGES, 'utf8')) : []);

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
```

- [ ] **Step 2: Record today's head tags as the baseline**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
npm ci
node scripts/stub-cms.mjs &   # leave running for this task
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npx next build
mkdir -p /tmp/rb-seo-baseline && for f in $(cd out && find . -name '*.html' -not -path './blog/*'); do
  mkdir -p "/tmp/rb-seo-baseline/$(dirname "$f")"
  grep -o '<title>[^<]*</title>\|<meta name="description"[^>]*>\|<link rel="canonical"[^>]*>' "out/$f" > "/tmp/rb-seo-baseline/$f.head"
done
```

(`npx next build` skips the `prebuild` hook on purpose here — this is the pre-change baseline. It still needs the stub for the blog feed.)

Expected: build succeeds; `/tmp/rb-seo-baseline/pricing.html.head` contains `<title>Pricing — From ₹6,500 a Year, Quoted Per Outlet | RestroBomb</title>`.

- [ ] **Step 3: Convert every static page**

In each file below, **delete the whole `export const metadata = { … };` block** and add, next to the other imports, the import line; then add the `generateMetadata` line where the block was. Afterwards, delete any constant the block alone used (listed per file) — run `npx eslint <file>` to confirm nothing is left unused.

| File | Import line | Replacement | Also delete |
|---|---|---|---|
| `app/page.js` | `import { pageMetadata } from '../lib/seo/meta.js';` | `export const generateMetadata = () => pageMetadata('/');` | the `stats` import **only if** nothing else in the file uses `stats` |
| `app/pricing/page.js` | `import { pageMetadata } from '../../lib/seo/meta.js';` | `export const generateMetadata = () => pageMetadata('/pricing');` | — |
| `app/book-demo/page.js` | same depth as pricing | `… pageMetadata('/book-demo');` | — |
| `app/roi-calculator/page.js` | same | `… pageMetadata('/roi-calculator');` | — |
| `app/faq/page.js` | same | `… pageMetadata('/faq');` | — |
| `app/glossary/page.js` | same | `… pageMetadata('/glossary');` | — |
| `app/blog/page.js` | same | `… pageMetadata('/blog');` | `const BLOG_URL` |
| `app/chotu/page.js` | same | `… pageMetadata('/chotu');` | — |
| `app/privacy/page.js` | same | `… pageMetadata('/privacy');` | — |
| `app/terms/page.js` | same | `… pageMetadata('/terms');` | — |
| `app/features/qr-ordering/page.js` | `import { pageMetadata } from '../../../lib/seo/meta.js';` | `… pageMetadata('/features/qr-ordering');` | `const url` |
| `app/features/kitchen-display/page.js` | same depth | `… pageMetadata('/features/kitchen-display');` | `const url` |
| `app/features/inventory/page.js` | same | `… pageMetadata('/features/inventory');` | `const url` |
| `app/features/analytics/page.js` | same | `… pageMetadata('/features/analytics');` | `const url` |
| `app/features/ai-engine/page.js` | same | `… pageMetadata('/features/ai-engine');` | `const url`, and the unused `SITE` import |
| `app/for/cafes/page.js` | same | `… pageMetadata('/for/cafes');` | — (`SEGMENTS` is still used by the component) |
| `app/for/restaurants/page.js` | same | `… pageMetadata('/for/restaurants');` | — |
| `app/vs/petpooja/page.js` | same | `… pageMetadata('/vs/petpooja');` | `const url` (`page` is still used) |
| `app/vs/dotpe/page.js` | same | `… pageMetadata('/vs/dotpe');` | `const url` |
| `app/vs/posist/page.js` | same | `… pageMetadata('/vs/posist');` | `const url` |

For example, `app/for/cafes/page.js` becomes exactly:

```js
import SegmentPage from '../../../components/site/SegmentPage';
import { SEGMENTS } from '../../../data/segments';
import { pageMetadata } from '../../../lib/seo/meta.js';

export const generateMetadata = () => pageMetadata('/for/cafes');

export default function Page() {
  return <SegmentPage data={SEGMENTS.cafes} />;
}
```

Keep any explanatory comment that sat above a metadata block only if it still describes something in the file; the "No | RestroBomb" comments now belong to `lib/seo/defaults.js` and can go.

- [ ] **Step 4: Convert the blog post page**

In `app/blog/[slug]/page.js`, add `import { postMetadata } from '../../../lib/seo/meta.js';` and replace the whole `generateMetadata` function with:

```js
export async function generateMetadata({ params }) {
  const { slug } = await params;
  const post = await fetchPostBySlug(slug);
  if (!post) return {};
  return postMetadata(post);
}
```

- [ ] **Step 5: Confirm no page still hand-writes metadata**

Run: `cd website && grep -rln "export const metadata" app | grep -v "^app/layout.js$"`
Expected: no output (only the root layout keeps its static `metadata`).

- [ ] **Step 6: Build through the real pipeline and compare with the baseline**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
for f in $(cd /tmp/rb-seo-baseline && find . -name '*.head'); do
  html="out/${f%.head}"
  diff <(grep -o '<title>[^<]*</title>\|<meta name="description"[^>]*>' "$html") \
       <(grep -o '<title>[^<]*</title>\|<meta name="description"[^>]*>' "/tmp/rb-seo-baseline/$f") \
    || echo "CHANGED: $html"
done
grep -o '<link rel="canonical"[^>]*>' out/for/cafes.html out/book-demo.html out/index.html
grep -c 'property="og:title"\|name="twitter:title"' out/for/cafes.html out/book-demo.html
```

Expected:
- `npm run build` prints `[cms] snapshot: 0 page(s) → …/.cms/pages.json` and succeeds.
- The loop prints **no** `CHANGED:` line — every title and description is identical to before.
- Canonicals are absolute: `https://restrobomb.com/for/cafes`, `https://restrobomb.com/book-demo`, `https://restrobomb.com/`.
- `for/cafes.html` and `book-demo.html` each report `2` (they had no Open Graph or Twitter tags before).

If a `CHANGED:` line appears, the literal in `lib/seo/defaults.js` for that route differs from the old metadata — fix the literal, not the baseline.

- [ ] **Step 7: Lint and unit tests**

Run: `cd website && npm run lint && npm test`
Expected: lint clean (no unused `url` / `BLOG_URL` / `SITE`), all tests PASS.

Stop the stub: `kill %1`.

- [ ] **Step 8: Commit**

```bash
git add website/app website/scripts/stub-cms.mjs
git commit -m "feat(website): every page and post takes its head tags from pageMetadata/postMetadata"
```

---

### Task 10: FAQ structured data fix and a registry-driven sitemap

**Files:**
- Modify: `website/lib/seo/schema.js` (`faqPageSchema`), `website/app/sitemap.js`, `website/lib/sitemap.test.js`
- Test: `website/lib/seoSchema.test.js`, `website/lib/sitemapNoindex.test.js`

**Interfaces:**
- Consumes: `siteRoutes()`, `pageRecord()` (Task 8), `fetchPublishedPosts()` (existing).
- Produces: `faqPageSchema(faqs)` accepting `{q,a}` or `{question,answer}`; a sitemap of every registry route with `sitemap` hints (now including `/chotu`, `/book-demo`) plus published posts, excluding anything `noindex`, with `lastModified` = `lastAppliedAt` when set.

- [ ] **Step 1: Write the failing tests**

`website/lib/seoSchema.test.js`:

```js
// Five pages passed {q, a} to a builder that read {question, answer}, so
// their FAQPage JSON-LD shipped with no question or answer text at all.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faqPageSchema } from './seo/schema.js';

test('{q, a} items produce question and answer text', () => {
  const [entity] = faqPageSchema([{ q: 'How long?', a: 'A day.' }]).mainEntity;
  assert.equal(entity.name, 'How long?');
  assert.equal(entity.acceptedAnswer.text, 'A day.');
});

test('{question, answer} items still work', () => {
  const [entity] = faqPageSchema([{ question: 'Q?', answer: 'A.' }]).mainEntity;
  assert.equal(entity.name, 'Q?');
  assert.equal(entity.acceptedAnswer.text, 'A.');
});
```

In `website/lib/sitemap.test.js`:
1. Add imports at the top:

```js
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
```

2. Replace the `STATIC_PATHS` constant and its comment with:

```js
/** Every registry route that is a URL — 20, now including /chotu and /book-demo. */
const STATIC_PATHS = SITE_ROUTES.filter((r) => r.sitemap).map((r) => r.route);

/** Point the sitemap at a snapshot holding exactly these CMS pages. */
function useSnapshot(pages) {
  const file = join(mkdtempSync(join(tmpdir(), 'sitemap-snap-')), 'pages.json');
  writeFileSync(file, JSON.stringify({ routes: SITE_ROUTES, pages }));
  process.env.CMS_SNAPSHOT_PATH = file;
}
```

3. Inside the existing test, before `const { default: sitemap } = await import('../app/sitemap.js');`, add `useSnapshot([]);`, and in its `finally` add `delete process.env.CMS_SNAPSHOT_PATH;`. Add after the existing `for (const path of STATIC_PATHS)` loop:

```js
    assert.ok(urls.includes('https://restrobomb.com/chotu'), '/chotu was missing from the sitemap before the registry');
    assert.ok(urls.includes('https://restrobomb.com/book-demo'), '/book-demo was missing from the sitemap before the registry');
```

4. Create a **separate** file for the noindex case, `website/lib/sitemapNoindex.test.js`. It has to be its own file: `lib/cms.js` caches fetched posts per process, and Node runs each test file in its own process, so a second test in `sitemap.test.js` would see the first test's posts.

```js
// Pages and posts an editor marked noindex must not be listed in the
// sitemap; an applied page reports its apply date as lastModified.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';

const TOKEN = 'sitemap-noindex-token';
const POSTS = [
  { slug: 'listed-post', title: 'Listed', metaTitle: 'Listed', metaDescription: 'x', body: 'x', category: 'Operations', date: '2026-01-15', relatedSlugs: [] },
  { slug: 'hidden-post', title: 'Hidden', metaTitle: 'Hidden', metaDescription: 'x', body: 'x', category: 'Growth', date: '2026-02-02', relatedSlugs: [], noindex: true },
];

test('noindex pages and posts are left out; an applied page carries its apply date', async () => {
  const server = http.createServer((req, res) => {
    if (req.url !== '/posts' || req.headers['x-cms-build-token'] !== TOKEN) return res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ posts: POSTS }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  const snapshot = join(mkdtempSync(join(tmpdir(), 'sitemap-noindex-')), 'pages.json');
  writeFileSync(snapshot, JSON.stringify({
    routes: SITE_ROUTES,
    pages: [
      { route: '/glossary', seo: { noindex: true } },
      { route: '/faq', seo: {}, lastAppliedAt: '2026-09-01T10:00:00.000Z' },
    ],
  }));
  process.env.CMS_BUILD_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.CMS_BUILD_TOKEN = TOKEN;
  process.env.CMS_SNAPSHOT_PATH = snapshot;

  try {
    const { default: sitemap } = await import('../app/sitemap.js');
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);

    assert.ok(!urls.includes('https://restrobomb.com/glossary'), 'noindex page listed');
    assert.ok(!urls.includes('https://restrobomb.com/blog/hidden-post'), 'noindex post listed');
    assert.ok(urls.includes('https://restrobomb.com/blog/listed-post'));
    const faq = entries.find((e) => e.url === 'https://restrobomb.com/faq');
    assert.equal(faq.lastModified.toISOString(), '2026-09-01T10:00:00.000Z');
  } finally {
    server.close();
    delete process.env.CMS_BUILD_URL;
    delete process.env.CMS_BUILD_TOKEN;
    delete process.env.CMS_SNAPSHOT_PATH;
  }
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `cd website && node --test lib/seoSchema.test.js lib/sitemap.test.js lib/sitemapNoindex.test.js`
Expected: FAIL — `entity.name` is `undefined`; sitemap lacks `/chotu`, `/book-demo`; glossary and the hidden post are still listed.

- [ ] **Step 3: Fix `faqPageSchema`**

In `website/lib/seo/schema.js`, replace the `mainEntity` mapping:

```js
    // Page data uses {q, a}; the homepage's PAGE_FAQS uses {question, answer}.
    // Reading only one of them shipped FAQPage JSON-LD with no text in it.
    mainEntity: faqs.map((f) => ({
      "@type": "Question",
      name: f.question ?? f.q,
      acceptedAnswer: { "@type": "Answer", text: f.answer ?? f.a },
    })),
```

- [ ] **Step 4: Rewrite `website/app/sitemap.js`**

```js
export const dynamic = 'force-static';

import { fetchPublishedPosts } from '../lib/cms.js';
import { siteRoutes, pageRecord } from '../lib/content.js';

const SITE = 'https://restrobomb.com';
const LAUNCH = new Date('2026-05-24');

const withAlternates = (path) => ({
  alternates: {
    languages: {
      en: `${SITE}${path}`,
      'en-IN': `${SITE}${path}`,
    },
  },
});

export default async function sitemap() {
  // The CMS page registry, carried in the build snapshot. Entries without
  // sitemap hints (@shared) are not URLs. A page an editor marked noindex is
  // left out: listing a URL while telling crawlers not to index it is a
  // contradiction Search Console reports as an error.
  const pages = siteRoutes()
    .filter((r) => r.sitemap && !pageRecord(r.route)?.seo?.noindex)
    .map((r) => {
      const applied = pageRecord(r.route)?.lastAppliedAt;
      return {
        url: `${SITE}${r.route}`,
        lastModified: applied ? new Date(applied) : LAUNCH,
        changeFrequency: r.sitemap.changeFrequency,
        priority: r.sitemap.priority,
        ...withAlternates(r.route),
      };
    });

  // Same fail-loud rule as the blog pages: an unset CMS_BUILD_URL/TOKEN or a
  // failed fetch fails the build instead of shipping a sitemap with no posts.
  const posts = await fetchPublishedPosts();
  const blogEntries = posts
    .filter((post) => !post.noindex)
    .map((post) => {
      const path = `/blog/${post.slug}`;
      return {
        url: `${SITE}${path}`,
        lastModified: post.date ? new Date(post.date) : LAUNCH,
        changeFrequency: 'monthly',
        priority: 0.6,
        ...withAlternates(path),
      };
    });

  return [...pages, ...blogEntries];
}
```

- [ ] **Step 5: Run to verify they pass**

Run: `cd website && npm test`
Expected: PASS, whole suite.

- [ ] **Step 6: Check it in a real build**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
printf '[{"route":"/glossary","seo":{"noindex":true,"metaTitle":"Stub Glossary"}}]' > /tmp/rb-stub-pages.json
STUB_CMS_PAGES=/tmp/rb-stub-pages.json node scripts/stub-cms.mjs &
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build
grep -o '<title>[^<]*</title>\|<meta name="robots"[^>]*>' out/glossary.html
grep -c 'restrobomb.com/glossary<' out/sitemap.xml
grep -o 'restrobomb.com/chotu<\|restrobomb.com/book-demo<' out/sitemap.xml
grep -o '"@type":"Question","name":"[^"]*"' out/faq.html | head -2
kill %1
```

Expected: glossary title `Stub Glossary | RestroBomb` and `<meta name="robots" content="noindex, follow"/>`; glossary count in the sitemap `0`; both `/chotu` and `/book-demo` present; the FAQ page's JSON-LD now shows real question names.

- [ ] **Step 7: Commit**

```bash
git add website/lib/seo/schema.js website/lib/seoSchema.test.js website/app/sitemap.js website/lib/sitemap.test.js website/lib/sitemapNoindex.test.js
git commit -m "fix(website): FAQ JSON-LD carries its text again, and the sitemap follows the page registry"
```

---

### Task 11: SEO seed script

**Files:**
- Create: `website/scripts/seed-site-pages.mjs`
- Test: `website/lib/seedSitePages.test.js`

**Interfaces:**
- Consumes: `SITE_ROUTES` (Task 1), `emptySeo` (Task 2), `SEO_DEFAULTS` (Task 6), the `SitePage` document shape (Task 3; collection `sitepages`).
- Produces: `seoFromDefaults(defaults) → SEO`, `seoSeedOps({ routes, defaults, now }) → bulkWrite ops[]`; CLI `node scripts/seed-site-pages.mjs --seo [--dry-run]` using `MONGODB_URI`. Plan 3 adds `--wave <n>` to the same file.

What the ops guarantee (this is the whole point of the script):
- Every registry route gets a `SitePage` (upsert), with registry fields refreshed.
- `seoDefaults` is always refreshed from code.
- `live.seo` is set to the code defaults **only where it is still `null`** — a value an editor already applied is never overwritten, and neither is any draft.

- [ ] **Step 1: Write the failing test**

`website/lib/seedSitePages.test.js`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { seoSeedOps, seoFromDefaults } from '../scripts/seed-site-pages.mjs';
import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { SEO_FIELDS } from '../../server/src/cms/pure/seoRules.js';

const NOW = new Date('2026-09-11T00:00:00Z');
const ops = seoSeedOps({ now: NOW });
const upserts = ops.filter((o) => o.updateOne.upsert);
const liveFills = ops.filter((o) => !o.updateOne.upsert);

test('one upsert per registry route, one live fill per page route', () => {
  assert.equal(upserts.length, SITE_ROUTES.length);
  assert.equal(liveFills.length, 20);
});

test('live.seo is only ever filled where it is still null', () => {
  for (const op of liveFills) {
    assert.equal(op.updateOne.filter['live.seo'], null);
    assert.deepEqual(Object.keys(op.updateOne.update.$set), ['live.seo']);
  }
});

test('an upsert never touches live values or drafts on an existing page', () => {
  for (const op of upserts) {
    const set = Object.keys(op.updateOne.update.$set);
    assert.ok(!set.some((k) => k.startsWith('live') || k.startsWith('draft')), set.join(','));
    assert.deepEqual(op.updateOne.update.$setOnInsert.live, { seo: null, content: null, schemaVersion: 0 });
  }
});

test('@shared gets a document but no SEO', () => {
  const shared = upserts.find((o) => o.updateOne.filter.route === '@shared');
  assert.equal(shared.updateOne.update.$set.seoDefaults, undefined);
  assert.ok(!liveFills.some((o) => o.updateOne.filter.route === '@shared'));
});

test('seeded SEO carries every field, tokens intact', () => {
  const pricing = liveFills.find((o) => o.updateOne.filter.route === '/pricing').updateOne.update.$set['live.seo'];
  assert.deepEqual(Object.keys(pricing).sort(), [...SEO_FIELDS].sort());
  assert.match(pricing.metaTitle, /\{priceFrom\}/);
  assert.equal(pricing.canonical, '');
  assert.equal(pricing.noindex, false);
});

test('seoFromDefaults leaves optional social fields blank when there is no default', () => {
  const seo = seoFromDefaults({ metaTitle: 'T', metaDescription: 'D' });
  assert.equal(seo.ogTitle, '');
  assert.equal(seo.ogDescription, '');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd website && node --test lib/seedSitePages.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `website/scripts/seed-site-pages.mjs`**

```js
#!/usr/bin/env node
/**
 * Seeds the CMS's SitePage documents from the code.
 *
 *   MONGODB_URI=… node scripts/seed-site-pages.mjs --seo [--dry-run]
 *
 * --seo: make sure every registry route has a SitePage, refresh its
 * seoDefaults, and copy the code's SEO into live.seo where the CMS has none
 * yet — so editors start from the real text. Safe to re-run: it never
 * overwrites an applied value or a draft.
 *
 * Writes the raw collection with the mongodb driver (the same way
 * migrate-blog-to-cms.mjs does), so it sets timestamps itself.
 */

import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';

import { SITE_ROUTES } from '../../server/src/cms/pure/siteRoutes.js';
import { emptySeo } from '../../server/src/cms/pure/seoRules.js';
import { SEO_DEFAULTS } from '../lib/seo/defaults.js';

export function seoFromDefaults(d) {
  return {
    ...emptySeo(),
    metaTitle: d.metaTitle || '',
    metaDescription: d.metaDescription || '',
    ogTitle: d.ogTitle || '',
    ogDescription: d.ogDescription || '',
  };
}

export function seoSeedOps({ routes = SITE_ROUTES, defaults = SEO_DEFAULTS, now = new Date() } = {}) {
  const ops = [];
  routes.forEach((r, order) => {
    const d = defaults[r.route];
    const seo = d ? seoFromDefaults(d) : null;

    const $set = { label: r.label, group: r.group, schemaKey: r.schemaKey, order, updatedAt: now };
    if (seo) $set.seoDefaults = seo;

    ops.push({
      updateOne: {
        filter: { route: r.route },
        update: {
          $set,
          $setOnInsert: {
            live: { seo: null, content: null, schemaVersion: 0 },
            draft: null,
            draftStatus: 'none',
            draftRevision: 0,
            lastAppliedAt: null,
            lastAppliedBy: null,
            lastBuiltAt: null,
            createdAt: now,
          },
        },
        upsert: true,
      },
    });

    if (seo) {
      ops.push({ updateOne: { filter: { route: r.route, 'live.seo': null }, update: { $set: { 'live.seo': seo } } } });
    }
  });
  return ops;
}

async function main(argv) {
  if (!argv.includes('--seo')) {
    console.error('usage: node scripts/seed-site-pages.mjs --seo [--dry-run]');
    process.exit(2);
  }
  const ops = seoSeedOps();
  if (argv.includes('--dry-run')) {
    console.log(`[seed] would run ${ops.length} operations over ${SITE_ROUTES.length} routes`);
    return;
  }
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI must be set');

  const client = new MongoClient(uri);
  try {
    await client.connect();
    const result = await client.db().collection('sitepages').bulkWrite(ops, { ordered: true });
    console.log(`[seed] upserted ${result.upsertedCount}, updated ${result.modifiedCount}`);
  } finally {
    await client.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`[seed] ${err.message}`);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `cd website && node --test lib/seedSitePages.test.js && node scripts/seed-site-pages.mjs --seo --dry-run`
Expected: tests PASS; dry run prints `[seed] would run 41 operations over 21 routes`.

- [ ] **Step 5: Commit**

```bash
git add website/scripts/seed-site-pages.mjs website/lib/seedSitePages.test.js
git commit -m "feat(website): idempotent seed that starts every page's CMS SEO from the live copy"
```

---

### Task 12: Client API module and the shared `SeoForm`

**Files:**
- Create: `client/src/api/sitePages.js`, `client/src/pages/superadmin/SeoForm.jsx`
- Test: `client/src/pages/superadmin/__tests__/SeoForm.test.jsx`

**Interfaces:**
- Consumes: HTTP from Task 4; `uploadImage(dataUrl) → Promise<url>` from `client/src/api/cms.js`.
- Produces:
  - `sitePages.js`: `listPages()`, `getPage(id)`, `saveDraft(id, { seo, draftRevision, note? })`, `transitionPage(id, action)`, `listRevisions(id)`, `restoreRevision(id, revisionId)` — each resolves to the response body.
  - `SeoForm.jsx`: `export const EMPTY_SEO`; `export default function SeoForm({ value, onChange, path, defaults = {}, disabled = false, problems = [], uploadImage })`.
    - `value`: SEO object (missing keys treated as blank); `onChange(nextSeo)` gets the whole object.
    - `path`: the page's URL path (e.g. `/pricing`, `/blog/<slug>`), for the canonical placeholder and previews.
    - `defaults`: code defaults — shown as placeholders and used by the previews when a field is blank.
    - `problems`: `[{ field, message }]`, rendered under the matching field.
    - `uploadImage`: if given, an "Upload social image" control appears; its URL fills `ogImage`.

- [ ] **Step 1: Write the API module**

`client/src/api/sitePages.js`:

```js
import api from './axiosInstance.js';

const base = '/superadmin/cms/pages';

export const listPages = () => api.get(base).then((r) => r.data);
export const getPage = (id) => api.get(`${base}/${id}`).then((r) => r.data);
export const saveDraft = (id, data) => api.patch(`${base}/${id}/draft`, data).then((r) => r.data);
export const transitionPage = (id, action) => api.post(`${base}/${id}/transition`, { action }).then((r) => r.data);
export const listRevisions = (id) => api.get(`${base}/${id}/revisions`).then((r) => r.data);
export const restoreRevision = (id, revisionId) =>
  api.post(`${base}/${id}/revisions/${revisionId}/restore`).then((r) => r.data);
```

- [ ] **Step 2: Write the failing test**

`client/src/pages/superadmin/__tests__/SeoForm.test.jsx`:

```jsx
import { describe, test, expect, vi } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import SeoForm, { EMPTY_SEO } from '../SeoForm.jsx';

const DEFAULTS = { metaTitle: 'Default title', metaDescription: 'Default description' };

function Harness({ initial = {}, onSpy = () => {}, ...props }) {
  const [value, setValue] = useState({ ...EMPTY_SEO, ...initial });
  return <SeoForm value={value} onChange={(v) => { setValue(v); onSpy(v); }} path="/pricing" defaults={DEFAULTS} {...props} />;
}

describe('SeoForm', () => {
  test('shows each field with its value', () => {
    render(<Harness initial={{ metaTitle: 'Pricing page', canonical: 'https://restrobomb.com/pricing' }} />);
    expect(screen.getByLabelText(/^meta title/i)).toHaveValue('Pricing page');
    expect(screen.getByLabelText(/canonical url/i)).toHaveValue('https://restrobomb.com/pricing');
  });

  test('blank fields show the code default as a placeholder', () => {
    render(<Harness />);
    expect(screen.getByLabelText(/^meta title/i)).toHaveAttribute('placeholder', 'Default title');
    expect(screen.getByLabelText(/canonical url/i)).toHaveAttribute('placeholder', 'https://restrobomb.com/pricing');
  });

  test('counts characters against the search-result limits', () => {
    render(<Harness initial={{ metaTitle: 'Twelve chars' }} />);
    expect(screen.getByText('12 / 60')).toBeInTheDocument();
    expect(screen.getByText('19 / 160')).toBeInTheDocument(); // the default description, used when blank
  });

  test('typing sends the whole SEO object', async () => {
    const spy = vi.fn();
    render(<Harness onSpy={spy} />);
    await userEvent.type(screen.getByLabelText(/social title/i), 'Hi');
    expect(spy).toHaveBeenLastCalledWith({ ...EMPTY_SEO, ogTitle: 'Hi' });
  });

  test('noindex is a checkbox', async () => {
    const spy = vi.fn();
    render(<Harness onSpy={spy} />);
    await userEvent.click(screen.getByLabelText(/hide from search engines/i));
    expect(spy).toHaveBeenLastCalledWith({ ...EMPTY_SEO, noindex: true });
  });

  test('the Google preview shows the title with the brand suffix and the page URL', () => {
    render(<Harness initial={{ metaTitle: 'Pricing page' }} />);
    expect(screen.getByText('Pricing page | RestroBomb')).toBeInTheDocument();
    expect(screen.getByText('restrobomb.com/pricing')).toBeInTheDocument();
  });

  test('problems appear under their field', () => {
    render(<Harness problems={[{ field: 'canonical', message: 'Canonical must be on restrobomb.com.' }]} />);
    expect(screen.getByText('Canonical must be on restrobomb.com.')).toBeInTheDocument();
  });

  test('disabled disables every input', () => {
    render(<Harness disabled />);
    for (const input of screen.getAllByRole('textbox')) expect(input).toBeDisabled();
    expect(screen.getByLabelText(/hide from search engines/i)).toBeDisabled();
  });

  test('the upload control only appears when an uploader is given', () => {
    const { unmount } = render(<Harness />);
    expect(screen.queryByText(/upload social image/i)).not.toBeInTheDocument();
    unmount();
    render(<Harness uploadImage={vi.fn()} />);
    expect(screen.getByText(/upload social image/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SeoForm.test.jsx`
Expected: FAIL — `Failed to resolve import "../SeoForm.jsx"`.

- [ ] **Step 4: Implement `client/src/pages/superadmin/SeoForm.jsx`**

```jsx
import { useState } from 'react';

/**
 * The SEO Settings tab, shared by the static-page and blog editors. Blank
 * fields fall back to the code default (shown as the placeholder); the
 * server (server/src/cms/pure/seoRules.js) owns the rules, this form only
 * shows what they said.
 */

export const EMPTY_SEO = {
  metaTitle: '', metaDescription: '', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false,
};

const INPUT = 'mt-1 w-full rounded border px-3 py-2 disabled:bg-gray-100 disabled:text-gray-500';
const LIMITS = { metaTitle: 60, metaDescription: 160 };
const SITE = 'https://restrobomb.com';

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export default function SeoForm({ value, onChange, path, defaults = {}, disabled = false, problems = [], uploadImage }) {
  const [uploading, setUploading] = useState(false);
  const v = { ...EMPTY_SEO, ...value };
  const set = (key) => (e) => onChange({ ...v, [key]: key === 'noindex' ? e.target.checked : e.target.value });
  const effective = (key, fallback = '') => String(v[key] || '').trim() || defaults[key] || fallback;

  const title = effective('metaTitle');
  const description = effective('metaDescription');
  const ogTitle = effective('ogTitle', title);
  const ogDescription = effective('ogDescription', description);
  const selfUrl = `${SITE}${path}`;

  const problemsFor = (key) => problems.filter((p) => p.field === key);

  // A render helper, not a component: a component defined in render would
  // remount on every keystroke and drop the input's focus.
  const text = (key, label, { multiline = false, placeholder = defaults[key] || '', hint } = {}) => (
    <div key={key}>
      <label className="block">
        <span className="flex items-baseline justify-between text-sm text-gray-600">
          {label}
          {LIMITS[key] && (
            <span className={`text-xs ${effective(key).length > LIMITS[key] ? 'text-red-600' : 'text-gray-400'}`}>
              {effective(key).length} / {LIMITS[key]}
            </span>
          )}
        </span>
        {multiline ? (
          <textarea className={`${INPUT} h-20`} value={v[key]} placeholder={placeholder} onChange={set(key)} disabled={disabled} />
        ) : (
          <input className={INPUT} value={v[key]} placeholder={placeholder} onChange={set(key)} disabled={disabled} />
        )}
      </label>
      {hint && <p className="mt-1 text-xs text-gray-500">{hint}</p>}
      {problemsFor(key).map((p, i) => <p key={i} className="mt-1 text-xs text-red-700">{p.message}</p>)}
    </div>
  );

  async function upload(e) {
    const file = e.target.files?.[0];
    if (!file || !uploadImage) return;
    setUploading(true);
    try {
      onChange({ ...v, ogImage: await uploadImage(await readAsDataUrl(file)) });
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-4">
        {text('metaTitle', 'Meta title', { hint: '"| RestroBomb" is added automatically — do not type it.' })}
        {text('metaDescription', 'Meta description', { multiline: true })}
        {text('canonical', 'Canonical URL', { placeholder: selfUrl, hint: 'Leave blank to use this page’s own address.' })}
        {text('ogTitle', 'Social title', { placeholder: defaults.ogTitle || title })}
        {text('ogDescription', 'Social description', { multiline: true, placeholder: defaults.ogDescription || description })}
        <div>
          {text('ogImage', 'Social image URL', { placeholder: `${SITE}/og.png` })}
          {uploadImage && !disabled && (
            <label className="mt-2 inline-block cursor-pointer rounded border px-3 py-1 text-sm">
              {uploading ? 'Uploading…' : 'Upload social image'}
              <input type="file" accept="image/*" className="sr-only" onChange={upload} disabled={uploading} />
            </label>
          )}
        </div>
        <div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={v.noindex} onChange={set('noindex')} disabled={disabled} />
            Hide from search engines (noindex, and leave out of the sitemap)
          </label>
          {problemsFor('noindex').map((p, i) => <p key={i} className="mt-1 text-xs text-red-700">{p.message}</p>)}
        </div>
      </div>

      <div className="space-y-4">
        <section aria-label="Google result preview" className="rounded-lg border bg-white p-4">
          <p className="text-xs uppercase tracking-wide text-gray-400">Google result preview</p>
          <p className="mt-2 text-sm text-gray-600">{`restrobomb.com${path === '/' ? '' : path}`}</p>
          <p className="text-lg text-blue-800">{`${title} | RestroBomb`}</p>
          <p className="text-sm text-gray-600">{description}</p>
        </section>
        <section aria-label="Social card preview" className="overflow-hidden rounded-lg border bg-white">
          {v.ogImage
            ? <img src={v.ogImage} alt="" className="h-40 w-full object-cover" />
            : <div className="flex h-40 items-center justify-center bg-gray-100 text-sm text-gray-400">Site default image</div>}
          <div className="p-3">
            <p className="font-semibold text-gray-900">{ogTitle}</p>
            <p className="text-sm text-gray-600">{ogDescription}</p>
          </div>
        </section>
        <p className="text-xs text-gray-500">
          Tokens: {'{priceFrom}'}, {'{pricePeriod}'}, {'{priceLine}'}, {'{outletsLive}'} — filled in when the site builds.
        </p>
      </div>
    </div>
  );
}
```

Note for the `restrobomb.com/pricing` preview assertion: `path === '/'` renders `restrobomb.com`, every other path `restrobomb.com<path>`.

- [ ] **Step 5: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/SeoForm.test.jsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add client/src/api/sitePages.js client/src/pages/superadmin/SeoForm.jsx client/src/pages/superadmin/__tests__/SeoForm.test.jsx
git commit -m "feat(dashboard): shared SEO Settings form with search and social previews"
```

---

### Task 13: Static Pages list, page editor, routes and nav

**Files:**
- Create: `client/src/pages/superadmin/StaticPagesPage.jsx`, `client/src/pages/superadmin/StaticPageEditorPage.jsx`
- Modify: `client/src/App.jsx:112-113` and `:312-313`, `client/src/layouts/SuperadminLayout.jsx:31`, `client/src/layouts/__tests__/superadminBlogNav.test.jsx`
- Test: `client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx`, `client/src/pages/superadmin/__tests__/StaticPageEditorPage.test.jsx`

**Interfaces:**
- Consumes: `client/src/api/sitePages.js`, `SeoForm` + `EMPTY_SEO` (Task 12), `uploadImage` from `client/src/api/cms.js`, `SiteBuildCard({ canPublish })`.
- Produces: routes `/superadmin/pages` and `/superadmin/pages/:id`; sidebar links **Blog Posts** (`/superadmin/blog`) and **Static Pages** (`/superadmin/pages`), adjacent. The superadmin sidebar is a flat `sidebarLinks` list; converting it to `sidebarGroups` would restructure every superadmin link, so the "Website group" from the spec is these two adjacent links.

Editor behaviour (from the spec, "Admin UI"):
- Tabs **Content** and **SEO Settings**. SEO is the default tab; `@shared` shows only Content.
- Content tab, Plan 1: read-only note — "Content for this page is still served from code. It becomes editable here in wave N." (N = `entry.wave`).
- The form starts from `page.draft.seo`, else `page.live.seo`, else blank.
- **Save draft** → `saveDraft(id, { seo, draftRevision })`; shows returned advice under fields.
- **Submit for review** → save, then `transitionPage(id, 'submit')`. Hidden while in review.
- **Approve** / **Reject** — only when `viewer.canPublish` and `draftStatus === 'in_review'`. Approve sits under a field-by-field "Live → Proposed" diff.
- **Discard draft** when `draftStatus !== 'none'`.
- A 422/400 shows `violations` under their fields; a 409 shows the server's message.
- History: revisions newest first, each with **Restore**.

- [ ] **Step 1: Write the failing editor test**

`client/src/pages/superadmin/__tests__/StaticPageEditorPage.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import StaticPageEditorPage from '../StaticPageEditorPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../../../api/cms.js', () => ({ uploadImage: vi.fn() }));

const LIVE = { metaTitle: 'Live FAQ title', metaDescription: 'Live description', canonical: '', ogTitle: '', ogDescription: '', ogImage: '', noindex: false };

function pageWith(overrides = {}) {
  return {
    _id: 'pg1', route: '/faq', label: 'FAQ', draftStatus: 'none', draftRevision: 3,
    live: { seo: LIVE, content: null, schemaVersion: 0 }, draft: null,
    seoDefaults: LIVE, lastAppliedAt: null,
    ...overrides,
  };
}

function renderEditor({ page = pageWith(), canPublish = false } = {}) {
  pagesApi.getPage.mockResolvedValue({ page, entry: { route: page.route, wave: 1, contentSource: 'code' }, viewer: { canPublish } });
  return render(
    <MemoryRouter initialEntries={['/superadmin/pages/pg1']}>
      <Routes>
        <Route path="/superadmin/pages/:id" element={<StaticPageEditorPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('StaticPageEditorPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listRevisions.mockResolvedValue({ revisions: [] });
  });

  test('opens on SEO Settings with the live values', async () => {
    renderEditor();
    expect(await screen.findByDisplayValue('Live FAQ title')).toBeInTheDocument();
  });

  test('save sends the SEO and the revision it was read at', async () => {
    pagesApi.saveDraft.mockResolvedValue({ page: pageWith({ draftStatus: 'draft', draftRevision: 4, draft: { seo: { ...LIVE, metaTitle: 'New' } } }), advice: { errors: [], warnings: [] } });
    renderEditor();
    const title = await screen.findByDisplayValue('Live FAQ title');
    await userEvent.clear(title);
    await userEvent.type(title, 'New');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    await waitFor(() => expect(pagesApi.saveDraft).toHaveBeenCalled());
    const [id, body] = pagesApi.saveDraft.mock.calls[0];
    expect(id).toBe('pg1');
    expect(body.draftRevision).toBe(3);
    expect(body.seo.metaTitle).toBe('New');
  });

  test('a writer never sees Approve or Reject', async () => {
    renderEditor({ page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, metaTitle: 'Proposed' } } }) });
    await screen.findByDisplayValue('Proposed');
    expect(screen.queryByRole('button', { name: /approve/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reject/i })).not.toBeInTheDocument();
  });

  test('an editor sees the live → proposed diff above Approve', async () => {
    renderEditor({ canPublish: true, page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, metaTitle: 'Proposed FAQ title' } } }) });
    expect(await screen.findByRole('button', { name: /approve/i })).toBeInTheDocument();
    const diff = screen.getByRole('table', { name: /changes waiting/i });
    expect(diff).toHaveTextContent('Meta title');
    expect(diff).toHaveTextContent('Live FAQ title');
    expect(diff).toHaveTextContent('Proposed FAQ title');
    expect(diff).not.toHaveTextContent('Meta description');
  });

  test('a refused approve shows the violation under its field', async () => {
    pagesApi.transitionPage.mockRejectedValue({
      response: { status: 422, data: { error: 'Page does not meet publishing policy', violations: [{ rule: 'canonical_off_domain', field: 'canonical', message: 'Canonical must be on restrobomb.com.' }] } },
    });
    renderEditor({ canPublish: true, page: pageWith({ draftStatus: 'in_review', draft: { seo: { ...LIVE, canonical: 'https://evil.com/' } } }) });
    await userEvent.click(await screen.findByRole('button', { name: /approve/i }));
    // Listed in the error banner and again under the Canonical field.
    expect((await screen.findAllByText('Canonical must be on restrobomb.com.')).length).toBe(2);
  });

  test('a stale save shows the server’s message', async () => {
    pagesApi.saveDraft.mockRejectedValue({ response: { status: 409, data: { error: 'Someone else changed this page since you opened it.' } } });
    renderEditor();
    await screen.findByDisplayValue('Live FAQ title');
    await userEvent.click(screen.getByRole('button', { name: /save draft/i }));
    expect(await screen.findByText(/someone else changed this page/i)).toBeInTheDocument();
  });

  test('the Content tab says which wave makes it editable', async () => {
    renderEditor();
    await screen.findByDisplayValue('Live FAQ title');
    await userEvent.click(screen.getByRole('tab', { name: /content/i }));
    expect(screen.getByText(/editable here in wave 1/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Write the failing list test**

`client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx`:

```jsx
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import StaticPagesPage from '../StaticPagesPage.jsx';
import * as pagesApi from '../../../api/sitePages.js';

vi.mock('../../../api/sitePages.js');
vi.mock('../SiteBuildCard.jsx', () => ({ default: () => <div>build card</div> }));

const ROWS = [
  { _id: 's', route: '@shared', label: 'Shared blocks (nav, footer, demo form, templates)', group: 'Global', draftStatus: 'none', contentSource: 'code', wave: 3, lastAppliedAt: null },
  { _id: 'h', route: '/', label: 'Home', group: 'Core', draftStatus: 'draft', contentSource: 'code', wave: 3, lastAppliedAt: null },
  { _id: 'f', route: '/faq', label: 'FAQ', group: 'Resources', draftStatus: 'in_review', contentSource: 'code', wave: 1, lastAppliedAt: '2026-09-01T10:00:00Z' },
];

describe('StaticPagesPage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    pagesApi.listPages.mockResolvedValue({ pages: ROWS, viewer: { canPublish: true } });
  });

  test('lists pages under their groups, shared blocks first', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const headings = await screen.findAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual(['Global', 'Core', 'Resources']);
  });

  test('each row links to its editor and shows its state and source', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const faq = (await screen.findByText('FAQ')).closest('a');
    expect(faq).toHaveAttribute('href', '/superadmin/pages/f');
    expect(within(faq).getByText('In review')).toBeInTheDocument();
    expect(within(faq).getByText('/faq')).toBeInTheDocument();
    expect(within(faq).getByText(/from code/i)).toBeInTheDocument();
  });

  test('a page with no pending draft reads as Live', async () => {
    render(<MemoryRouter><StaticPagesPage /></MemoryRouter>);
    const shared = (await screen.findByText(/shared blocks/i)).closest('a');
    expect(within(shared).getByText('Live')).toBeInTheDocument();
  });
});
```

- [ ] **Step 3: Run both to verify they fail**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/StaticPageEditorPage.test.jsx src/pages/superadmin/__tests__/StaticPagesPage.test.jsx`
Expected: FAIL — modules not found.

- [ ] **Step 4: Implement `StaticPagesPage.jsx`**

```jsx
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import * as pagesApi from '../../api/sitePages.js';
import SiteBuildCard from './SiteBuildCard.jsx';

const STATE = {
  none: { label: 'Live', cls: 'bg-emerald-50 text-emerald-600' },
  draft: { label: 'Draft', cls: 'bg-gray-100 text-gray-500' },
  in_review: { label: 'In review', cls: 'bg-amber-50 text-amber-600' },
};

/** Keep the server's registry order, grouping consecutive rows. */
function grouped(rows) {
  const groups = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last.name === row.group) last.rows.push(row);
    else groups.push({ name: row.group, rows: [row] });
  }
  return groups;
}

export default function StaticPagesPage() {
  const [pages, setPages] = useState([]);
  const [canPublish, setCanPublish] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    pagesApi.listPages()
      .then(({ pages: rows, viewer }) => {
        setPages(rows || []);
        setCanPublish(!!viewer?.canPublish);
      })
      .catch(() => setError('Could not load pages'))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold text-gray-900">Static pages</h1>
        <p className="text-sm text-gray-500">Every page of restrobomb.com except blog posts. Changes go live after an editor approves them and the site rebuilds.</p>
      </div>

      <SiteBuildCard canPublish={canPublish} />

      {loading && <p className="text-gray-500">Loading…</p>}
      {error && <p className="text-red-700">{error}</p>}

      {grouped(pages).map((group) => (
        <section key={group.name} className="space-y-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">{group.name}</h2>
          <ul className="divide-y rounded-lg border bg-white">
            {group.rows.map((p) => {
              const state = STATE[p.draftStatus] || STATE.none;
              return (
                <li key={p._id}>
                  <Link to={`/superadmin/pages/${p._id}`} className="flex flex-wrap items-center gap-3 px-4 py-3 hover:bg-gray-50">
                    <span className="font-medium text-gray-900">{p.label}</span>
                    <span className="font-mono text-xs text-gray-400">{p.route}</span>
                    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium ${state.cls}`}>{state.label}</span>
                    <span className="rounded bg-gray-50 px-2 py-0.5 text-[11px] text-gray-500">
                      {p.contentSource === 'cms' ? 'Content from CMS' : 'Content from code'}
                    </span>
                    <span className="ml-auto text-xs text-gray-400">
                      {p.lastAppliedAt ? `Applied ${new Date(p.lastAppliedAt).toLocaleDateString('en-IN')}` : '—'}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
```

- [ ] **Step 5: Implement `StaticPageEditorPage.jsx`**

```jsx
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as pagesApi from '../../api/sitePages.js';
import { uploadImage } from '../../api/cms.js';
import SeoForm, { EMPTY_SEO } from './SeoForm.jsx';

const STATUS = { none: 'Live — no pending changes', draft: 'Draft', in_review: 'In review' };
const SEO_LABELS = {
  metaTitle: 'Meta title', metaDescription: 'Meta description', canonical: 'Canonical URL',
  ogTitle: 'Social title', ogDescription: 'Social description', ogImage: 'Social image', noindex: 'Hide from search engines',
};

const seoOf = (page) => ({ ...EMPTY_SEO, ...(page.draft?.seo ?? page.live?.seo ?? {}) });
const shown = (value) => (typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value || '(blank — uses the default)');

export default function StaticPageEditorPage() {
  const { id } = useParams();
  const [page, setPage] = useState(null);
  const [entry, setEntry] = useState(null);
  const [viewer, setViewer] = useState({ canPublish: false });
  const [seo, setSeo] = useState(EMPTY_SEO);
  const [tab, setTab] = useState('seo');
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [revisions, setRevisions] = useState([]);

  const adopt = (p) => { setPage(p); setSeo(seoOf(p)); };
  const refreshRevisions = () =>
    pagesApi.listRevisions(id).then(({ revisions: r }) => setRevisions(r || [])).catch(() => {});

  useEffect(() => {
    pagesApi.getPage(id).then(({ page: p, entry: e, viewer: v }) => {
      adopt(p);
      setEntry(e);
      // Missing viewer means the restrictive default, as in BlogEditorPage.
      setViewer(v || { canPublish: false });
      if (p.route === '@shared') setTab('content');
    });
    refreshRevisions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!page) return <div className="p-8 text-gray-500">Loading…</div>;

  const isShared = page.route === '@shared';
  const inReview = page.draftStatus === 'in_review';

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
    const { page: p, advice } = await pagesApi.saveDraft(id, { seo, draftRevision: page.draftRevision });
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
    await saveOnly();
    const { page: p } = await pagesApi.transitionPage(id, 'submit');
    adopt(p);
    setNotice('Submitted for review.');
    await refreshRevisions();
  });

  const act = (action, message) => run(async () => {
    const { page: p } = await pagesApi.transitionPage(id, action);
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

  const liveSeo = { ...EMPTY_SEO, ...(page.live?.seo || {}) };
  const draftSeo = { ...EMPTY_SEO, ...(page.draft?.seo || {}) };
  const changed = Object.keys(SEO_LABELS).filter((k) => liveSeo[k] !== draftSeo[k]);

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

      {tab === 'content' && (
        <div className="rounded-lg border bg-gray-50 p-4 text-gray-700">
          Content for this page is still served from code. It becomes editable here in wave {entry?.wave ?? '—'}.
        </div>
      )}

      {tab === 'seo' && !isShared && (
        <SeoForm
          value={seo}
          onChange={setSeo}
          path={page.route}
          defaults={page.seoDefaults || {}}
          disabled={busy}
          problems={problems}
          uploadImage={uploadImage}
        />
      )}

      {inReview && viewer.canPublish && (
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

      {!isShared && (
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

- [ ] **Step 6: Wire routes and nav**

`client/src/App.jsx` — after line 113 (`const BlogEditorPage = …`) add:

```jsx
const StaticPagesPage = lazy(() => import('./pages/superadmin/StaticPagesPage.jsx'));
const StaticPageEditorPage = lazy(() => import('./pages/superadmin/StaticPageEditorPage.jsx'));
```

and after `<Route path="blog/:id" element={<BlogEditorPage />} />` add:

```jsx
          <Route path="pages" element={<StaticPagesPage />} />
          <Route path="pages/:id" element={<StaticPageEditorPage />} />
```

`client/src/layouts/SuperadminLayout.jsx` — replace the line `{ to: '/superadmin/blog', label: 'Blog' },` with:

```jsx
    { to: '/superadmin/blog', label: 'Blog Posts' },
    { to: '/superadmin/pages', label: 'Static Pages' },
```

(The comment above it — why these links are not permission-gated on the client — applies to both; update its first words from "Visible to every superadmin role" onward only if it names "Blog" specifically.)

`client/src/layouts/__tests__/superadminBlogNav.test.jsx` — change every `{ name: 'Blog' }` to `{ name: 'Blog Posts' }`, rename the describe to `'SuperadminLayout — Website nav entries'`, and add inside it:

```jsx
  it.each(['root', 'support', 'sales'])('shows Static Pages to %s', (role) => {
    renderAs(role);
    expect(within(desktopSidebar()).getByRole('link', { name: 'Static Pages' })).toHaveAttribute(
      'href',
      '/superadmin/pages',
    );
  });
```

- [ ] **Step 7: Run to verify everything passes**

Run: `cd client && npx vitest run src/pages/superadmin src/layouts/__tests__/superadminBlogNav.test.jsx`
Expected: PASS, including the untouched blog tests.

- [ ] **Step 8: Commit**

```bash
git add client/src/pages/superadmin/StaticPagesPage.jsx client/src/pages/superadmin/StaticPageEditorPage.jsx client/src/pages/superadmin/__tests__/StaticPagesPage.test.jsx client/src/pages/superadmin/__tests__/StaticPageEditorPage.test.jsx client/src/App.jsx client/src/layouts/SuperadminLayout.jsx client/src/layouts/__tests__/superadminBlogNav.test.jsx
git commit -m "feat(dashboard): Static Pages section with an SEO editor behind the review gate"
```

---

### Task 14: SEO Settings tab in the blog editor

**Files:**
- Modify: `client/src/pages/superadmin/BlogEditorPage.jsx`
- Test: `client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx` (append)

**Interfaces:**
- Consumes: `SeoForm` (Task 12), BlogPost SEO fields (Task 5), `cmsApi.uploadImage`.
- Produces: tabs **Post** (default) and **SEO Settings** in the blog editor. `metaTitle` and `metaDescription` move from the Post tab into SEO Settings; `canonical`, `ogTitle`, `ogDescription`, `ogImage`, `noindex` are new. Save/publish payloads carry all seven.

- [ ] **Step 1: Write the failing test**

Append inside `describe('BlogEditorPage', ...)` in `client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx`:

```jsx
  test('SEO Settings holds the meta fields and saves the new ones', async () => {
    renderEditor();
    await screen.findByDisplayValue('How to Reduce Wrong Orders');
    // The meta fields no longer sit on the Post tab.
    expect(screen.queryByDisplayValue('How to Reduce Wrong Orders: 7 Proven Methods')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('tab', { name: /seo settings/i }));
    expect(screen.getByDisplayValue('How to Reduce Wrong Orders: 7 Proven Methods')).toBeInTheDocument();
    expect(screen.getByLabelText(/canonical url/i)).toHaveAttribute('placeholder', 'https://restrobomb.com/blog/how-to-reduce-wrong-orders');

    await userEvent.type(screen.getByLabelText(/canonical url/i), 'https://restrobomb.com/blog/x');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    await waitFor(() => expect(cmsApi.updatePost).toHaveBeenCalled());
    const [, payload] = cmsApi.updatePost.mock.calls[0];
    expect(payload.canonical).toBe('https://restrobomb.com/blog/x');
    expect(payload.noindex).toBe(false);
    expect(payload.metaTitle).toBe('How to Reduce Wrong Orders: 7 Proven Methods');
  });
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd client && npx vitest run src/pages/superadmin/__tests__/BlogEditorPage.test.jsx`
Expected: the new test FAILS (no tab); the existing tests still PASS.

- [ ] **Step 3: Implement**

In `client/src/pages/superadmin/BlogEditorPage.jsx`:

1. Add the import: `import SeoForm from './SeoForm.jsx';`
2. Add state beside the others: `const [tab, setTab] = useState('post');`
3. In the `setForm({...})` inside `useEffect`, add after `heroImage: p.heroImage || '',`:

```jsx
        canonical: p.canonical || '', ogTitle: p.ogTitle || '', ogDescription: p.ogDescription || '',
        ogImage: p.ogImage || '', noindex: !!p.noindex,
```

4. Delete the two `<label>` blocks for **Meta title** (the one with `value={form.metaTitle}`) and **Meta description** (the one with `value={form.metaDescription}`) from the grid.
5. Directly after the `{error && …}` line, insert the tab bar:

```jsx
      <div role="tablist" className="flex gap-2 border-b">
        {[['post', 'Post'], ['seo', 'SEO Settings']].map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`px-3 py-2 ${tab === key ? 'border-b-2 border-gray-900 font-medium' : 'text-gray-500'}`}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
```

6. Wrap the existing grid `<div className="grid gap-4 md:grid-cols-2">…</div>` **and** the Body `<label>` that follows it in `{tab === 'post' && (<>…</>)}`, and add after that wrapper:

```jsx
      {tab === 'seo' && (
        <SeoForm
          value={{
            metaTitle: form.metaTitle, metaDescription: form.metaDescription, canonical: form.canonical,
            ogTitle: form.ogTitle, ogDescription: form.ogDescription, ogImage: form.ogImage, noindex: form.noindex,
          }}
          onChange={(seo) => setForm((f) => ({ ...f, ...seo }))}
          path={`/blog/${post.slug}`}
          disabled={readOnly}
          problems={violations}
          uploadImage={cmsApi.uploadImage}
        />
      )}
```

The action buttons stay outside both tabs, so Save and Publish work from either. `payload()` already spreads `form`, so the new fields are sent without further change.

- [ ] **Step 4: Run to verify it passes**

Run: `cd client && npx vitest run src/pages/superadmin`
Expected: PASS, all superadmin tests.

- [ ] **Step 5: Commit**

```bash
git add client/src/pages/superadmin/BlogEditorPage.jsx client/src/pages/superadmin/__tests__/BlogEditorPage.test.jsx
git commit -m "feat(dashboard): blog editor gets the same SEO Settings tab as static pages"
```

---

### Task 15: Labels, docs, runbook, full verification

**Files:**
- Modify: `client/src/pages/superadmin/AdminManagementPage.jsx:39-40`, `CLAUDE.md`, `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md` (nav wording)
- Create: `docs/RUNBOOK-website-seo-cms-deploy.md`

- [ ] **Step 1: Relabel the permissions**

In `client/src/pages/superadmin/AdminManagementPage.jsx` replace the two `content` entries with:

```jsx
  { key: 'content', label: 'Website — write', desc: 'Edit blog posts and page SEO, and submit them for review' },
  { key: 'content_publish', label: 'Website — publish', desc: 'Approve, publish, unpublish and roll back the site' },
```

Run: `cd client && grep -rn "Blog — write\|Blog — publish" src` — expected: no matches (update any test that asserted the old labels).

- [ ] **Step 2: Align the spec with the nav decision**

In `docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md`, section "Admin UI (client) → Navigation", replace the first sentence with:

```markdown
`SuperadminLayout` gets two adjacent sidebar links, **Blog Posts** (existing
`/superadmin/blog`, renamed from "Blog") and **Static Pages**
(`/superadmin/pages`). The superadmin sidebar is a flat link list; grouping it
would restructure every superadmin link, so the pair stands in for a group.
```

- [ ] **Step 3: Write the runbook**

`docs/RUNBOOK-website-seo-cms-deploy.md`:

```markdown
# Runbook — Website SEO CMS (Plan 1) deploy

Prerequisite: the blog CMS is deployed per `RUNBOOK-blog-cms-deploy.md`
(site-build-runner running, Nginx on `website/current`, `CMS_BUILD_URL` and
`CMS_BUILD_TOKEN` set for the runner).

No new env vars, no Nginx change, no new PM2 process.

1. Deploy the server and restart the API and the runner:
   `pm2 restart <api> site-build-runner`
2. Seed page SEO from the code (idempotent; never overwrites an applied value):
   `cd website && MONGODB_URI="$(grep ^MONGODB_URI ../server/.env | cut -d= -f2-)" node scripts/seed-site-pages.mjs --seo`
   Expect `upserted 21` on the first run, `upserted 0` afterwards.
3. Check the feed: `curl -s -H "x-cms-build-token: $CMS_BUILD_TOKEN" "$CMS_BUILD_URL/pages" | head -c 400`
   — 21 pages, `/faq` carrying its metaTitle.
4. Trigger a build (approve any trivial page edit, or publish a post) and watch
   the build card. The log must show `[cms] snapshot: 21 page(s)`.
5. Spot-check live HTML:
   `curl -s https://restrobomb.com/for/cafes | grep -o '<link rel="canonical"[^>]*>\|property="og:title"'`
   — absolute canonical and an og:title (neither existed before).
6. Search Console: resubmit `https://restrobomb.com/sitemap.xml` (now lists
   `/chotu` and `/book-demo`) and request indexing for `/faq`, `/pricing`,
   `/chotu` (their FAQ rich results now carry text).

Rollback: the release symlink rollback in the dashboard restores the previous
HTML instantly. The SitePage collection can stay — nothing reads it except the
new code.
```

- [ ] **Step 4: Update `CLAUDE.md`**

Under the "Architecture" section, after "### Print Agent System" and before "### Offline hub", add:

```markdown
### Website CMS — pages + SEO

Specs: `docs/superpowers/specs/2026-09-10-website-blog-cms-design.md` (blog) and `2026-09-11-website-pages-seo-cms-design.md` (pages + SEO). Plans in `docs/superpowers/plans/`.

- **One page = one `SitePage`** (`live` / `draft` / `draftStatus` / `draftRevision`). Only `sitePage.service.js` writes it; every change is a conditional update on `draftRevision` (stale → 409). Approve runs the SEO rules, copies draft → live, queues a `SiteBuild`.
- **`server/src/cms/pure/`** is the single source of the page registry (`siteRoutes.js`), price constants, tokens and SEO rules. It imports nothing outside itself (a test enforces it), so `website/scripts/*` and website tests import it by relative path. The Next bundle cannot — pages get the registry through the snapshot.
- **Website build**: `prebuild`/`predev` run `website/scripts/fetch-cms-snapshot.mjs` → `website/.cms/pages.json` (deleted on any failure). Pages call `pageMetadata('<route>')`, posts `postMetadata(post)` (`website/lib/seo/meta.js`); code defaults live in `website/lib/seo/defaults.js`. Tokens `{priceFrom}` `{pricePeriod}` `{priceLine}` `{outletsLive}` (`{competitorName}` on `/vs/*`).
- **Adding a page** = page file + registry entry + defaults entry (tests fail otherwise).
- Local build without Mongo: `node website/scripts/stub-cms.mjs` then `CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build`.
- Seed once per environment: `node website/scripts/seed-site-pages.mjs --seo`.
```

- [ ] **Step 5: Run every affected suite**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/server && node --test src/cms/pure/ src/services/sitePage.service.test.js src/services/blogPolicy.test.js src/services/blogPost.service.test.js src/services/siteBuild.service.test.js src/controllers/sitePages.controller.test.js src/controllers/cms.controller.test.js src/routes/cmsBuild.pages.test.js
cd ../website && npm test && npm run lint
cd ../client && npx vitest run src/pages/superadmin src/layouts
```

Expected: every command exits 0. If anything fails, fix it before committing — do not commit a red suite.

- [ ] **Step 6: One last end-to-end build**

```bash
cd /Users/swatitiwari/Desktop/restrobomb-crm/website
node scripts/stub-cms.mjs &
CMS_BUILD_URL=http://127.0.0.1:4545 CMS_BUILD_TOKEN=stub npm run build && npm run check:prices
kill %1
```

Expected: build succeeds; `check:prices` passes (no stray ₹ figure reached the built HTML through a token).

- [ ] **Step 7: Commit**

```bash
git add client/src/pages/superadmin/AdminManagementPage.jsx CLAUDE.md docs/RUNBOOK-website-seo-cms-deploy.md docs/superpowers/specs/2026-09-11-website-pages-seo-cms-design.md
git commit -m "docs(cms): runbook and project notes for page SEO; permissions read as website-wide"
```

---

## Spec coverage (Plan 1 scope)

| Spec requirement | Task |
|---|---|
| Route registry, `contentSource`, `wave`, registry ↔ `app/` test | 1, 6 |
| `pure/` single source + purity test | 1, 2 |
| SEO fields (7) on pages and posts | 2, 3, 5 |
| SEO rules: own-domain canonical, brand suffix, competitor names except `/vs/*`, ₹ figure, https image, tokens, length warnings | 2 |
| Tokens `{priceFrom}` `{pricePeriod}` `{priceLine}` `{outletsLive}` `{competitorName}` | 1, 8 |
| `siteConstants` equals `data/pricing.js` | 6 |
| `SitePage` / `SitePageRevision`, draft gate, optimistic concurrency, apply queues one build | 3 |
| Page API + live-only build feed | 4 |
| Blog policy covers new fields | 5 |
| Code defaults + seed copying them into `live.seo`, `seoDefaults` placeholders | 6, 11 |
| Prebuild snapshot, deleted on failure, registry carried in it | 7 |
| `pageMetadata` / `postMetadata`: field fallback, absolute canonical, OG/Twitter parity, noindex robots | 8, 9 |
| `/for/*`, `/book-demo` canonical + OG fixes | 9 |
| FAQ JSON-LD fix | 10 |
| Sitemap from registry, `/chotu` + `/book-demo`, noindex exclusion, `lastAppliedAt` | 10 |
| Admin: Blog Posts / Static Pages, list, editor with Content + SEO Settings tabs, previews, diff, history | 12, 13 |
| Blog editor SEO tab | 14 |
| Permissions relabel, runbook | 15 |

**Deferred to later plans (by design):** page schemas + validator + `SchemaForm` + preview builds + `SiteBuild.kind` + `?mode=preview` (Plan 2); content cutover waves, the code-vs-cms HTML diff harness, deleting `data/` files (Plans 3–5); schema-version migration script (Plan 2).

