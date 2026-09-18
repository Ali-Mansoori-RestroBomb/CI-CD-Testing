# Runbook — Website SEO CMS (Plan 1) deploy

Prerequisite: the blog CMS is deployed per `RUNBOOK-blog-cms-deploy.md`
(site-build-runner running, Nginx on `website/current`, `CMS_BUILD_URL` and
`CMS_BUILD_TOKEN` set for the runner).

No new env vars, no Nginx change, no new PM2 process.

1. Deploy the server and restart the API and the runner:
   `pm2 restart <api> site-build-runner`
2. Seed page SEO from the code (idempotent; never overwrites an applied value):
   `cd website && MONGODB_URI="$(grep ^MONGODB_URI ../server/.env | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//')" node scripts/seed-site-pages.mjs --seo`
   (the `sed` strips quotes around the value in `.env`, which would otherwise
   become part of the URI). Expect `upserted 21` on the first run, `upserted 0`
   afterwards.
   From here on `live.seo` holds full copies of the code defaults, so editing
   `website/lib/seo/defaults.js` (or the PLATFORM/SEGMENTS meta) only changes
   the editor's placeholders; live SEO changes go through the CMS.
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
