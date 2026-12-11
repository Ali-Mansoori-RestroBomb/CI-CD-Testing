# Deploying the TV KDS — start to finish

>  **1.1 update (WebView shell, hardware pass PENDING):** 1.1.0 is a WebView shell, not a TWA. It needs no `assetlinks.json` and shows no URL bar by construction; the sections below that cover Digital Asset Links apply to 1.0.0 TVs only. Keep the hosted `assetlinks.json` until no 1.0.0 TV remains. Deploy the web client + server BEFORE publishing the 1.1 APK / setting `PRINT_AGENT_KDS_VERSION=1.1.0`. Release APK must be signed with `print-agent-android/restrobomb-kds.keystore`. The 1.1 pass on real hardware has not been done yet.


From a merged `main` to a TV on a kitchen wall. Do the steps in order; several
of them fail silently if done out of sequence.

The pilot runbook (`RUNBOOK-android-tv-kds-pilot.md`) covers the keystore and
what is unproven. This is the deployment itself.

**Before you start you need:** the release keystore already created, a signed
APK already built, and ssh + nginx access on the prod box.

---

## 1. Deploy the code

Nothing about the TV works until the server carries the KDS routes. The quickest
way to tell whether it does:

```bash
curl -sS https://app.restrobomb.com/api/v1/print-agent/version
```

If the response has only `windows` and `android` blocks, prod is running old
code. It needs a `kds` block.

```bash
ssh <prod>
cd /var/www/restrobomb
git pull origin main

cd server && npm ci --omit=dev
cd ../client && npm ci && npm run build      # this also publishes assetlinks.json

pm2 restart <app-name>                        # `pm2 list` if you are unsure
```

Confirm the `kds` block now exists:

```bash
curl -sS https://app.restrobomb.com/api/v1/print-agent/version
```

Expect `"kds":{"latest":"0.0.0","url":null}` — the block exists, the values come
in step 4.

## 2. Verify asset links

`client/public/.well-known/assetlinks.json` is committed, so the client build in
step 1 has already copied it into `dist`. Verify it is really being served —
this is the step whose failure is invisible:

```bash
curl -sS https://app.restrobomb.com/.well-known/assetlinks.json
```

You must get **JSON**. If you get HTML, nginx's SPA fallback
(`try_files $uri $uri/ /index.html`) has swallowed the path and Chrome will
never verify the app — the board runs with a browser address bar across the top,
permanently, and nothing warns you.

The fingerprint in that file must match the keystore that signed the APK you are
about to upload. To check they agree:

```bash
# on your Mac
keytool -list -v -keystore print-agent-android/restrobomb-kds.keystore \
  -alias restrobomb-kds | grep 'SHA256:'
```

That value, colon-separated and uppercase, must equal the one in the served
JSON. If you ever rebuild with a different keystore, this file changes too.

## 3. Host the APK

### 3a. Make a directory that survives a deploy

```bash
ssh <prod>
mkdir -p /var/www/restrobomb/downloads
```

**Outside `client/dist`** deliberately — a Vite build wipes `dist`, so anything
put there disappears at the next deploy.

### 3b. Upload the APK

Deploy order: web client + server first, then upload the APK and set `PRINT_AGENT_KDS_VERSION`/`_URL` (a 1.1 TV on an old client gets no pings and cycles reload/restart). Use `<version>` = `1.1.0` for the current build.

From your Mac, with the version in the filename:

```bash
scp print-agent-android/tv-kds/build/outputs/apk/release/tv-kds-release.apk \
    <prod>:/var/www/restrobomb/downloads/restrobomb-kds-<version>.apk
```

**Never overwrite an existing file.** A TV part-way through a download gets a
corrupt install, and you cannot tell which TVs those were.

### 3c. Serve it — `app.restrobomb.com` block

In `docs/nginx-restrobomb-example.conf` terms, this goes in the
`server_name app.restrobomb.com` block on 443, alongside `location /api/`:

```nginx
    # APK downloads for the Android TV KDS.
    #
    # `alias`, not a subdirectory of `root` — this block's root is
    # client/dist, which a Vite build wipes on every deploy. Files here must
    # outlive that.
    #
    # The explicit type matters: without it nginx serves an .apk as
    # application/octet-stream, and some Android download handlers refuse it.
    location /downloads/ {
        alias /var/www/restrobomb/downloads/;
        types { application/vnd.android.package-archive apk; }
        default_type application/vnd.android.package-archive;
        autoindex off;
    }
```

### 3d. The short URL — `restrobomb.com` block

This is the URL a sales rep types into Downloader on the TV. It goes in the
`server_name restrobomb.com www.restrobomb.com` block on 443:

```nginx
    # The one URL a sales rep types on an Android TV. Exact match, so it beats
    # the marketing site's catch-all try_files below.
    #
    # Repoint this at each release. The URL itself must NEVER change — it is
    # printed in the install guide and people memorise it.
    location = /tv {
        return 302 https://app.restrobomb.com/downloads/restrobomb-kds-<version>.apk;
    }
```

### 3e. Apply and verify

```bash
nginx -t && systemctl reload nginx

curl -sSI https://app.restrobomb.com/downloads/restrobomb-kds-<version>.apk | head -3
curl -sSI https://restrobomb.com/tv | head -3
```

Expect `200` with `Content-Type: application/vnd.android.package-archive` on the
first, and `302` with the right `Location:` on the second.

## 4. Wire the update channel

On the Node server's env, then restart:

```
PRINT_AGENT_KDS_VERSION=<version>   # 1.1.0 for the WebView shell
PRINT_AGENT_KDS_URL=https://app.restrobomb.com/downloads/restrobomb-kds-<version>.apk
```

Point it at the **versioned** file, not `/tv`. A TV must never be redirected to
a build it did not ask for.

```bash
curl -sS https://app.restrobomb.com/api/v1/print-agent/version
```

The `kds` block should now carry your version and URL.

Setting `VERSION` equal to what the TVs already run is correct and produces no
prompt — the comparison is strictly-greater semver (`UpdateChecker.isNewerSemver`),
so `1.0.0` published against `1.0.0` installed offers nothing, and the `0.0.0`
default can never trigger a downgrade.

## 5. Turn the feature on — one outlet

```bash
cd /var/www/restrobomb/server
node src/scripts/set-store-flag.js tvKds                       # who has it now
node src/scripts/set-store-flag.js tvKds on "Sip & Ku"          # dry run
node src/scripts/set-store-flag.js tvKds on "Sip & Ku" --apply
```

House rule: Sip & Kush first, then one store at a time. Without the flag there
is no Settings section and no way to generate a pairing code.

**Check the outlet is not `kot_only`** before mounting a panel — that renders
`KitchenDisplayOff` by design and the board will be blank.

## 6. Put it on a TV

Hand the rep `INSTALL-tv-for-sales.md`, or the published version of it. Their
whole flow is: install Downloader, allow it to install apps, type
`restrobomb.com/tv`, install, then type a pairing code from the dashboard.

## 7. Verify on the first TV, before promising anything

The pilot runbook §8 has the full list. The four that would send you back:

- **No address bar** across the top. If there is one, asset links are wrong —
  step 2, or the keystore does not match.
- **The app is listed in the TV's own launcher**, with its banner.
- **It survives a reboot** still paired. Best-effort — some manufacturers gate
  autostart behind a settings toggle.
- **The screen does not sleep** across a service. Turn off the TV's own
  screensaver: Settings → Device Preferences → Screen saver → Off.

---

## Releasing a new version later

1. Bump `versionName` **and** `versionCode` in `tv-kds/build.gradle.kts`.
   `versionCode` must always increase or Android refuses the install.
2. `./gradlew :tv-kds:assembleRelease` — the **same keystore**, always.
3. `scp` up as `restrobomb-kds-<new>.apk`. Never overwrite.
4. Repoint `location = /tv` at the new file, `nginx -t && systemctl reload nginx`.
5. Bump `PRINT_AGENT_KDS_VERSION` and `PRINT_AGENT_KDS_URL`, restart Node.

Every paired TV shows **Install KDS update** on its own screen within a minute.
No visits.

**The keystore is the one thing that must never change.** A different signing key
makes Android treat it as a different app and refuse to update over the existing
install — every TV then needs an uninstall, a reinstall, and a re-pair, because
uninstalling clears the stored device token.

## Rolling back — what you cannot undo once 1.1 TVs are in the field

- **Never roll the web client back past the 1.1 merge (`feat/kds-proper`).** A
  1.1 TV's watchdog reloads the board after 30 s without a `RbKds.alive()` ping,
  and restarts it 90 s after a reload that never pings. Only the web client sends
  those pings, so an older client turns every 1.1 TV into a reload / restart loop
  for the whole service. Roll back the server alone if you must, or fix forward.
- **An APK cannot be rolled back over the air.** Android refuses to install a
  lower `versionCode` over a higher one, so pointing `PRINT_AGENT_KDS_URL` at an
  older APK does nothing (or fails on the TV). To undo a bad 1.1.x, ship a new
  1.1.(x+1) with a higher `versionCode` — signed with the same keystore — that
  carries the fix or the old behaviour.
- **Keep `client/public/.well-known/assetlinks.json` while any 1.0.0 TV remains.**
  1.1 ignores it, but a 1.0.0 TV is a TWA: removing the file puts a URL bar on it.
