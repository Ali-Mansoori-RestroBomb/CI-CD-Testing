# Manual — taking the website CMS app live on production

**What goes live:** the website CMS (blog posts, static pages, build status,
rollback) moves out of the superadmin dashboard into its own app at
**`https://cms.restrobomb.com`**, for the SEO team. Merged to `main` in PR #104
(`a8ec5440`) plus the follow-up that reserves the `cms` / `preview` subdomains.

**What changes for people:**

| Who | Before | After |
|---|---|---|
| SEO team (admins holding only "Website — write/publish") | Signed in at `app.restrobomb.com/superadmin` and saw the whole admin menu | Sign in at `cms.restrobomb.com`; **refused** at the dashboard login |
| Root / admins with other permissions too | CMS under Superadmin → Blog Posts / Static Pages | Those links are gone; use `cms.restrobomb.com` (same username and password) |
| Visitors to restrobomb.com | — | Nothing changes. Approved edits keep rebuilding the site in 1–2 minutes |

**No database migration. No new environment variables.** This release is code
plus one nginx server block.

Spec: `docs/superpowers/specs/2026-09-20-cms-app-design.md`.

---

## How it fits together

```
browser ──► https://cms.restrobomb.com
              nginx server block (new)
              ├─ /        → /var/www/restrobomb/cms-app/dist   (the CMS app)
              └─ /api/    → upstream restrobomb_api (127.0.0.1:8000, the same Node API)
                              │
                              ├─ /api/v1/cms/auth/*   sign-in, own cookie rb_cms_auth
                              ├─ /api/v1/cms/*        editor API
                              └─ writes SitePage / BlogPost → queues a SiteBuild
                                                                 │
              PM2 restrobomb-site-builder (unchanged) ◄──────────┘
              builds website/ → switches website/current → restrobomb.com
```

The CMS app talks to the API on **its own host** (`/api/v1`), exactly like the
dashboard does on `app.restrobomb.com`. Consequences worth knowing:

- No CORS setup is needed.
- The CMS session cookie lives only on `cms.restrobomb.com`; the dashboard's
  lives only on `app.restrobomb.com`. Neither can open the other.
- `api.restrobomb.com` is **not** used — it has no API server block and answers
  `/api/` paths with the dashboard's HTML.

---

## Part 1 — Read-only checks (change nothing)

Run all of Part 1 before deciding on a date. Every command only reads.

### 1.1 Note where you are, for rollback

```bash
cd /var/www/restrobomb
git rev-parse --short HEAD        # write this down: it is your rollback point
git status --short | head         # should be empty — don't deploy over local edits
pm2 ls                            # find the API process name (server.js / cluster.js);
                                  # it is <api-process> below
```

### 1.2 The website build pipeline must already be live

The CMS only edits content; the **site-build runner** turns approvals into
restrobomb.com. It came from the earlier CMS releases
(`RUNBOOK-blog-cms-deploy.md`, `RUNBOOK-website-seo-cms-deploy.md`,
`RUNBOOK-website-content-cms-deploy.md`). Check it is there:

```bash
pm2 ls | grep restrobomb-site-builder            # expect: online
grep -oE '^(CMS_BUILD_URL|CMS_BUILD_TOKEN|WEBSITE_DIR)=' /var/www/restrobomb/server/.env
                                                 # expect all three names (values not printed)
readlink /var/www/restrobomb/website/current     # expect .../website/releases/<timestamp>
grep -rn "website/current" /etc/nginx/sites-enabled/   # restrobomb.com's root should be website/current

set -a; . /var/www/restrobomb/server/.env; set +a
curl -s -o /dev/null -w '%{http_code}\n' -H "x-cms-build-token: $CMS_BUILD_TOKEN" "$CMS_BUILD_URL/pages"
                                                 # expect 200
```

**If any of these fail, stop.** Finish the earlier runbooks first — without
the runner, the CMS saves and approves but restrobomb.com never changes.

### 1.3 The data the CMS needs, and who is affected

Run from the server directory (uses the production `MONGODB_URI`, reads only):

```bash
cd /var/www/restrobomb/server
node --input-type=module -e "
import 'dotenv/config';
import mongoose from 'mongoose';
await mongoose.connect(process.env.MONGODB_URI);
const db = mongoose.connection.db;
const wave1 = ['/', '/pricing', '/book-demo', '/faq', '/glossary', '/blog', '/privacy', '/terms'];
const seeded = await db.collection('sitepages').countDocuments({ route: { \$in: wave1 }, 'live.content': { \$ne: null } });
const pages = await db.collection('sitepages').countDocuments({});
const posts = await db.collection('blogposts').countDocuments({ status: 'published' });
const taken = await db.collection('restaurants').find({ slug: { \$in: ['cms', 'preview'] } }, { projection: { name: 1, slug: 1 } }).toArray();
const cmsOnly = await db.collection('admins').find(
  { role: { \$ne: 'root' }, isActive: true, permissions: { \$not: { \$elemMatch: { \$nin: ['content', 'content_publish'] } }, \$ne: [] } },
  { projection: { username: 1, displayName: 1, permissions: 1, _id: 0 } }).toArray();
console.log('database:', mongoose.connection.name);
console.log('site pages:', pages, '(expect 21)');
console.log('wave-1 pages with content:', seeded, '/ 8  (expect 8)');
console.log('published blog posts:', posts, '(must be at least 1 — the site build refuses an empty blog)');
console.log('restaurants using slug cms/preview:', taken.length ? JSON.stringify(taken) : 'none (good)');
console.log('website-only admins (lose dashboard access):', JSON.stringify(cmsOnly));
await mongoose.disconnect();
"
```

What each line means:

| Line | Must be | If not |
|---|---|---|
| site pages | 21 | Run `node website/scripts/seed-site-pages.mjs --seo` (see `RUNBOOK-website-seo-cms-deploy.md`) |
| wave-1 pages with content | 8 / 8 | Run the wave-1 seed (`RUNBOOK-website-content-cms-deploy.md`, "Wave 1 cutover"). Until then those 8 pages refuse edits with "run the seed for its wave" |
| published blog posts | ≥ 1 | Every site build fails ("refusing to build a blog with nothing in it"). Publish a post before relying on builds |
| restaurants using slug cms/preview | none | **Stop.** That restaurant's ordering site would be taken over by the CMS server block. Rename its slug first (talk to the owner — their QR codes point at it) |
| website-only admins | — | These people can no longer use the dashboard after the deploy. Tell them their new address beforehand (Part 4) |

### 1.4 The `cms` subdomain today

Restaurant subdomains are served by a catch-all block
(`~^(?!app\.)…\.restrobomb\.com$` → customer ordering app), so
`cms.restrobomb.com` probably already resolves and shows the customer app.

```bash
dig +short cms.restrobomb.com                    # expect the server's IP (wildcard DNS)
curl -s https://cms.restrobomb.com | grep -o '<title>[^<]*</title>'   # today: the customer app
sudo certbot certificates 2>/dev/null | grep -A3 "Certificate Name: restrobomb.com"
                                                 # does "Domains:" include *.restrobomb.com ?
```

- **DNS empty?** Add an A record `cms.restrobomb.com` → server IP and wait for it to resolve.
- **Domains include `*.restrobomb.com`?** Reuse that certificate (Part 2.4, option A).
- **No wildcard?** Issue one for `cms.restrobomb.com` with certbot (Part 2.4, option B).

### 1.5 Choose the time

Pick a quiet hour. Two reasons:

1. The dashboard loses its Blog Posts / Static Pages pages the moment the new
   dashboard build is served — anyone mid-edit there loses unsaved work.
2. **Existing dashboard sessions of website-only admins survive the deploy for
   up to 8 hours.** Admin sign-ins are not re-checked against the database, so
   someone already signed in at `app.restrobomb.com` keeps seeing the dashboard
   menu (every action returns an error) until their session expires. If that
   matters on the day, either deploy outside working hours or, after the
   deploy, change `JWT_SECRET` in `server/.env` and `pm2 reload <api-process>
   --update-env` — that signs **everyone** out of the dashboard and CMS
   (restaurant staff too), so only do it at a quiet time.

---

## Part 2 — Deploy

### 2.1 Pull the code

```bash
cd /var/www/restrobomb
git pull --ff-only origin main
git log --oneline -1                 # confirm you are at or after the CMS merge
```

### 2.2 Build the dashboard (it loses the CMS pages)

```bash
cd /var/www/restrobomb/client
npm ci
npm run build                        # → client/dist, served by app.restrobomb.com
```

### 2.3 Build the CMS app

```bash
cd /var/www/restrobomb/cms-app
echo 'VITE_API_BASE_URL=/api/v1' > .env      # same host: nginx proxies /api/ (see 2.4)
npm ci
npm run build                                # → cms-app/dist
ls dist/index.html                           # must exist
```

`VITE_API_BASE_URL` is read at **build** time. If you ever change it, rebuild.

### 2.4 nginx server block for `cms.restrobomb.com`

Create `/etc/nginx/sites-available/cms.restrobomb.com`. It reuses the
`restrobomb_api` upstream already defined in the main RestroBomb config — do
**not** define the upstream again. An exact `server_name` always beats the
restaurant catch-all regex, so no change to the existing blocks is needed.

```nginx
# --- cms.restrobomb.com: redirect HTTP -> HTTPS ---
server {
    listen 80;
    server_name cms.restrobomb.com;
    return 301 https://$host$request_uri;
}

# --- cms.restrobomb.com: website CMS app + its API (HTTPS) ---
server {
    listen 443 ssl http2;
    server_name cms.restrobomb.com;

    # Option A — the wildcard certificate covers *.restrobomb.com (Part 1.4):
    ssl_certificate     /etc/letsencrypt/live/restrobomb.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/restrobomb.com/privkey.pem;
    # Option B — no wildcard: delete the two lines above, leave the block as
    # plain `listen 443 ssl http2;` and run certbot (below) to add its own.

    root /var/www/restrobomb/cms-app/dist;
    index index.html;

    # Image uploads are sent as base64 JSON; the API accepts up to 14 MB on
    # /upload-photo. nginx's default (1 MB) would refuse them with a 413.
    client_max_body_size 14m;

    gzip              on;
    gzip_proxied      any;
    gzip_vary         on;
    gzip_min_length   256;
    gzip_comp_level   5;
    gzip_types application/json application/javascript text/javascript text/css text/plain image/svg+xml;

    # nginx drops server-level add_header lines inside any location that sets
    # its own, so each location repeats the headers it needs.
    location /assets/ {
        try_files $uri =404;
        add_header Cache-Control "public, max-age=31536000, immutable";
        add_header X-Robots-Tag "noindex, nofollow" always;
    }
    location / {
        try_files $uri $uri/ /index.html;
        add_header Cache-Control "no-cache";
        add_header X-Robots-Tag "noindex, nofollow" always;
        add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    }
    location /api/ {
        proxy_pass http://restrobomb_api;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable it and check the configuration **before** reloading:

```bash
sudo ln -s /etc/nginx/sites-available/cms.restrobomb.com /etc/nginx/sites-enabled/
sudo nginx -t                         # must say "syntax is ok" and "test is successful"
# Option B only:
sudo certbot --nginx -d cms.restrobomb.com
```

Don't reload nginx yet — the API goes first (2.5), so the new app never talks
to the old API.

### 2.5 Reload the API, then nginx

```bash
cd /var/www/restrobomb/server
npm ci
pm2 reload <api-process>
pm2 logs <api-process> --lines 30 --nostream      # no crash loop, "Server running on port 8000"
sudo systemctl reload nginx
```

The site-build runner does **not** need a restart: its feed
(`/api/v1/cms/build/*`) and its code are unchanged.

---

## Part 3 — Verify

### 3.1 From the server shell

```bash
curl -s https://cms.restrobomb.com | grep -o '<title>[^<]*</title>'
#   <title>RestroBomb Website CMS</title>
curl -sI https://cms.restrobomb.com | grep -i x-robots-tag
#   X-Robots-Tag: noindex, nofollow
curl -s https://cms.restrobomb.com/api/v1/health
#   {"status":"ok","ok":true,"server":"restrobomb",...}   (proxied API, not HTML)
curl -s -o /dev/null -w '%{http_code}\n' https://cms.restrobomb.com/api/v1/cms/builds/latest
#   401   (route exists, needs a session)
curl -s -o /dev/null -w '%{http_code}\n' https://app.restrobomb.com/api/v1/superadmin/cms/pages
#   401   (old path gone — 401/403, never 200 with data)
curl -s https://<any-restaurant-slug>.restrobomb.com | grep -o '<title>[^<]*</title>'
#   a restaurant's ordering app still loads — the catch-all is untouched
```

### 3.2 In a browser (use a private window)

1. **Root at the CMS:** `https://cms.restrobomb.com` → sign in with a root
   account → Static Pages list loads, build card shows "Site is up to date".
2. **Create a test SEO account:** `https://app.restrobomb.com/superadmin` →
   Admins → new admin, role **Support**, tick only **Website — write** and
   **Website — publish**, username e.g. `seo-golive-check`.
3. **First sign-in:** private window → `cms.restrobomb.com` → sign in as that
   account → you are sent to **Change your password** → change it → Static
   Pages loads.
4. **Dashboard refusal:** same window → `app.restrobomb.com/superadmin/login`
   → sign in as the same account → "This account is for the website CMS. Sign
   in at cms.restrobomb.com."
5. **No shared session:** same window, still signed in to the CMS → open
   `app.restrobomb.com/superadmin` → the **login page**, not the admin menu.
6. **Round trip to the live site** — pick a page whose wording is in code (e.g.
   *Software cost calculator*), so only an SEO field changes:
   1. SEO Settings → append ` (test)` to the meta title → **Save draft** →
      **Submit for review**.
   2. Wait for "Open preview" (1–2 min) → open it (basic-auth password from
      the preview runbook) → the amber PREVIEW banner and the new title.
   3. **Approve** → build card: building → "Site is up to date".
   4. `curl -s https://restrobomb.com/roi-calculator | grep -o '<title>[^<]*</title>'`
      shows the ` (test)` title.
   5. **Undo it:** edit the title back, Save → Submit → Approve (or use the
      build card's **Roll back** to the previous release, which is instant).
7. **Dashboard sidebar:** as root, `app.restrobomb.com/superadmin` has no
   Blog Posts / Static Pages links.
8. **Clean up:** Superadmin → Admins → deactivate or delete `seo-golive-check`.

If any step fails, see Part 6 before rolling back.

---

## Part 4 — Onboard the SEO team

**Accounts** — Superadmin → Admins → new admin, role **Support**:

- Writers: tick only **Website — write**. They can edit, save and submit; they
  cannot approve, publish, unpublish or roll back.
- The approver: tick **Website — write** and **Website — publish**.
- Don't give SEO accounts any other permission — an account with one extra
  platform permission can sign in to the dashboard too.

**What to send them:**

> **Website CMS:** https://cms.restrobomb.com
> Username: `<username>` · Temporary password: `<password>` — you'll be asked
> to set your own (at least 12 characters) on first sign-in.
>
> - **Static Pages**: SEO fields (titles, descriptions, social cards, hide from
>   search) on all 21 pages; the words on Home, Pricing, FAQ, Glossary, Blog,
>   Book a demo, Privacy and Terms.
> - **Blog Posts**: write, submit, and (editors) publish.
> - Nothing goes live until an editor **approves**. Every change gets a
>   **preview** link first. After approval the site updates in 1–2 minutes.
> - A blog post's **URL is permanent once published** — choose the slug
>   before publishing. There are no redirects yet.
> - The editor warns before you leave with unsaved changes; the browser's own
>   Back button does not, so use the links on the page.
> - Five wrong passwords lock the account for 15 minutes.

**Password resets:** there is no self-service reset for these accounts. Root
resets them in Superadmin → Admins.

---

## Part 5 — Rollback

No data changes in either direction, so rolling back is safe at any time.

**The live website went wrong after an approval** — no code rollback needed:
build card → **Roll back to** the previous release (instant), then fix the
content in the CMS.

**The release itself must come out:**

```bash
cd /var/www/restrobomb
git checkout <rollback-sha-from-1.1>          # detached HEAD, on purpose
cd client && npm ci && npm run build
cd ../server && npm ci && pm2 reload <api-process>
sudo rm /etc/nginx/sites-enabled/cms.restrobomb.com
sudo nginx -t && sudo systemctl reload nginx
```

The CMS is back under `/superadmin/blog` and `/superadmin/pages`, and
website-only admins can sign in to the dashboard again.
`cms.restrobomb.com` falls back to the restaurant catch-all. When the fix is
ready: `git checkout main && git pull --ff-only origin main`, then redo Part 2.

---

## Part 6 — Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `cms.restrobomb.com` shows the customer ordering app | CMS server block not loaded | `ls /etc/nginx/sites-enabled/`, check `server_name cms.restrobomb.com;`, `nginx -t`, reload |
| Sign-in page loads, but signing in says "Sign-in failed" / network errors, or `/api/v1/health` returns HTML | `/api/` not proxied in the CMS block, or the app was built with a different `VITE_API_BASE_URL` | Check the `location /api/` block; `cat cms-app/.env` must be `/api/v1`; rebuild |
| Certificate warning on `cms.restrobomb.com` | The `restrobomb.com` certificate is not a wildcard | Option B: `certbot --nginx -d cms.restrobomb.com` |
| "This account does not have access to the website CMS." | The admin has neither website permission | Tick Website — write/publish in Superadmin → Admins |
| "This account is for the website CMS…" at the dashboard | Working as intended for website-only admins | Give the person another platform permission if they genuinely need the dashboard |
| "Account locked. Try again in 15 minute(s)." | Five wrong passwords | Wait, or root resets the password |
| "Too many login attempts. Please try again later." | 10 CMS sign-ins in 15 min from one IP | Wait 15 minutes |
| Saving Home/Pricing/FAQ/… says "no live content yet — run the seed" | Wave-1 seed never ran on production | Part 1.3 → run the wave-1 seed |
| Build card: "Last build failed" | Read the **bottom** of the log box (it opens scrolled to the top). Most common: no published blog post; `CMS_BUILD_URL`/`CMS_BUILD_TOKEN` wrong; runner started with `NODE_ENV=development` | Publish a post / fix the env and `pm2 restart restrobomb-site-builder`. The live site keeps its last good release meanwhile |
| Approvals succeed but restrobomb.com never changes | Runner not running | `pm2 ls`; Part 1.2 |
| "Open preview" asks for a password, or 404s | Preview site behind basic auth, or never built | Password from the preview runbook; click **Build preview** |
| Image upload fails with 413 | nginx body limit | `client_max_body_size 14m;` in the CMS block |
| "AI drafting is unavailable: the AI account is out of credit…" | Anthropic account has no credit | Top up the account; writers can write by hand meanwhile |
| A website-only admin still sees the dashboard menu after the deploy | Their pre-deploy dashboard session (up to 8 h) | Wait it out, have them sign out, or rotate `JWT_SECRET` (signs everyone out — Part 1.5) |

---

## Not in the CMS yet

The SEO team will ask for these; none exist yet:

- Creating new pages (landing, location, comparison pages) — needs a developer.
- Redirects (301s) — and therefore changing a published post's URL.
- Editing the wording of the 13 code-driven pages (features, "for cafes /
  restaurants", "vs" pages, cost calculator, Chotu, nav and footer) — SEO
  fields only.
- Image alt text and an image library; scheduled publishing; author bylines;
  editable blog categories (fixed: Operations, Technology, Growth, Industry).
