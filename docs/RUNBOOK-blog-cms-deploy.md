# Blog CMS Deploy + Cutover Runbook

Deploys the CMS-backed blog (spec: `docs/superpowers/specs/2026-09-10-website-blog-cms-design.md`,
plan: `docs/superpowers/plans/2026-09-10-website-blog-cms.md`) and cuts the marketing site over from
the hardcoded `website/data/blog/posts.jsx` to content stored in MongoDB and published through the
dashboard.

**Run this in order.** Each numbered step is verified before the next. Stop and fix if a verification
fails — do not proceed on a "probably fine."

**What's being deployed:** a build-time content endpoint on the API (`/api/v1/cms/build/posts`), a
release-publish pipeline (`site-build-runner.js` + `siteRelease.js`) that builds the Next.js site and
atomically swaps a `current` symlink, a MongoDB-backed release lease that replaces the old
filesystem lock, and a blog editor in the superadmin dashboard.

**A note on `server/.env` and your shell.** Several steps below run a command (`mongosh`, `redis-cli`,
`npm run build`) that needs a value that lives only in `server/.env` — `MONGODB_URI`, `REDIS_URL`,
`CMS_BUILD_URL`, `CMS_BUILD_TOKEN`. Your operator shell does not have these set just because the API
process does — `server/.env` is loaded by `dotenv` inside the Node processes (`loadServerEnv.js`),
never by your shell. Every step that needs one of these values says **"source `server/.env`
first"**, meaning:
```bash
set -a; . /var/www/restrobomb/server/.env; set +a
```
Skipping this silently points the command at `localhost`/empty defaults instead of erroring — e.g.
`mongosh "$MONGODB_URI"` with nothing sourced connects to `localhost:27017`, not production, and
looks like it worked.

---

## Step 1 — Deploy the code

```bash
cd /var/www/restrobomb
git pull
cd server && npm ci
cd ../website && npm ci
```

- [ ] `npm ci` in **both** directories — `website/package.json` picked up new dependencies this
      release (`tsx`, `turndown`, `turndown-plugin-gfm`, `next-mdx-remote`), and `server/` gained the
      CMS build/release-lease code this runbook depends on. Skipping either leaves the migration
      script or the build-token endpoint missing at runtime.
- [ ] Do **not** restart the API yet — `server/.env` doesn't have the new keys yet (Step 2). Restart
      once, after both the code and the env are in place, so you don't chase a stale-process red
      herring.

---

## Step 2 — Environment variables

Task 8's `site-build-runner.js` (and the API's rollback endpoint) load `server/.env` themselves —
see `server/src/scripts/loadServerEnv.js`. Neither PM2 nor any wrapper script supplies configuration;
every key below must be **present in `server/.env`** before you go further.

- [ ] `MONGODB_URI` — must already be set (this is the existing API connection string). Both the
      build queue (`SiteBuild` documents) and the release lease (`ReleaseLock` document) live in
      this database, so if the API is up, this is already correct. Confirmed as part of Step 3 below.

- [ ] `CMS_BUILD_URL` — point this at the API **over loopback**, not the public domain:
      ```
      CMS_BUILD_URL=http://127.0.0.1:<PORT>/api/v1/cms/build
      ```
      where `<PORT>` is this API's own `PORT` from `server/.env` (default `5000`). The build runner
      and the API run on the same VPS, and the website build fetches this URL at build time on
      **every** publish. The public URL (`https://app.restrobomb.com/api/v1/cms/build`) would send
      every site build out through public DNS, Nginx and TLS just to reach its own machine — an
      expired certificate or a DNS hiccup would then fail every site build. Loopback removes that.
      `CMS_BUILD_TOKEN` (below) still gates the endpoint either way.

- [ ] `CMS_BUILD_TOKEN` — generate with:
      ```bash
      node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
      ```
      Paste the generated hex value into `server/.env` with **no surrounding quotes or spaces** — a
      value that is only whitespace passes an unset-check but gates nothing, and the build-token
      endpoint (Task 7) refuses every request when this is unset entirely, so an outright empty value
      fails loudly while a whitespace-only one is a quieter trap. Read what you pasted back before
      moving on.

- [ ] `WEBSITE_DIR=/var/www/restrobomb/website`

      This is read by **both** the runner (which publishes releases) and the API server (which lists
      releases and drives rollback). If one process has it set and the other falls back to its own
      `cwd`-derived default, the two can disagree about where releases live — the API could roll back
      a directory the runner never wrote to. Set it once, in `server/.env`, so both processes agree.

- [ ] **Restart the API now** — the new code from Step 1 and the new env vars above both need a
      fresh process; it does not hot-reload either. `WEBSITE_DIR` in particular must be live in the
      API process before Step 10's rollback path is trustworthy.

- [ ] **Confirm the build endpoint is actually reachable on loopback**, at the port you configured
      above, before relying on it. Source `server/.env` first so `$PORT` is the real value:
      ```bash
      set -a; . /var/www/restrobomb/server/.env; set +a
      curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT:-5000}/api/v1/cms/build/posts"
      ```
      Expect `401` (no token supplied). That proves the route is reachable and the gate is closed —
      anything else (connection refused, a 404, a 200) means `CMS_BUILD_URL` or the API itself is
      misconfigured, and nothing past this point will work.

---

## Step 3 — Confirm the database write concern

The release lease (`ReleaseLock`, a single document with `_id: 'site-release'` — see the
"release lock is held" troubleshooting entry below) only serializes publishes and rollbacks
correctly if a lease write that the driver reports as acknowledged cannot later be silently rolled
back by a replica-set failover. Under write concern `w:1` that can happen, and two processes could
then each believe they hold the lock at once.

- [ ] Confirm `MONGODB_URI` requests **majority** write concern — either `w=majority` appears
      explicitly in the connection string, or the cluster's default write concern is majority.
      MongoDB Atlas defaults to majority, but verify it rather than assume it. **Source `server/.env`
      first** — `mongosh "$MONGODB_URI"` with nothing sourced silently connects to
      `localhost:27017`, not production, which looks like a pass for the wrong reason:
      ```bash
      set -a; . /var/www/restrobomb/server/.env; set +a
      mongosh "$MONGODB_URI" --quiet --eval "db.adminCommand({ getDefaultRWConcern: 1 }).defaultWriteConcern"
      ```
      Expect `{ w: 'majority', ... }` (or the connection string itself to already carry
      `w=majority`, in which case that overrides the cluster default per-connection and this check
      is confirming the belt, not just the braces).

---

## Step 4 — Migrate content (runs exactly once)

Do this **before** the first manual build in Step 5. The blog pages (`app/blog/page.js`,
`app/blog/[slug]/page.js`) and the sitemap (`app/sitemap.js`) all read published posts from the CMS
now, not from `posts.jsx` — so a build attempted before this step has run finds zero published posts
in the database and fails on purpose (`assertPublishable` in `lib/cms.js` refuses to ship a blog with
nothing in it). Migrating first is what makes Step 5's build succeed.

```bash
cd /var/www/restrobomb/website
npx tsx scripts/migrate-blog-to-cms.mjs --dry-run
```

Read the dry-run output: it must report every post converted with no text lost, and every published
post passing `validateForPublish`. **Only if that is clean**, run it for real, without the flag:

```bash
npx tsx scripts/migrate-blog-to-cms.mjs
```

> **This command runs exactly once, ever, and only before anyone touches a post in the CMS editor.**
> `migrate-blog-to-cms.mjs` (without `--dry-run`) upserts every post's `body`, `title`, `status`,
> `relatedSlugs` and `publishedAt` straight from `posts.jsx`, unconditionally, on every run. Run it a
> second time — even by accident, even "just to be safe" — and it silently overwrites whatever an
> editor has since changed in the CMS, and it can silently **re-publish a post an editor
> unpublished**, because it always writes `status: 'published'` for every post that isn't draft in
> `posts.jsx`. It writes no revision recording that this happened — `BlogPostRevision` only gets an
> "imported" entry the *first* time a post is migrated (see the script's own header comment), so a
> re-run leaves no trace in the post's history for an editor to notice or undo from. Do this step
> once, confirm it in Step 10, and then never run it again — not even after the cutover commit in
> Step 11, when `posts.jsx` no longer exists to read from anyway.

- [ ] Run `npx tsx`, not bare `node` — the script imports `posts.jsx`, which is JSX; bare `node`
      cannot parse it (see the comment at the top of `migrate-blog-to-cms.mjs`).
- [ ] The migration script loads `server/.env` itself (same `loadServerEnv.js` side-effect import
      `site-build-runner.js` uses — see the script's own imports), so it does not need `server/.env`
      sourced into your shell first. It does need `MONGODB_URI` to already be set in `server/.env`
      from Step 2.

---

## Step 5 — First release directory

```bash
set -a; . /var/www/restrobomb/server/.env; set +a
cd /var/www/restrobomb/website
mkdir -p releases
npm run build
mv out releases/$(date -u +%Y%m%d-%H%M%S)
ln -sfn releases/$(ls -1 releases | tail -1) current
```

- [ ] **Source `server/.env` before `npm run build`.** The build fetches published posts from the
      CMS at build time (`lib/cms.js#fetchPublishedPosts`) and needs `CMS_BUILD_URL` and
      `CMS_BUILD_TOKEN` as real environment variables in the shell that runs `next build` — they are
      not read from a `.env` file by the website build itself. Without them sourced, this build fails
      with `CMS_BUILD_URL and CMS_BUILD_TOKEN must be set to build the site`, not because anything is
      broken, but because your shell doesn't have what the API process has.
- [ ] Do this **before** starting the runner in Step 7, and **after** Step 4's migration — a manual
      `ln` here does not take the release lease, and it is only safe while nothing else can publish;
      the migration is what puts real content behind this first build.
- [ ] The `ln -sfn` target above is a **relative** symlink (`releases/<name>`, not an absolute path).
      That is intentional and fine: both the runner's prune logic and the dashboard's release listing
      identify the live release by `basename`, so a relative or absolute target both work.
- [ ] Confirm `current` resolves and serves real content:
      ```bash
      ls -la /var/www/restrobomb/website/current/index.html
      ```

---

## Step 6 — Nginx

Do this only **after** `current` exists (Step 5). Change

```
root /var/www/restrobomb/website/out;
```

to

```
root /var/www/restrobomb/website/current;
```

in **both** the `restrobomb.com` and `www.restrobomb.com` server blocks. Then:

```bash
nginx -t && systemctl reload nginx
```

- [ ] **Verify the site loads before continuing.** Load `https://restrobomb.com` and confirm it
      renders. This step edits the config **on the VPS only** — do not commit `nginx-restrobomb.conf`
      yet. That edit is folded into the cutover commit in Step 11, once the CMS path is verified live
      (Step 10), so the repo's tracked copy never describes a config the site isn't actually running
      yet.

---

## Step 7 — Start the runner

```bash
cd /var/www/restrobomb/server
pm2 start src/scripts/site-build-runner.js --name restrobomb-site-builder
pm2 save
```

- [ ] **What to expect on startup:** the runner first reclaims any builds a previous runner left
      stranded in `running` (crash, deploy, memory cap), marking each `failed` with a log line noting
      it was reclaimed after a restart. On a fresh install there should be none. On a redeploy, the
      dashboard (`/superadmin/blog`) may briefly show one or two builds marked failed this way —
      that is expected and is **not** a sign of a broken deploy. Don't roll back a healthy deploy
      because of it.

---

## Step 8 — Grant permissions

In the dashboard, at `/superadmin/admins`:

- [ ] Give **yourself** both `content` ("Blog — write") and `content_publish` ("Blog — publish").
- [ ] Give the collaborator who will write posts `content` ("Blog — write") only, unless they also
      publish.

---

## Step 9 — Decide on the AI drafting budget, and Redis

"Draft with AI" (Task 10, in the blog editor) sends one smart-model request per click, up to 8000
output tokens each, through `checkAndIncrement()` in `server/src/services/claudeBudget.js` — the
legacy, global, non-restaurant-scoped guard gated by `CLAUDE_DAILY_MAX_CALLS`
(`blogDraft.service.js` calls this one, not the per-restaurant `checkAndIncrementBudget`).

- [ ] **With `CLAUDE_DAILY_MAX_CALLS` unset — the default — drafting has no daily cap.** The only
      thing slowing repeated clicks down is the generic per-minute IP rate limiter, which limits
      request *rate*, not daily *spend*. Decide whether you want a cap. If so, set
      `CLAUDE_DAILY_MAX_CALLS=<n>` in `server/.env` — but don't restart yet; confirm Redis first
      (next bullet), then restart per the bullet after that.

- [ ] **If you DO set `CLAUDE_DAILY_MAX_CALLS`, Redis stops being optional for correctness — and an
      unreachable Redis can HANG "Draft with AI" rather than degrade it.** This was confirmed by
      calling `checkAndIncrement()` directly with `REDIS_URL` pointed at a closed port and a cap set:
      the call neither resolved nor rejected within 20 seconds. This matches `claudeBudget.js`'s own
      comment on `_setRedisClientForTests` — node-redis's default `reconnectStrategy` retries forever
      on `ECONNREFUSED` rather than rejecting, so `getRedis()` can simply never resolve against an
      actually-unreachable Redis. The in-memory fallback code path in `checkAndIncrement()` is real,
      but it only runs once `getRedis()` resolves to `null` — which an unreachable Redis may never do.
      **Do not rely on "it'll just fall back to in-memory" once a cap is set.**
      - [ ] If you set a cap, confirm Redis answers before you start (or restart) the API — source
            `server/.env` first so `$REDIS_URL` is the real value, not the shell's default:
            ```bash
            set -a; . /var/www/restrobomb/server/.env; set +a
            redis-cli -u "${REDIS_URL:-redis://localhost:6379}" ping
            ```
            Expect `PONG`. Anything else and the API must not be (re)started with
            `CLAUDE_DAILY_MAX_CALLS` set until Redis is reachable.
      - [ ] If Redis was unreachable when the API last started and you've since fixed it, **restart
            the API.** `claudeBudget.js` latches `redisFailedOnce` for the life of the process the
            first time a connection attempt fails — a running process that saw Redis down at boot
            does not retry it on its own once Redis comes back.

- [ ] **After setting or changing `CLAUDE_DAILY_MAX_CALLS` in `server/.env`, restart the API.** This
      is not optional and not implied by anything above: `DAILY_MAX` in `claudeBudget.js` is a
      top-level `const`, read once from `process.env.CLAUDE_DAILY_MAX_CALLS` when the module is first
      imported (`server/src/services/claudeBudget.js:105-107`). A running process never re-reads
      `server/.env` — editing the value there and leaving the process running silently keeps the old
      cap (or no cap at all) in effect. Do this restart **after** the Redis `PONG` check above passes,
      not before.

- [ ] **The cap is only accurate across cluster workers when Redis is reachable.** Under
      `npm run start:cluster` (`server/cluster.js`), each worker that falls back to its own
      in-memory counter multiplies the effective cap to `CLAUDE_DAILY_MAX_CALLS × workers` instead of
      the operator's actual number — on top of the hang risk above, this is the other reason cluster
      mode needs Redis actually up, not just configured.

- [ ] The cap resets at **UTC midnight (05:30 IST)**, not IST midnight — note this so an early-morning
      count reset isn't mistaken for a bug.

---

## Step 10 — Verify the new path before cutting over

- [ ] Publish a trivial edit to a live post from the CMS editor (`/superadmin/blog`).
- [ ] Watch the build card on that page reach **"Site is up to date."**
- [ ] Confirm the edit is live on `https://restrobomb.com`.
- [ ] Confirm **all seven published posts** still render correctly (title, body, related links).

Do not proceed to Step 11 until every one of these is true.

---

## Step 11 — Cutover

**Only after Step 10 is verified in production.** One commit holds exactly two changes: the deletion
of `posts.jsx`, and the `nginx-restrobomb.conf` edit from Step 6 (the repo's tracked copy, matching
what has been live on the VPS since Step 6), so the commit records both the code and the
infrastructure change that made it safe to delete the file.

```bash
cd /var/www/restrobomb
git rm website/data/blog/posts.jsx
```

Then edit the repo's `nginx-restrobomb.conf` so its `root` lines read
`root /var/www/restrobomb/website/current;`, the same change Step 6 made on the live config.

**Stop the build runner before building by hand.** The build below runs inside the runner's own
`website/` directory, and a publish that starts during it makes the runner `rm -rf website/out`
under your build:

```bash
pm2 stop restrobomb-site-builder
```

Then, **with `server/.env` sourced** (same reason as Step 5 — the build needs
`CMS_BUILD_URL`/`CMS_BUILD_TOKEN` as real environment variables, and by this point they're the only
source of blog content there is):

```bash
set -a; . /var/www/restrobomb/server/.env; set +a
(cd /var/www/restrobomb/website && npm run build)
pm2 start restrobomb-site-builder
```

- [ ] Restart the runner **whether or not the build succeeded**. The live site is unaffected either
      way (this build never touches `current`); a stopped runner just means every publish queues
      and nothing ships.

Expected: the build succeeds reading only from the CMS (no `posts.jsx` to fall back to). Then stage
the two paths by name — **never `git add -A` or `git add .` here**. This checkout is the live box:
it holds `website/releases/` (every full static build) and the `website/current` symlink nginx
serves from. Both are gitignored now, but a commit that picked them up would let a later `git pull`
repoint the live site.

```bash
git add nginx-restrobomb.conf        # the deletion is already staged by `git rm`
git status --short                   # expect exactly two lines:
                                     #   D  website/data/blog/posts.jsx
                                     #   M  nginx-restrobomb.conf
git commit -m "feat(cms): cut the blog over to the CMS and delete the hardcoded posts"
```

- [ ] If `git status --short` shows anything other than those two staged lines, stop and unstage
      it (`git restore --staged <path>`) before committing.

---

## Rollback plan

If the CMS path misbehaves after cutover:

- **Site-level rollback (instant, no build):** from the dashboard's release list
  (`/superadmin/blog`), roll back to a previous release. This just repoints the `current` symlink —
  it needs the release lease (see troubleshooting below) but nothing else.
- **If the build pipeline itself is broken:** `git revert` the cutover commit and rebuild by hand —
  `posts.jsx` is still in git history at the commit this reverts.

---

## Troubleshooting

### "release lock is held" on every publish and rollback

The release lease is a single MongoDB document (`ReleaseLock`, `_id: 'site-release'`) — **there is
no `.release-lock` directory anymore**; that filesystem convention was removed. Do not look for one
or try to delete one.

If every publish and rollback fails this way, a previous holder likely crashed mid-operation and its
lease has not expired yet. The lease expires on its own within 60 seconds — wait a minute and retry.

**Do not delete the `ReleaseLock` document by hand** while a publish may be running. That is the one
action that can let two publishes or rollbacks repoint the live site at once — the exact race the
lease exists to prevent.

### Published, the build says succeeded, the site didn't change

This is the failure most likely to be misdiagnosed, because every visible signal looks healthy: the
post shows `published`, the latest `SiteBuild` shows `succeeded` and is newer than the edit, and the
release symlink was swapped — but the live page still shows the old content.

The website build fetches published posts from the CMS at build time. Next.js keeps a data cache
under `website/.next/cache/`, and that directory **persists between builds** because the runner
rebuilds in the same directory every time. The current code fetches with a plain `node:http`/
`node:https` request specifically so it can never be served from that cache (verified with two
builds against a changing stub CMS, no cache cleared in between). A later code change — for instance,
someone adding caching to that fetch — could reintroduce the leak.

What to do:

1. Confirm the post really is `published` in the CMS, and that the latest build is `succeeded` and
   newer than the edit. If either isn't true, this isn't the bug you're looking at.
2. If both are true, stop the runner (`pm2 stop restrobomb-site-builder`), delete
   `website/.next/cache/`, start the runner again, and publish again (or make any edit to a live
   post) to trigger a fresh build.
3. If that fixes it, the data cache was replaying stale content — report it as a bug. Clearing the
   cache is a workaround, not a fix.

Deleting `website/.next/cache/` is always safe: it holds only build-time caches and the next build
recreates it. **Never delete `website/releases/` or `website/current`** — those are the live site
and its entire rollback history.

### Unpublishing the last remaining published post has no effect

The website build deliberately refuses to produce a blog with zero published posts — this stops a
misconfigured `CMS_BUILD_URL` (pointing at the wrong or an empty database) from silently shipping an
empty blog.

The consequence: if only one post is left published and you unpublish it, the unpublish enqueues a
rebuild, that rebuild refuses the empty set and fails, and the site keeps serving the previous
release — which still contains the post you just tried to take down. Every later build fails the same
way until at least one post is published again.

- **To take one post down while others stay up:** unpublish it normally. This works fine.
- **To take the whole blog down** (e.g. the only remaining post has a legal problem): unpublishing
  will not do it. Roll back instead, from the dashboard's release list, to a release that predates
  the post. The rollback is instant and needs no build.

This behaviour is a deliberate design choice, recorded here as an open decision for the product
owner — this runbook describes it, it does not change it.
