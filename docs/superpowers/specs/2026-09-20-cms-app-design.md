# Design — a standalone CMS app for the SEO team

Date: 2026-09-20
Status: approved, not built
Branch: `feat/cms-app` (worktree `.worktrees/cms-app`, off `origin/main` 229603cf)

## Problem

The website CMS — blog posts, static pages, the site-build card — lives inside
the superadmin dashboard at `app.restrobomb.com/superadmin/blog` and
`/superadmin/pages`. The SEO team needs to use it. Today that means giving them
a superadmin login.

The API is not the problem. Every CMS route is already gated on the
`content` / `content_publish` permissions (`cms.routes.js:11`), and
`Admin.permissions` has carried both since the blog CMS shipped. A
content-only admin already gets a 403 from every other superadmin endpoint.

The problem is the shell. `SuperadminLayout.jsx:11-32` renders *every* nav link
for *every* admin role — Restaurants, Payments, Pipeline, Revenue, Create
Restaurant. The comment there records why client-side gating was abandoned: the
login response returns only `role`, never `permissions`, so hiding the CMS link
on a permission check would hide it from root too. The result is that an SEO
writer signing in sees the whole platform admin surface and discovers its
shape by collecting 403s.

Two smaller defects fall out of the same arrangement:

- **A content-only admin cannot change their own password.** New admins are
  created with `mustChangePassword: true`, but the only change-password route is
  `PATCH /superadmin/admins/me/password`, gated on `requirePermission('dashboard')`
  (`superadmin.routes.js:90`) — which a content-only admin does not hold. First
  login is a dead end.
- **The API path misnames itself.** The editor API is mounted at
  `/api/v1/superadmin/cms/*` (via `superadmin.routes.js:18`) although it is not
  superadmin-gated. An endpoint the SEO team hits all day reads as superadmin.

## Goals

1. The SEO team works at their own URL and never loads the admin dashboard.
2. An SEO credential is worth nothing on `app.restrobomb.com`.
3. One CMS editor, in one place — no second copy to drift.
4. No new user model, no new permission vocabulary, no change to how the site
   is built or published.

## Non-goals

- No new CMS capability. The new app ships exactly what exists today: blog
  posts, static pages, the build card with rollback, revision history, "Draft
  with AI". Media library, sitemap views and analytics are out of scope.
- No change to `SitePage` / `BlogPost` / `SiteBuild`, the schema registry in
  `server/src/cms/pure/`, the build runner, or the preview site.
- No new admin role. An SEO account is an existing role (`support` or `sales`)
  holding only `content` and optionally `content_publish`.

## Architecture

A new top-level `cms-app/` beside `client/`, `customer-pwa/` and `fleet-pwa/`:
React + Vite + Tailwind, dev port **5176** (the next free port in
`cors_origin.js`'s `DEV_PORTS`), built to `cms-app/dist`, served at
**`cms.restrobomb.com`**.

It talks to the same API at `api.restrobomb.com`. No cookie or CORS work is
needed: `rb_auth` is host-only on the API with `SameSite=Lax`, and a sibling
subdomain on the same registrable domain is same-site, so the cookie travels;
`isAllowedOrigin` already admits any `*.restrobomb.com` via the `PWA_DOMAIN`
wildcard.

### Why a lift-and-shift is possible

The CMS components are self-contained. Their only imports are React,
react-router, their own `api/` modules, and each other — no `AppLayout`, no
`authStore`, no offline/hub machinery, no shared UI kit. They move essentially
unedited.

```
cms-app/src/
  pages/        BlogPostsPage.jsx  BlogEditorPage.jsx
                StaticPagesPage.jsx  StaticPageEditorPage.jsx
                LoginPage.jsx  ChangePasswordPage.jsx        <- new
  components/   SiteBuildCard.jsx  SeoForm.jsx  SchemaForm.jsx
  lib/          pageEditorState.js
  api/          client.js  cms.js  sitePages.js
  App.jsx  CmsLayout.jsx  session.js
```

Routes: `/login`, `/` → redirect to `/pages`, `/pages`, `/pages/:id`, `/blog`,
`/blog/:id`, `/change-password`. The layout is a two-item nav — **Static
Pages**, **Blog Posts** — plus the signed-in name and Sign out. Nothing else.

### `api/client.js`

Replaces the ~300-line dashboard axios instance with the three things this app
needs: `baseURL` from `VITE_API_BASE_URL`, `withCredentials: true`, and a 401
interceptor that routes to `/login`. None of the offline outbox, hub-origin
override, KDS device token or inventory-unlock machinery comes across.

`baseURL` stays at `/api/v1`, not `/api/v1/cms`: the editors' own calls prefix
`/cms` themselves, and blog and page images upload through
`POST /api/v1/public/upload-photo` — the shared unauthenticated endpoint the
dashboard already uses (`api/cms.js`'s `uploadImage`). That endpoint is
unchanged, and it is the only call the app makes outside `/cms/*`.

### Session and permissions

Bootstrap on load is `GET /api/v1/cms/auth/me`, which returns the decoded JWT
**including `permissions`**. The app can therefore decide honestly whether to
render Approve / Reject / Publish / Roll back, instead of the dashboard's
workaround of reading a `viewer.canPublish` flag off each list response.

One rule it must encode, mirroring the server: **root's token carries a stale
hardcoded permission array that omits `content` and `content_publish`**
(`auth.controller.js`, the `signToken` call in `superadminLogin`). Root is
full access by role, never by permission list. Server-side `requirePermission`
already short-circuits on `role === 'root'`; `canPublish` in
`blogPost.service.js:47` does the same. The client must match, or root loses
the buttons.

## Server changes

### 1. Move the editor API to `/api/v1/cms`

`cms.routes.js` stops being imported by `superadmin.routes.js:18` and is
mounted directly in `app.js` at `/api/v1/cms`. Its permission gate
(`requirePermission('content', 'content_publish')`) is unchanged.

| Before | After |
|---|---|
| `/api/v1/superadmin/cms/posts` | `/api/v1/cms/posts` |
| `/api/v1/superadmin/cms/pages` | `/api/v1/cms/pages` |
| `/api/v1/superadmin/cms/build/latest` | `/api/v1/cms/builds/latest` |
| `/api/v1/superadmin/cms/releases` | `/api/v1/cms/releases` |
| `/api/v1/cms/build/*` (runner, token-auth) | unchanged |

The editor's build endpoint is renamed `build/latest` → **`builds/latest`** so
it cannot shadow, or be shadowed by, the build runner's token-authed
`/api/v1/cms/build/*` router (`cmsBuild.routes.js`, mounted at `app.js:371`).
That router is not touched: the runner keeps its path and its
`verifyBuildToken` gate.

The old mount is removed, not aliased. Its only consumer is dashboard code
deleted in the same commit.

### 2. A `cms.auth.routes.js`, mounted at `/api/v1/cms/auth`

So the app calls only `/cms/*`.

| Route | Gate |
|---|---|
| `POST /login` | Admin credentials **and** `content`, `content_publish`, or `role === 'root'` |
| `POST /logout` | `authenticate` |
| `GET /me` | `authenticate` |
| `PATCH /password` | `requirePermission('content', 'content_publish')` |

`PATCH /password` reuses `changeAdminPassword` from `auth.controller.js`
unchanged — only the gate differs. This is what unblocks first login for a
content-only admin.

### 3. Lock content-only admins out of `/superadmin`

`superadminLogin` gains one refusal, applied after the password check and the
`isActive` check:

> if `role !== 'root'` **and** every permission the admin holds is in
> `{content, content_publish}` → **403**, "This account is for the website CMS.
> Sign in at cms.restrobomb.com."

The check sits at login, so an SEO password never renders the admin shell at
all. An admin holding `content` *alongside* another module (e.g. `dashboard`)
is unaffected and signs in to both apps.

### 4. Extract the shared login body

`superadminLogin` and the new CMS login differ only in that final gate. The
Admin lookup, lockout window, bcrypt compare, failed-attempt counter,
`lastLoginAt` reset, audit row, `signToken` and `setAuthCookie` move into one
`adminLogin(req, res, { gate, backfillPermissions })` helper in
`auth.controller.js`. The audit action stays `admin.login` so existing audit
views keep working.

**`backfillPermissions` must be off on the CMS path.** `superadminLogin`
currently backfills an empty `permissions` array with `support` / `sales`
defaults (`['dashboard', 'restaurants', ...]`). If that ran on a CMS login it
would silently grant platform permissions to an account that was meant to have
none. On: superadmin. Off: CMS.

### Account creation — no change

Superadmin → Admins already offers the two checkboxes
(`AdminManagementPage.jsx:39-40`): "Website — write" (`content`) and
"Website — publish" (`content_publish`). An SEO account is created there, with
role `support` and only those permissions ticked.

## What leaves `client/`

```
pages/superadmin/   BlogPostsPage.jsx  BlogEditorPage.jsx
                    StaticPagesPage.jsx  StaticPageEditorPage.jsx
                    SiteBuildCard.jsx  SeoForm.jsx  SchemaForm.jsx
                    pageEditorState.js
api/                cms.js  sitePages.js
__tests__/          BlogPostsPage  BlogEditorPage  BlogEditorPreview
                    StaticPagesPage  StaticPageEditorPage
                    StaticPageEditorContent  SiteBuildCard
                    SeoForm  SchemaForm  pageEditorState
```

Also edited:

- `SuperadminLayout.jsx` — drop both links and the 10-line comment that
  explained why they could not be permission-gated.
- `App.jsx` — drop four routes and two lazy imports.
- `layouts/__tests__/superadminBlogNav.test.jsx` — currently asserts the links
  *are* present; inverts to assert they are gone.

## Deploy

One release. Server, dashboard and new app ship together: the only consumer of
`/api/v1/superadmin/cms/*` is dashboard code deleted in the same commit. A
stale browser tab on the old bundle 404s on those pages — acceptable, as the
pages no longer exist in the new bundle either.

A new `docs/RUNBOOK-cms-app-deploy.md` covers:

1. A record `cms.restrobomb.com` → the VPS.
2. An nginx vhost serving `cms-app/dist`, mirroring how `app.restrobomb.com`
   serves `client/dist`, then certbot.
3. `cms-app/.env`: `VITE_API_BASE_URL=https://api.restrobomb.com/api/v1`.
4. **Verify on the box, do not assume:** the `PWA_DOMAIN` wildcard admits
   `cms.restrobomb.com` only if `PWA_DOMAIN` is actually set in `server/.env`.
   If it is not, add the origin to `ALLOWED_ORIGINS` explicitly.
5. Post-deploy checks: an SEO account signs in at `cms.restrobomb.com` and is
   refused at `app.restrobomb.com/superadmin/login`; root signs in at both;
   a first-login password change completes; a page edit round-trips through
   submit → preview → approve → build.

There is no feature flag and nothing to gate per store. Until the vhost exists
the app is unreachable, and the superadmin lockout is the only change visible
to anyone before that.

## Testing

The 10 moved test files come across with rewritten import paths and must pass
unchanged. That is the evidence the lift-and-shift altered no behaviour.
`cms-app` gets its own vitest config, copied from `client`'s.

New tests, covering the gates that carry the security of this change:

- CMS login: accepts `content`; accepts `content_publish`; accepts root;
  refuses an admin holding neither.
- Superadmin login: refuses a content-only admin; still accepts root; still
  accepts a `support` admin holding `dashboard` alongside `content`.
- The permission backfill does **not** run on the CMS login path — an admin
  with an empty `permissions` array does not come out of a CMS login holding
  `dashboard`.
- `PATCH /cms/auth/password` accepts a content-only admin.
- Route move: `/api/v1/cms/builds/latest` resolves to the editor's handler and
  `/api/v1/cms/build/posts` still resolves to the runner's, with its token gate
  intact.

Existing `cms.controller.test.js`, `sitePages.controller.test.js`,
`cmsBuild.pages.test.js` and `cmsBuild.posts.test.js` must stay green.

**Constraint:** the full `client` and `server` suites do not complete on this
repo (they die mid-run on clean `main`). Affected files are run targeted; no
claim of a green full suite will be made.

## Risks

| Risk | Mitigation |
|---|---|
| Backfill silently grants platform permissions on CMS login | Explicit `backfillPermissions: false` on that path, with a test asserting it |
| Editor build endpoint shadows the runner's router | Rename to `builds/latest`; test both paths resolve to the right handler |
| `PWA_DOMAIN` unset in prod → CORS rejects the new origin | Verified on the box before the runbook is finalised; `ALLOWED_ORIGINS` fallback documented |
| An existing admin is locked out unintentionally | The rule fires only when *every* permission is in `{content, content_publish}` and the role is not root; tested against a mixed-permission admin |
| Two copies of the editor drift | The dashboard copy is deleted, not left in place |

## Open question for implementation

Whether an SEO account should get its own `Admin.role` value (e.g. `content`)
rather than being a `support` admin that cannot use support tools. Adding one
means touching the `Admin` role enum and `requirePermission`'s `ADMIN_ROLES`
list. Deferred: the permission pair already carries the meaning, and the role
name is not visible to the SEO team.
