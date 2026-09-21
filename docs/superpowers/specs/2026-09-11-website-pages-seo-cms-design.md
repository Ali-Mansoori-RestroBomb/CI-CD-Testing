# Website Pages + SEO CMS — Design

**Date:** 2026-09-11
**Status:** Approved in brainstorming, awaiting written-spec review
**Builds on:** `2026-09-10-website-blog-cms-design.md` (blog CMS — models,
build queue, release swap, rollback, `content` / `content_publish` roles)
**Worktree:** `restrobomb-crm`, branch `feature/website-cms-crm`

## Problem

The blog CMS removed the pull request from publishing a post. Every other page
on restrobomb.com still costs one: the copy lives in `website/data/*.js`, in
inline JSX inside page files, and in shared components (Nav, Footer, page
templates). Changing a FAQ answer, a pricing section intro, or a page's meta
description means a code change, a PR, a merge and a manual rebuild.

SEO is in the same state and worse: meta tags are hand-written per page and
have drifted apart.

- `/for/*` and `/book-demo` set **relative** canonicals; the rest are absolute.
- `/for/*` and `/book-demo` have **no Open Graph** tags; several pages have no
  Twitter tags; `/vs/*` uses OG type `article` for what are landing pages.
- `/chotu` and `/book-demo` are **missing from the sitemap**.
- The FAQPage JSON-LD on `/faq`, `/pricing`, `/chotu`, `/features/*` and
  `/vs/*` ships **without question or answer text**: `faqPageSchema`
  (`lib/seo/schema.js`) reads `question` / `answer`, those pages pass `{q, a}`.

## Goal

1. Every static page's copy is editable from the superadmin dashboard.
2. Every static page and every blog post has editable SEO: meta title, meta
   description, canonical URL, social (OG/Twitter) title and description,
   social image, and a noindex switch.
3. The dashboard separates **Blog Posts** from **Static Pages**, and every
   editor has an **SEO Settings** tab.
4. Nothing about this lowers the bar the site holds today: the editorial
   policy currently enforced by `website/lib/*.test.js` against `data/` keeps
   being enforced after that data leaves the repo.

## Constraints from the existing system

- `website/` is Next.js 16 App Router with `output: 'export'`. Nginx serves the
  `website/current` symlink. There is no runtime for the marketing site —
  "dynamic" meta tags means **written into each page's `<head>` at build
  time**, by the rebuild an apply triggers.
- The blog pipeline already exists and is reused unchanged in spirit:
  `SiteBuild` queue (`siteBuild.service.js`), `site-build-runner` (PM2,
  `nice`, one build at a time, orphan reclaim), `siteRelease.js`
  (release dirs, MongoDB-lease lock, atomic `repoint`, prune, rollback), and
  `verifyBuildToken` on `/api/v1/cms/build/*`.
- Roles already exist: `content` (write, submit) and `content_publish`
  (approve, publish, rollback); `root` holds both implicitly via
  `requirePermission`.
- `website/` cannot import from `server/` inside the Next bundle (its own
  lockfile makes `website/` the bundler root). A **plain Node script** run
  outside Next — a `prebuild` step, a `node --test` file — can, and
  `blog.test.js` already does.
- The server has no schema-validation library. All page copy today is plain
  strings; links live in separate `href` fields. No page copy contains
  Markdown or HTML.

### Data that is not plain data today

| File | Problem | Resolution |
|---|---|---|
| `data/journeys.js` | Imports React components (`CharOwner`…) as `Char:` values | Store string keys, resolve in the component — the pattern `CAST` in `chotu.js` already uses |
| `data/pricing.js` | `PRICE_LINE` template literal interpolated into a FAQ answer | `{priceLine}` token |
| `data/competitors.js` | `SHARED_FAQS = (name) => [...]` function | Expanded per vendor with a `{competitorName}` token |
| `data/site.js` | `stats` / `customers` computed from generated JSON | Stay generated; copy references them by token |
| `data/platformPages.js`, `chotu.js`, `advisorCards.js` | Items carry `art` keys into `ART`, frame-manifest ids, animation timings | `locked` fields inside `fixed` lists (see Edit rules) |
| JSX title accents (`/pricing`, `/faq`, `/glossary`, `/blog`, `/roi-calculator`) | `<span className="text-mesh-ember">` inside a JSX `title` | `title` + `titleAccent` fields, as `PLATFORM` and `COMPETITORS` already do |

### Dead data — deleted, not migrated

`SITE.features` and `FeatureSlider` (imported by nothing), `HOME_FAQS` in
`faqs.js` (unused), `data/painPoints.js` (imported by nothing).

### Copy that lives inline in JSX today

Extracted into data before its page migrates: `/chotu` (≈15 headings and
paragraphs), `/roi-calculator` (section intro, three-paragraph explainer,
close, `CostCompare` labels and disclaimer), `/pricing` (section intro, four
h2 + intro pairs, `PlanMatrix` footer), `/features/ai-engine` (section intro,
table headers), hero eyebrow/title/sub on `/faq`, `/glossary`, `/blog`,
`/book-demo` reassurance list, `Hero.jsx` captions, `Nav.jsx` menu, `Footer.jsx`
columns / tagline / legal lines, `DemoForm` labels and success message, and
the shared-template strings in `PlatformPage`, `ComparePage`, `SegmentPage`,
`PostPage` and `CompetitorPeek`.

## Approach

Considered three storage options:

1. **One `SitePage` document per route holding both SEO and content.**
2. A separate `PageSeo` collection now, a content collection later.
3. The admin writes `website/data/*.js` and commits to git.

**Chosen: (1).** One document, one draft, one approval, one revision history
per page. (2) splits a page's history across two collections and needs a join
in every editor. (3) needs repo write credentials on the server and a second
publish path; the blog spec already rejected git-backed publishing for the
same reasons.

The load-bearing seam from the blog CMS is kept: **the website never talks to
MongoDB.** It reads a token-gated JSON feed at build time.

## Architecture

Five units.

1. **Rules (`server/src/cms/pure/`)** — page schemas, the validator, SEO rules,
   content policy, site constants. Pure ES modules that import nothing from
   outside the directory. The single source of truth, imported by the server,
   the website's prebuild script and the website's tests.
2. **Content store + API (server)** — `SitePage`, `SitePageRevision`,
   `sitePage.service.js` (the single write path), superadmin CMS routes, and
   the build feed.
3. **Build pipeline** — the existing runner, extended with a `preview` build
   kind and a second release target.
4. **Website** — a `prebuild` snapshot step, `lib/content.js`, `lib/seo/meta.js`,
   and pages converted to read from them.
5. **Admin UI (client)** — Website nav group, Static Pages list, page editor
   with Content + SEO Settings tabs, schema-driven form, blog SEO tab.

## Route registry

Pages are code, so editors cannot create routes. The registry lists every
editable page:

| Group | Routes | Schema |
|---|---|---|
| Global | `@shared` | `shared` |
| Core | `/`, `/pricing`, `/book-demo`, `/roi-calculator` | `home`, `pricing`, `bookDemo`, `roi` |
| Features | `/features/qr-ordering`, `/features/kitchen-display`, `/features/inventory`, `/features/analytics` | `platform` |
| Features | `/features/ai-engine` | `brain` |
| Segments | `/for/cafes`, `/for/restaurants` | `segment` |
| Compare | `/vs/petpooja`, `/vs/dotpe`, `/vs/posist` | `compare` |
| Resources | `/faq`, `/glossary`, `/blog`, `/chotu` | `faq`, `glossary`, `blogIndex`, `chotu` |
| Legal | `/privacy`, `/terms` | `legal` |

`@shared` is not a URL. It holds copy that renders on many pages: Nav menu,
Footer, demo form, and the template strings of `PlatformPage`, `ComparePage`,
`SegmentPage`, `PostPage` and `CompetitorPeek`. It has a Content tab and no SEO
tab.

Registry entries: `{ route, label, group, schemaKey, contentSource, wave }`.

- The registry lives in `server/src/cms/pure/siteRoutes.js`.
- `contentSource: 'code' | 'cms'` drives the per-page cutover (see Cutover);
  `wave` (1–3) is the cutover wave, shown in the editor.
- The Next bundle cannot import `server/`, so pages never import the registry
  directly: the prebuild script imports it and writes it into the snapshot
  (see Build pipeline), and `lib/content.js` reads `contentSource` from there.
- A website test asserts every `app/**/page.js` except `blog/[slug]` has a
  registry entry and every non-`@` entry has a page file.
- `app/sitemap.js` is built from the registry plus published posts. This adds
  `/chotu` and `/book-demo`, which are missing today.

## Data model

### `SitePage`

| Field | Notes |
|---|---|
| `route` | unique; from the registry |
| `label`, `group`, `schemaKey` | from the registry |
| `live` | `{ seo, content, schemaVersion }` — what the next live build renders |
| `draft` | same shape, or `null` |
| `draftStatus` | `none \| draft \| in_review` |
| `draftRevision` | integer, incremented on every draft save; optimistic concurrency |
| `previewBuildId` | → `SiteBuild` of kind `preview` built from this draft |
| `lastAppliedAt`, `lastAppliedBy` | set by approve |
| `lastBuiltAt` | set when a live build containing the apply succeeds |

`seo` shape, shared with blog posts:

```
metaTitle, metaDescription, canonical, ogTitle, ogDescription, ogImage, noindex
```

A blank SEO field means **use the code default** for that field.

`content` is whatever the page's schema describes. `@shared`'s `seo` is always
empty.

### `SitePageRevision`

Append-only: `{ pageId, snapshot: { seo, content, schemaVersion }, kind:
'save' | 'apply' | 'restore', editedBy, note, createdAt }`. Restore copies an
old snapshot **forward** into the draft as a new revision; history is never
mutated. Same rule as `BlogPostRevision`.

### `BlogPost`

Gains `canonical`, `ogTitle`, `ogDescription`, `ogImage`, `noindex` next to its
existing `metaTitle` / `metaDescription`. Added to `WRITABLE` in
`blogPost.service.js`. The blog's own state machine is unchanged.

### `SiteBuild`

Gains `kind: 'live' | 'preview'` (default `live`, so existing documents read
correctly) and `pageId` (preview builds only, informational).

## Page schemas

Plain-object descriptors in `server/src/cms/pure/schemas/<key>.js`, built with
small field helpers from `pure/fields.js`:

```js
export default {
  key: 'faq',
  version: 1,
  tokens: [],
  fields: {
    hero: group({
      eyebrow: text({ max: 40 }),
      title: text({ max: 80 }),
      titleAccent: text({ max: 40 }),
      sub: textarea({ max: 300 }),
    }),
    categories: list({
      min: 1,
      item: group({
        id: locked(),
        title: text({ max: 60 }),
        questions: list({ min: 1, item: group({ q: text({ max: 200 }), a: textarea({ max: 1200 }) }) }),
      }),
    }),
  },
};
```

Field types:

| Type | Meaning |
|---|---|
| `text({ max, optional })` | single line, trimmed |
| `textarea({ max, optional })` | multi-line plain text |
| `url({ optional })` | internal path (`/…`) or `https://` URL |
| `image({ optional })` | `https://` URL, set through the existing upload path |
| `group({...})` | nested object |
| `list({ item, min, max, fixed })` | array; `fixed: true` locks length and order |
| `locked()` | any JSON value; shown read-only, must equal live |

Descriptors contain no functions, so the server serializes them to the editor
as JSON and the client builds its form from them.

### Edit rules

Editors change **copy and safe lists**; structure stays developer-owned.

- **Free lists** (add, remove, reorder): FAQ questions and categories,
  glossary terms, legal sections and paragraphs, segment pains and walkthrough
  steps, compare rows and FAQs, footer links, pricing matrix rows, book-demo
  reassurance lines.
- **Fixed lists** (`fixed: true`, wording only): anything whose items point at
  code — platform `proof` / `also` items with `art` keys, platform `tabs` with
  frame ids, the home section rail, the brain's twelve skills, the Chotu
  `CAST` and `SCENE` timeline, advisor cards, journeys, pricing tiers.
- **Locked fields** (read-only): `id`, `slug`, `art`, `frame`, `sequence`,
  `t`, `audio`, `panel`, tier `key`, and similar references.

The server refuses a save that changes a locked value or the length or order
of a fixed list relative to `live`.

### Tokens

Values that must not go stale or be edited are code-owned and referenced by
token, resolved at build time:

| Token | Source | Allowed on |
|---|---|---|
| `{priceFrom}`, `{pricePeriod}`, `{priceLine}` | `pure/siteConstants.js` | any page |
| `{outletsLive}` | `website/data/stats.json` (generated) | any page |
| `{competitorName}` | the `/vs/*` page's vendor | `/vs/*` only |

A schema lists the tokens it permits; an unknown or disallowed token is a
validation error. Tokens work in SEO fields too (the home description and
pricing title use them today).

`pure/siteConstants.js` holds `PRICE_FROM` and `PRICE_PERIOD`. A website test
asserts they equal the values in `data/pricing.js`, which stays in code with
`TIERS` structure and `check-prices.mjs`. **Price is not editable in the CMS.**

### Schema changes after launch

Every schema carries `version` and an optional `migrate(content, fromVersion)`.
`server/src/scripts/migrate-site-content.js` upgrades `live` and `draft` of
every `SitePage` to the current version; it runs on deploy whenever a schema
version changes. The prebuild step fails if any document's `schemaVersion`
differs from its schema's, so a forgotten migration stops a build instead of
rendering the wrong shape.

## Validation and policy

Three levels, all from `server/src/cms/pure/`:

| Level | Checks | Runs on |
|---|---|---|
| **Shape** | types, locked fields, fixed lists, `max`, known tokens | every draft save (blocking) |
| **Complete** | shape + required fields present, `min` satisfied | submit (blocking) |
| **Policy** | complete + SEO rules + content policy | approve (blocking); live build (blocking); preview build (warnings only) |

Draft saves may be incomplete, so an editor can save half-written work. They
can never be structurally wrong.

### SEO rules (`pure/seoRules.js`) — pages and blog posts

Blocking:

- `canonical` blank, or an `https://restrobomb.com/…` URL. Own domain only.
- No `| RestroBomb` in `metaTitle` or `ogTitle`; the layout template appends it.
- No competitor name (Petpooja, DotPe, POSist, Torqus) in any SEO text field,
  except on `/vs/*` routes.
- No `₹` figure other than `PRICE_FROM`.
- `ogImage` blank or `https://`.

Warnings (shown, never block): effective title over 60 characters, effective
description over 160.

The blog's existing `blogPolicy.validateForPublish` calls `seoRules` for the
new fields; its current rules stay where they are.

### Content policy (`pure/policy/*.js`)

Ported one-for-one from the website tests that currently police `data/`:

- **Prices** (`pricing.test.js`): no `₹` figure other than `PRICE_FROM`,
  honouring the existing `NOT_OUR_PRICING` allowlist; no claim that full
  pricing is published; no emoji and no uptime figures; the tier matrix has
  one cell per tier, contains no price, and has no row identical across every
  tier.
- **Competitors** (`competitors.test.js`): on the compare content, no
  assertions about competitors, no grading adjectives, no reviews, no
  third-party customers named, no absolutes about RestroBomb.
- **Platform pages** (`platformPages.test.js`): no percentage claims.
- **URLs**: every `url` field is an internal path or `https://`.

Each rule applies to exactly the pages and fields its source test covers
today — no rule is widened in the port. Competitor names are banned only in
SEO fields (see SEO rules), as the blog already does for posts; page copy
outside `/vs/*` that names a competitor today keeps passing.

Page copy is rendered as React text, never as HTML, so no markup rule is
needed for page content.

Tests that check code integrity rather than editorial policy — frame ids exist
in `public/frames/manifest.json`, `art` keys exist in `ART`, homepage
`SECTIONS` ids match rendered sections — stay on the website side and run in
the prebuild against the snapshot. With those fields locked they can only
break through a code change, which is where they belong.

## Workflow

```
             save              submit                approve
  (none) ─────────> draft ────────────> in_review ─────────────> applied
                     ^                     │                     (draft → live,
                     │       reject        │                      live build queued)
                     └─────────────────────┘
  discard: draft | in_review → none (draft set to null)
```

- `content` may save, submit and discard. Only `content_publish` may approve or
  reject.
- **Approve** runs policy, copies `draft` into `live`, writes an `apply`
  revision, sets `lastAppliedAt/By`, clears the draft, and enqueues one `live`
  `SiteBuild`. Violations return to the editor as errors tied to field paths.
- **Submit** runs the complete check and enqueues a `preview` build.
- Saves send `draftRevision`; a mismatch returns `409` so two editors cannot
  silently overwrite each other.
- Every save writes one `save` revision.

## Build pipeline

### Build feed

`GET /api/v1/cms/build/pages?mode=live|preview`, behind `verifyBuildToken`.

- `live`: every `SitePage` as `{ route, schemaKey, schemaVersion, seo, content }`
  from `live`.
- `preview`: the same, taking `draft` where one exists.

`GET /api/v1/cms/build/posts` accepts the same `mode`; `preview` adds
`in_review` posts to the published set.

### Snapshot (`website/scripts/fetch-cms-snapshot.mjs`, run as `prebuild`)

1. Fetch `/pages` with the build token, `mode` from `CMS_MODE` (default
   `live`).
2. For each document: check its schema version, then run shape + complete
   validation and, in `live` mode, policy (in `preview` mode policy results are
   logged as warnings). Run the website-only integrity checks.
3. Assert every `contentSource: 'cms'` route has a document with content.
4. Write `website/.cms/pages.json` (gitignored): `{ routes, pages }`, where
   `routes` is the registry imported from `server/src/cms/pure/siteRoutes.js`.

The script runs as both `prebuild` and `predev`. Like the blog feed today,
local development needs `CMS_BUILD_URL` and `CMS_BUILD_TOKEN`.

On any failure the script deletes `.cms/pages.json` and exits non-zero. The
build stops; `current` keeps serving the previous release.

Pages read the snapshot through `lib/content.js` — synchronous file reads at
build time. This avoids Next's patched `fetch` (static bailout, persistent
Data Cache) and makes no request per worker. The blog feed keeps its existing,
already-reviewed `requestJson` path in `lib/cms.js`.

An empty page list is valid (every page on `code` falls back to defaults). A
failed fetch is not.

### Preview builds

- `enqueueBuild({ kind })` coalesces per kind. `claimNextBuild` claims a
  pending `live` build before any pending `preview` build. A running build is
  never interrupted, so a live apply can wait up to one build behind a
  preview.
- The runner sets `CMS_MODE=preview` and `SITE_PREVIEW=1` for preview builds
  and publishes them through the existing `publishRelease` into
  `WEBSITE_PREVIEW_RELEASES_DIR` (default `website/preview-releases`) with the
  `WEBSITE_PREVIEW_LINK` symlink (default `website/preview`), `keep: 1`.
  Preview builds never touch `current`.
- `SITE_PREVIEW=1` makes every page emit robots `noindex, nofollow`, drops the
  Plausible and GA4 scripts, renders a fixed "PREVIEW — not live" banner, and
  makes `robots.txt` disallow everything.
- Nginx: a `preview.restrobomb.com` vhost on the `preview` symlink with basic
  auth and `X-Robots-Tag: noindex`.
- The editor shows the preview link when `previewBuildId` succeeded. If the
  draft was saved after that build started, the link is marked **stale** with a
  "Rebuild preview" button (`POST /:id/preview`).

## Website rendering

### Content

`getPage(route)` returns `live` content from the snapshot for routes whose
registry `contentSource` is `'cms'`, and the `data/` export for routes still on
`'code'`. Components receive the same shape either way, so a page's cutover is
a one-line registry change. `resolveTokens(value, route)` is applied to every
string before render.

### Metadata

`lib/seo/meta.js` exports `pageMetadata(route, defaults)` and
`postMetadata(post)`, both returning a Next `Metadata` object:

- `title`, `description` — CMS value, else `defaults`, tokens resolved.
- `alternates.canonical` — always absolute; CMS value, else
  `https://restrobomb.com<route>`.
- `openGraph` — `{ type: 'website' (posts: 'article' + publishedTime), url:
  canonical, title: ogTitle || title, description: ogDescription ||
  description, images: [ogImage || '/og.png'], locale: 'en_IN' }`.
- `twitter` — `summary_large_image` with the same title, description, image.
- `robots: { index: false, follow: true }` when `noindex`; in preview mode
  always `{ index: false, follow: false }`.

Every page's `export const metadata = {...}` becomes
`export const generateMetadata = () => pageMetadata('<route>', DEFAULTS)`. The
current per-page title and description move into
`website/lib/seo/defaults.js`, so pages render exactly today's copy until
someone edits them — and gain the consistent canonical, OG and Twitter output
along the way. `blog/[slug]` switches its `generateMetadata` to
`postMetadata(post)`.

`noindex` pages and posts are dropped from `sitemap.xml`. Sitemap
`lastModified` becomes `lastAppliedAt` where one exists, instead of the fixed
launch date.

### FAQ JSON-LD fix

`faqPageSchema` accepts both `{q, a}` and `{question, answer}`. This restores
question and answer text in the FAQPage JSON-LD on `/faq`, `/pricing`,
`/chotu`, `/features/*` and `/vs/*`.

## Admin UI (client)

### Navigation

`SuperadminLayout` gets two adjacent sidebar links, **Blog Posts** (existing
`/superadmin/blog`, renamed from "Blog") and **Static Pages**
(`/superadmin/pages`). The superadmin sidebar is a flat link list; grouping it
would restructure every superadmin link, so the pair stands in for a group.
Visibility follows the existing Blog entry. `AdminManagementPage` relabels the
permissions "Website — write" and "Website — publish".

### `StaticPagesPage`

`@shared` pinned at the top as "Shared blocks (nav, footer, demo form,
templates)", then the registry grouped. Each row: label, route, SEO state and
content state (`Live` · `Draft` · `In review`), source (`code` or `cms`), last
applied. Embeds `SiteBuildCard`, which now shows the build kind.

### `StaticPageEditorPage` (`/superadmin/pages/:id`)

Two tabs, one draft:

- **Content** — `<SchemaForm>` renders the page's schema: counters from `max`;
  add, remove and reorder on free lists; edit-only on fixed lists; locked
  fields as grey read-only chips; image upload through the existing
  `uploadImage`; a hint listing the page's permitted tokens. On a page still on
  `contentSource: 'code'` the tab is read-only with the note "Served from code
  until wave <n>", `<n>` taken from the registry entry's `wave`.
- **SEO Settings** — `<SeoForm>`: the seven SEO fields, character counters, a
  Google result preview and a social card preview, the code default shown as
  each blank field's placeholder, rule errors and warnings inline.

Action bar: Save draft · Submit (queues preview) · preview link with fresh or
stale state · Approve and Reject (visible to `content_publish` only) ·
Revisions with restore. Approve opens a field-by-field old → new diff beside
the preview link; blocking violations are listed with links to their fields.

### `BlogEditorPage`

Gains an **SEO Settings** tab using the same `<SeoForm>`; `metaTitle` and
`metaDescription` move into it from the frontmatter form. Shows the preview
link while a post is `in_review`.

## API

`/api/v1/superadmin/cms/pages`, all behind
`requirePermission('content', 'content_publish')`:

| Method | Path | Notes |
|---|---|---|
| GET | `/` | list with states |
| GET | `/:id` | document + serialized schema + code defaults for SEO placeholders |
| PATCH | `/:id/draft` | body `{ seo?, content?, draftRevision }`; shape check; returns warnings |
| POST | `/:id/transition` | `{ action: submit \| approve \| reject \| discard, draftRevision? }`; approve and reject require `content_publish` and `draftRevision` (the revision the reviewed diff was built from — missing → 400, not the page's current revision → 409, so a draft resubmitted after the approver opened it is never applied unseen); optional for submit/discard (stale → 409) |
| POST | `/:id/preview` | re-queue the preview build |
| GET | `/:id/revisions` | |
| POST | `/:id/revisions/:revId/restore` | writes forward into the draft |

All writes go through `sitePage.service.js`. No controller mutates a
`SitePage` directly.

SEO placeholders need the code defaults on the server. `defaults.js` lives in
`website/lib/seo/` and is plain data. The seed script (see Cutover) reads it
and, per route:

- creates the `SitePage` if missing;
- sets `live.seo` to the current values **only if `live.seo` is unset**, so
  editors start from the real live text rather than blank fields;
- always refreshes `seoDefaults` (read-only, informational), which the editor
  shows as the placeholder of any field an editor clears.

## Cutover

Per page, in the order the blog used: migrate, verify in production, then
delete the old source.

| Wave | Pages | Main preparation |
|---|---|---|
| 1 | `/`, `/pricing`, `/faq`, `/glossary`, `/privacy`, `/terms`, `/book-demo`, `/blog` index copy | hero accents → `titleAccent`; book-demo reassurance to data; `PRICE_LINE` → token; `journeys.js` string keys; `Hero.jsx` captions and the pricing page's inline copy to data |
| 2 | `/for/*`, `/vs/*`, `/features/{qr-ordering,kitchen-display,inventory,analytics}`, `/features/ai-engine`, `/roi-calculator` | `SHARED_FAQS` → token; ROI and ai-engine inline copy to data |
| 3 | `/chotu`, `@shared` | Chotu, Nav, Footer, DemoForm and template copy to data |

Home and Pricing moved from wave 3 to wave 1 on 2026-09-11 at the owner's
request: they are the pages changed most often. Their Nav and Footer are
`@shared`, which stays in wave 3, so wave 1 does not depend on it.

SEO for **all** routes and blog posts ships before wave 1 — it depends only on
`lib/seo/defaults.js`, not on content migration.

For each wave:

1. Refactor the wave's pages so all their copy comes from `data/` in the shape
   of their schema.
2. `website/scripts/seed-site-pages.mjs --wave <n>` writes each of the wave's
   routes' `data/` export into `live.content` with a conditional update on
   `live.content` being unset — the `SitePage` already exists from the SEO
   seed, so an insert-only write would silently do nothing, and a content
   edit already made in the CMS is never overwritten. Uses the `mongodb` dev
   dependency the blog migration already uses.
3. Flip the wave's routes to `contentSource: 'cms'`.
4. **Mechanical check:** build the wave's routes with the pages on `code`,
   then on `cms`, and diff their HTML in `out/`. It must be byte-identical,
   because the seed copies the data exactly. A difference means the migration
   lost or changed something, and the wave does not ship.
5. Deploy and verify in production, then delete the wave's `data/` exports in
   a separate commit.

## Testing

### `server/src/cms/pure/` (`node --test`)

- **Validator:** every field type; `max`; `min`; required vs optional; locked
  field changed → error; fixed list length or order changed → error; unknown
  and disallowed tokens.
- **Schemas:** each schema accepts its page's current `data/` export (the test
  imports `website/data/*` by relative path). This is what makes the seed
  safe.
- **Policy:** each rule ported from `pricing.test.js`, `competitors.test.js`
  and `platformPages.test.js` has a passing and a failing example; `/vs/*`
  competitor exemption; SEO rules including canonical own-domain and warnings
  that do not block.
- **Purity:** no file in `pure/` imports from outside `pure/`.

### Server

- **`sitePage.service.test.js`:** `content` cannot approve; approve applies
  once, enqueues exactly one live build and writes one `apply` revision;
  reject returns to `draft`; discard nulls the draft; restore writes forward
  without touching history; a locked-field edit is refused; a stale
  `draftRevision` gets `409`; every save writes one revision.
- **`siteBuild.service.test.js`:** coalescing is per kind; a pending live build
  is claimed before an older pending preview; a preview build's publish never
  repoints `current`.
- **`migrate-site-content`:** upgrades `live` and `draft`, idempotent.
- **Build feed:** `live` never exposes drafts; `preview` does.

### Website

- **`fetch-cms-snapshot`:** fetch error, validation failure, stale schema
  version and a missing `cms` route each delete the snapshot and exit
  non-zero; a valid feed writes it.
- **`meta.test.js`:** field-level fallback to defaults; token resolution;
  absolute canonicals; OG/Twitter fall back to meta; `noindex` → robots and
  sitemap exclusion; preview mode forces noindex.
- **`routes.test.js`:** registry ↔ `app/` pages.
- **`siteConstants`** equals `data/pricing.js`.
- **`sitemap.test.js`** updated for the registry (adds `/chotu`, `/book-demo`).
- **FAQ schema:** `{q, a}` and `{question, answer}` both produce text.
- **Preview mode:** no analytics scripts, banner present.
- The code-vs-cms HTML diff harness, run per wave.

Existing website tests that police `data/` keep running against `data/` until
each wave deletes its files; by then the same rules run as policy.

### Client

`SchemaForm` (every field type; a fixed list renders no add or remove
controls; locked fields are read-only), `SeoForm` (counters, previews,
placeholders), `StaticPagesPage`, `StaticPageEditorPage` (tabs; approve hidden
without `content_publish`; diff; stale preview), and the blog SEO tab, in the
existing `client/src/pages/superadmin/__tests__` pattern.

## Deploy

- One-time: Nginx `preview.restrobomb.com` vhost + `htpasswd`; DNS record.
- Optional env on the runner: `WEBSITE_PREVIEW_RELEASES_DIR`,
  `WEBSITE_PREVIEW_LINK`.
- Before the SEO release: `node website/scripts/seed-site-pages.mjs --seo`.
- Per wave: `node website/scripts/seed-site-pages.mjs --wave <n>`, then deploy
  the `contentSource` flip.
- On any schema version bump: `node server/src/scripts/migrate-site-content.js`
  before the build.
- No new secret: the feed reuses `CMS_BUILD_TOKEN`.

## Accepted limits

- An apply reaches the live site in roughly 1–2 minutes; a preview takes about
  the same.
- One build runs at a time. A preview in progress delays a live apply by up to
  one build.
- Editors cannot create pages, change layout or section order, or edit
  `PRICE_FROM`.

## Out of scope

- New pages or routes from the dashboard.
- Layout, section order, and illustration or video choices.
- Editing prices.
- Per-route custom JSON-LD.
- Redirect management.
- Multi-language content and `hreflang` changes.
- Scheduled apply.
