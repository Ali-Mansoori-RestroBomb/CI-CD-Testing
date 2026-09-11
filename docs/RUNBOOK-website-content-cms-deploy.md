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

This release has no schemas, so every page is still on code and it prints
`[migrate-site-content] migrated 0 page(s); 21 page(s) have no content schema
yet` (21 = every `SitePage` in the collection). Run it anyway to confirm it
connects. From the first wave on, run it on **every** deploy, before the next
build: the build refuses content at the wrong schema version.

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
