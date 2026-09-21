# Runbook — CMS app (cms.restrobomb.com) deploy

Spec: `docs/superpowers/specs/2026-09-20-cms-app-design.md`.

What this release does: the website CMS (blog posts, static pages, build
card) moves out of the superadmin dashboard into its own app at
`cms.restrobomb.com`. The editor API moves from `/api/v1/superadmin/cms/*` to
`/api/v1/cms/*`. An admin whose only permissions are `content` /
`content_publish` can no longer sign in to the dashboard.

**Ship the server, the dashboard and the CMS app in one release.** The old
editor API path's only caller is dashboard code this release deletes.

## 1. Before deploying — check CORS on the box

The API admits `https://cms.restrobomb.com` through the `PWA_DOMAIN` wildcard
only if `PWA_DOMAIN` is set:

```bash
grep -E '^(PWA_DOMAIN|ALLOWED_ORIGINS)=' /var/www/restrobomb/server/.env
```

- `PWA_DOMAIN=restrobomb.com` → nothing to do.
- `PWA_DOMAIN` unset **and** `ALLOWED_ORIGINS` set → append
  `,https://cms.restrobomb.com` to `ALLOWED_ORIGINS`.
- Both unset → the allowlist is built from `CLIENT_URL`/`PWA_URL`/`WEBSITE_URL`/
  `FINDER_URL`; add `ALLOWED_ORIGINS` listing all of those **plus**
  `https://cms.restrobomb.com`, or the other apps lose CORS.

## 2. DNS

A record `cms.restrobomb.com` → the VPS address (same as `app.restrobomb.com`).

## 3. Build the app

```bash
cd /var/www/restrobomb/cms-app
echo 'VITE_API_BASE_URL=https://api.restrobomb.com/api/v1' > .env
npm ci
npm run build          # → cms-app/dist
```

## 4. Nginx

`/etc/nginx/sites-available/cms.restrobomb.com`:

```nginx
server {
    listen 80;
    server_name cms.restrobomb.com;
    root /var/www/restrobomb/cms-app/dist;
    index index.html;

    add_header X-Robots-Tag "noindex, nofollow" always;

    location / {
        try_files $uri /index.html;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/cms.restrobomb.com /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d cms.restrobomb.com
```

## 5. Deploy the server and dashboard, restart

Deploy as usual, rebuild `client/`, then:

```bash
pm2 restart <api-process>
```

The site build runner (`restrobomb-site-builder`) does **not** need a restart:
its feed at `/api/v1/cms/build/*` is unchanged.

## 6. Verify

1. `curl -s -o /dev/null -w '%{http_code}\n' https://api.restrobomb.com/api/v1/cms/builds/latest` → `401` (route exists, needs a session).
2. `curl -s -o /dev/null -w '%{http_code}\n' https://api.restrobomb.com/api/v1/superadmin/cms/pages`
   → `401` (or `403` with a non-superadmin session), never `200` with data.
   It is not `404`: `superadmin.aggregator.routes.js` gates its whole router
   with `requireSuperadmin` at `/api/v1/superadmin`, so every unknown path
   under that prefix answers the same way.
3. Browser, `https://cms.restrobomb.com` with an SEO account (role Support, only
   "Website — write" ticked): sign in → change password on first sign-in →
   Static Pages loads.
4. Same account at `https://app.restrobomb.com/superadmin/login` → refused with
   "This account is for the website CMS. Sign in at cms.restrobomb.com."
5. Root signs in at both, separately — signing in to one does not sign in to
   the other.
6. With the SEO account signed in at the CMS, open
   `https://app.restrobomb.com/superadmin` in the same browser → the login
   page, not the admin shell.
7. Round-trip one change: edit a page's meta description → Save → Submit for
   review → preview builds → Approve (as an editor) → the build card shows the
   live build finish.
8. The dashboard's superadmin sidebar has no Blog Posts / Static Pages links.

## Creating SEO accounts

Superadmin → Admins → new admin, role **Support**, tick only **Website — write**
(and **Website — publish** for whoever approves). They sign in at
`cms.restrobomb.com`.

## Known behaviour

The CMS and the dashboard keep separate sessions: the CMS signs in with its
own `rb_cms_auth` cookie, the dashboard with `rb_auth`. Signing in or out of
one never affects the other, a CMS session never opens the dashboard, and a
dashboard session never opens the CMS editor API.

**Existing dashboard sessions of website-only admins survive the deploy.** A
content-only admin who signed in to `app.restrobomb.com` before this release
keeps that `rb_auth` session until it expires (up to 8 hours) and can still
see the dashboard shell (every call 403s). Admin tokens are not checked
against the database, so neither this release nor deleting or deactivating
an admin revokes one early. If that matters on the day, deploy outside
working hours or rotate `JWT_SECRET` (signs every admin out).

Unsaved edits: both editors ask before a reload, tab close or in-app link
throws away changes. The browser's own Back button is not covered.

A published blog post's URL (slug) is permanent — the editor no longer offers
"Change slug" once a post has been published, even after unpublishing. There
are no redirects yet.

A wave-1 page (Home, Pricing, FAQ, Glossary, Privacy, Terms, Book a demo, Blog
index) refuses a save with "This page has no live content yet — run the seed
for its wave before editing it here" until `seed-site-pages.mjs --wave 1` has
run in that environment. That is the existing CMS rule, not this release; it
shows up on any database that was never seeded, such as `restrobomb_test`.

## Rollback

Revert the release commits and redeploy server + dashboard: the CMS returns to
`/superadmin/blog` and `/superadmin/pages` and the lockout goes away. Remove
the vhost to take `cms.restrobomb.com` down. No data changes in either
direction.
