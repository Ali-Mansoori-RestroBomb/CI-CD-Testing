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

Deploy the server and website code, then restart the API **and** the runner
together, in one command:

```bash
pm2 restart <api-process> restrobomb-site-builder
```

Never restart only the API. The new API queues preview builds on every
submit; a runner still on the old code does not know a build's `kind`, claims
the preview build as a live one, builds the drafts and publishes them to
`current` — the live site. If the two cannot restart together, stop the
runner first (`pm2 stop restrobomb-site-builder`), restart the API, then start
the runner on the new code.

`website/.gitignore` now ignores `preview-releases/` and `preview` beside
`releases/` and `current`. If this checkout deploys by `git pull`, pull this
release before the first preview build runs, and afterwards check that
`git status --short` in `website/` lists neither. Never commit them, and never
run `git clean -x` in the checkout — it deletes ignored files, the live
releases included.

Optional runner env (defaults shown): `WEBSITE_PREVIEW_RELEASES_DIR=/var/www/restrobomb/website/preview-releases`,
`WEBSITE_PREVIEW_LINK=/var/www/restrobomb/website/preview`. Optional API env:
`WEBSITE_PREVIEW_URL=https://preview.restrobomb.com` (where editor links point).

## 5. Migrate content (every deploy that bumps a schema version)

```bash
cd /var/www/restrobomb/server && node src/scripts/migrate-site-content.js
```

This release has no schemas, so every page is still on code and it prints
`[migrate-site-content] migrated 0 page(s); 21 page(s) have no content schema
yet` (21 = every `SitePage` in the collection). Run it anyway to confirm it
connects. From the first wave on, run it on **every** deploy, before the next
build: the build refuses content at the wrong schema version.

## 6. Verify

1. In the CMS app (cms.restrobomb.com), open Static Pages → FAQ → SEO Settings, change the meta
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

## Wave 1 cutover (Plan 3)

Home, Pricing, FAQ, Glossary, Privacy, Terms, Book a demo and the Blog index
move to the CMS. From this release a site build **needs their content in the
CMS**: a build with it missing fails (the live site keeps serving the last good
release), so the seed runs before anything builds.

The runner spawns `npm run build` in the checkout on disk, so any build it
claims between the code deploy and the seed builds new code against an
unseeded CMS and fails (safe — the live site keeps serving the last good
release — but a spurious failed build card). Stop it before deploying:

1. Stop the runner first (`pm2 stop restrobomb-site-builder`).
2. Deploy the server and website code.
3. Seed wave 1's content — idempotent, never overwrites an edit already made
   in the CMS. Dry run first:

   ```bash
   cd /var/www/restrobomb/website
   MONGODB_URI="$(grep ^MONGODB_URI ../server/.env | cut -d= -f2- | sed -e 's/^["'\'']//' -e 's/["'\'']$//')" \
     node scripts/seed-site-pages.mjs --wave 1 --dry-run
   ```

   Then for real, dropping `--dry-run`. Expect
   `[seed] wave 1: wrote content for 8 page(s); 0 already had content in the
   CMS and were left alone`. A second run prints `[seed] wave 1: wrote content
   for 0 page(s); 8 already had content in the CMS and were left alone`. If it
   says to run `--seo` first, run the SEO seed (Plan 1 runbook), then this.
4. Run the content migration (a no-op today, but part of every deploy):
   `cd ../server && node src/scripts/migrate-site-content.js`
5. Restart the API: `pm2 restart <api-process>`.
6. Start the runner on the new code: `pm2 start restrobomb-site-builder`.
7. Trigger a build (approve any trivial page edit) and watch the build card.
   The log shows `[cms] snapshot: 21 page(s)`.
8. Spot-check that nothing changed: `/`, `/pricing`, `/faq` read exactly as
   before. In the CMS app, Static Pages → FAQ → Content is now an editable
   form, and each row shows "SEO" and "Content" states.

Once this seed has run, changing a homepage journey (its steps, `char`,
`enter` or `cut`) needs a `home` schema version bump with a `migrate` that
rewrites `journeys` from code — editing `website/data/journeys.js` alone no
longer reaches the CMS homepage.

Rollback: revert the commit `feat(cms): wave 1 — …` and redeploy. The pages go
back to code; the content already in the CMS stays and is used again on the
next cutover. The release rollback on the build card restores the previous
HTML instantly while that happens.

After a week of the pages being edited from the CMS without trouble, the
spec's cutover step 5 — deleting the wave's `data/` exports and the
`data/pages/` modules they feed — is a separate change.
