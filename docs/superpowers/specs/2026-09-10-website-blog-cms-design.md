# Website Blog CMS — Design

**Issue:** #41 (parent), #43 (this spec)
**Date:** 2026-09-10
**Status:** Approved, ready for implementation plan

## Problem

Every blog post on restrobomb.com is a code change and a pull request. The
posts live in `website/data/blog/posts.jsx` — 2011 lines, 120KB, ten posts —
where each post's body is a hand-written React component carrying Tailwind
classes. Publishing means editing that file, opening a PR, merging, then
rebuilding the site by hand on the VPS.

That is the pain this solves. Nothing else.

## Scope

**In:** blog posts only.

**Out:** everything else in `website/data/` — pricing, FAQs, glossary,
competitors, platform pages, legal, segments. Several of those are page-layout
configuration rather than content, and none of them cost a PR per edit today at
the rate the blog does. If pricing later earns a CMS, it gets its own spec.

## Constraints from the existing system

These are facts about the repo as it stands, and the design bends to them
rather than the reverse.

- `website/` is **Next.js 16 App Router with `output: 'export'`** — a pure
  static site. Nginx serves `/var/www/restrobomb/website/out` for
  `restrobomb.com` and `www.restrobomb.com`. There is no Node process for the
  marketing site and no runtime anything.
- Deployment is manual: `git pull && npm ci && npm run build` on the VPS. CI
  (`.github/workflows/ci.yml`) lints and runs Python tests. It does not deploy.
- The API (Express, PM2) and MongoDB run on that **same machine**.
- The superadmin dashboard (`client/`) already has JWT auth, an `Admin` model
  with a `permissions` array, and image upload to DO Spaces via
  `upload.controller.js`.
- `server/src/services/claudeClient.js` already wraps the Anthropic SDK with
  `fast` and `smart` model handles.

### The content policy hiding in a test file

`website/lib/blog.test.js` is not only tests. It encodes editorial policy:

- Three posts **must stay unpublished** — `petpooja-vs-restrobomb`,
  `best-restaurant-billing-software-india`, `mumbai-cafe-technology` — because
  they assert things about named competitors or invent customer reviews and
  present them as real.
- No published post may name Petpooja, DotPe, POSist or Torqus in its title,
  metaTitle or metaDescription.
- No metaTitle may contain `| RestroBomb`; the root layout template already
  appends the brand.
- A published post should not link on to an unpublished one.

Those guards work by parsing `posts.jsx` as source text. Move the posts to a
database and every one of them dies silently. Re-homing this policy is a
first-class requirement of this design, not a migration detail.

### The `.rb-legacy` bridge

`components/site/PostPage.jsx` documents a CSS bridge in `globals.css` that
remaps roughly eleven light-theme Tailwind utilities onto the dark palette,
because the existing post bodies were written against a light design. Content
authored as clean Markdown does not need it. The bridge stays for whatever
migrates imperfectly and can be deleted when nothing depends on it.

## Approach

Considered three:

1. **Mongo-backed CMS, rebuild on publish.** Keeps static export.
2. **Website becomes a Node app.** Instant publish, new always-on process.
3. **Git-backed MDX + GitHub Actions.** Free history, builds off-box, but
   needs repo write credentials, depends on GitHub for publishing, and means
   building CD from zero.

**Chosen: (1).** Every piece it needs already exists — Mongo, an authed admin
dashboard, Spaces uploads, a Claude key. It adds no new service and no new
runtime failure mode to the marketing site. Version history, the one real
advantage of (3), is a revisions collection. The genuine sharp edge is that a
build consumes CPU on the box running production; a temp-dir build with an
atomic release swap defuses it.

## Architecture

Four units.

### 1. Content store (server)

- `BlogPost`, `BlogPostRevision`, `SiteBuild` Mongoose models.
- `blogPost.service.js` — the **single write path** for post state, in the
  spirit of `stockMutator.service.js`. No controller mutates a post directly.
- `blogPolicy.js` — publish-time validator carrying the rules that currently
  live in `blog.test.js`.

### 2. CMS API (server)

- `/api/v1/superadmin/cms/posts/*` — CRUD, transitions, revisions, AI draft.
  Superadmin JWT.
- `/api/v1/cms/build/posts` — build-time read of published posts as JSON.
  Token-gated via `CMS_BUILD_TOKEN`, not public.

### 3. CMS UI (client)

New superadmin section: `BlogPostsPage`, `BlogEditorPage`, `BlogReviewQueue`.

### 4. Publish pipeline

`site-build-runner` — a PM2 process that drains the `SiteBuild` queue,
rebuilds the site and swaps a release symlink.

**The load-bearing seam: the website never talks to MongoDB.** It reads one
JSON endpoint at build time and is otherwise unchanged, which means it stays
deployable by hand exactly as it is today if the pipeline ever breaks.

## Data model

### `BlogPost`

One document per post, current state only.

| Field | Notes |
|---|---|
| `slug` | unique; generated from title once, then locked |
| `title`, `metaTitle`, `metaDescription` | |
| `body` | MDX source |
| `category` | enum — Operations, Technology, Growth, Industry |
| `date` | publication date shown on the post |
| `readTime` | derived on save, not typed |
| `keywords[]`, `relatedSlugs[]` | |
| `heroImage` | Spaces URL |
| `authorId` | → `Admin` |
| `status` | `draft \| in_review \| published` |
| `policyHold` | `{ held: Boolean, reason: String }` |
| `publishedAt`, `lastBuiltAt` | |

### `BlogPostRevision`

Append-only, one per save: `postId`, `snapshot` (full field set), `editedBy`,
`aiGenerated`, `note`. Restore writes an old snapshot **forward** as a new
revision; history is never mutated.

### `SiteBuild`

`status` (`pending | running | succeeded | failed`), `triggeredBy`,
`triggeredAt`, `startedAt`, `finishedAt`, `log` (tail), `releasePath`.

## Roles

Two new values in the existing `Admin.permissions` enum:

- **`content`** — create, edit, submit for review.
- **`content_publish`** — the above, plus approve, publish, unpublish, roll
  back. `root` holds it implicitly.

No new auth system.

## State machine

```
          submit            approve
  draft ──────────> in_review ──────────> published
    ^                   │                     │
    │      reject       │                     │
    ├───────────────────┘                     │
    │              unpublish                  │
    └─────────────────────────────────────────┘
```

- `content` may move `draft → in_review`.
- Only `content_publish` may reach `published`.
- `published → draft` (unpublish) is the only way back out of published.
- AI-drafted posts enter at `draft` like anything else. One gate for
  everything; one gate is easier to trust than two.

### `policyHold`

A post with `policyHold.held === true` **cannot** reach `published`, whoever
clicks. This is where `MUST_STAY_DRAFT` lives now: the three held posts migrate
with the flag set and the reason written out, so the rule is visible in the UI
rather than buried in a test that the CMS would have orphaned.

### `blogPolicy.js`

Runs on every `→ published` transition. Rejects:

- a competitor name (Petpooja, DotPe, POSist, Torqus) in title, metaTitle or
  metaDescription;
- `| RestroBomb` in metaTitle;
- `relatedSlugs` pointing at anything not published;
- any post with `policyHold.held`.

Failures return the violated rules to the editor as blocking errors — the same
rules as before, moved from CI to the moment they can be fixed.

## Authoring

### Editor

Split view: MDX source left, live preview right, frontmatter form above.
Preview renders with the real site typography, so what is seen is what ships.
Autosave to a revision on a debounce; explicit Save creates a noted revision.

Changing the slug of a published post breaks live URLs and inbound SEO, so it
is an explicit warned action, never a side effect of an edit.

### MDX contract

Prose is plain Markdown. Above it, a fixed component palette the site provides
and the editor offers as insert buttons:

`<Callout>` · `<Stat>` · `<Compare>` · `<CTA>` · `<Figure>`

That is the entire vocabulary. Rendering is `next-mdx-remote/rsc`, compiled at
build time during static export — no runtime MDX, nothing shipped to the
browser. Markdown headings, lists, links and tables map onto the dark palette
directly, so new posts need no `.rb-legacy` bridge.

### Security note

MDX is executable JSX: anyone who can save a post body can in principle run
code at build time. Two mitigations, both in scope — raw HTML pass-through
disabled in the MDX pipeline, and component scope limited to the allowlist
above rather than an open module import. The authors are two trusted admins
behind superadmin auth, so this is defence in depth, not the primary control.

### Images

Editor upload → existing `upload.controller.js` → DO Spaces → returned URL goes
into the MDX. No new storage path.

### AI drafting

"Draft with AI" on a new post takes a working title, target keywords and
category. The server calls `claudeClient` with the `smart` model — this is
long-form copy, not a mood suggestion — using a prompt that carries house style
and the content policy, and streams MDX back into the editor. It lands as a
`draft` with `aiGenerated: true` on the revision, so provenance survives in
history.

**Known limit, deliberately not engineered around:** existing posts cite hard
numbers (NRAI reports, ₹1.2 lakh/month, review percentages). The prompt
instructs against inventing statistics and citations, but a model will
sometimes do it anyway, and the policy validator cannot catch a plausible fake
number. The review gate is the control. The review queue shows a banner on
AI-drafted posts flagging that their factual claims are unverified.

## Publish pipeline

### One-time deploy change

Nginx `root` moves from `website/out` to `website/current`, a symlink into
`website/releases/<timestamp>`. **Nothing else in this section is atomic
without that change.**

### Flow

1. Publish clicked. `blogPolicy` runs. On failure, nothing else happens and the
   violated rules come back to the editor.
2. Post → `published`, `publishedAt` set. A `SiteBuild` is enqueued `pending`.
   Unpublishing enqueues a build the same way — a post has not really come
   down off the site until the rebuild that removes it has swapped in.
3. `site-build-runner` (PM2, beside the API) polls every 10s and claims one
   build with an atomic `findOneAndUpdate({ status: 'pending' })` — the same
   first-to-ack pattern the print agents use. One build at a time. Publishes
   queued during a running build coalesce into one.
4. Runner executes `npm run build` in `website/` under `nice`, with
   `CMS_BUILD_URL` and `CMS_BUILD_TOKEN` in the environment. The build fetches
   posts from `/api/v1/cms/build/posts` and compiles MDX.
5. **Non-zero exit stops here.** Status `failed`, log tail stored, symlink
   untouched, live site still serving the previous release.
6. On success: `out/` → `releases/<timestamp>`, then `ln -sfn` swaps `current`.
   A single atomic syscall — there is no window where the site is half
   published.
7. Keep the last 3 releases, delete older. Post gets `lastBuiltAt`.

### Failure is visible

A failed build shows a persistent CMS banner: *"Last build failed — the site is
still showing the previous version."* The wording matters. The dangerous
failure mode for a publish queue is a writer believing their post is live when
it is not.

The failure state lives on the `SiteBuild` document, not in the existing
`Alert` model. `Alert` requires `restaurantId` and `restaurantName` and its
`type` enum covers restaurant health only (`no_orders`, `volume_drop`,
`no_login`, `health_decline`, `trial_expiring`). A site build belongs to no
restaurant, so reusing it would mean widening a restaurant-scoped model to
carry a platform-scoped event — the CMS reads the latest `SiteBuild` instead.

### Rollback

Releases are already on disk, so rollback is a button: pick a previous release,
`ln -sfn` to it. Sub-second, no rebuild, independent of Mongo state — so it
works even when the thing being rolled back from is a bad content change.

### Accepted limits

- **Publish is not instant** — roughly 1–2 minutes end to end. The CMS shows
  live build status rather than pretending otherwise.
- **No server-rendered preview URL.** A static site has nowhere to serve one
  from. The editor's live preview is the whole preview story. A shareable
  staging link — a second Nginx vhost pointed at a `preview` release built from
  `in_review` content — is real, and explicitly out of scope for v1.

## Testing

### Server (`node --test`)

- **`blogPolicy.test.js`** — every assertion ported from
  `website/lib/blog.test.js`: competitor names, brand repetition in metaTitle,
  related links to unpublished posts, `policyHold` blocking publish
  unconditionally.
- **`blogPost.service.test.js`** — legal transitions succeed and illegal ones
  throw; `content` permission cannot reach `published`; every save writes
  exactly one revision; restore writes forward without mutating history.
- **`siteBuild.test.js`** — two runners claim one pending build and exactly one
  wins; multiple pending builds coalesce; a non-zero build exit leaves status
  `failed` and never reports success.

### Website

`lib/blog.test.js` is rewritten rather than deleted — it stops parsing
`posts.jsx` and asserts against the build-time JSON. Two guards added, both
about failing loudly:

- The build **fails** if the content fetch errors, or if it returns zero
  published posts. An API hiccup that silently ships an empty blog index is the
  worst outcome this design can produce, and it is cheap to make impossible.
- The policy validator runs again at build time over the fetched posts.
  Redundant with the server check by design — last gate before content becomes
  HTML.

### Client

Editor and review-queue component tests following the existing
`client/src/pages/superadmin/__tests__` pattern. `client/package.json` has
Testing Library but **no `test` script**; adding one is part of this work.

## Migration (issue #46)

Ten posts — seven published, three held.

A script renders each post's `Content` component to static HTML, converts to
Markdown, and maps the known patterns: shared `linkClass` anchors become plain
Markdown links, `<section className="space-y-4">` wrappers dissolve, and
`&rsquo;` / `&#8377;` entities become real characters. Frontmatter carries
across unchanged. The three drafted posts migrate with `policyHold.held = true`
and reasons taken from the comments in `blog.test.js`.

**The check that makes this trustworthy:** for each post, extract normalized
plain text from the old JSX render and from the new MDX render and assert
equality. A conversion that drops a paragraph fails the migration rather than
shipping quietly. Formatting differences get eyeballed across ten posts; text
loss is caught mechanically.

Order matters: migrate, verify in production, **then** delete
`data/blog/posts.jsx` and switch `app/blog/*` to the fetched source. The old
file is the fallback until the new path is proven.

## Out of scope

- Any content type other than blog posts.
- Scheduled publishing.
- A shareable staging/preview URL.
- Multi-language content.
- Public author profile pages.
