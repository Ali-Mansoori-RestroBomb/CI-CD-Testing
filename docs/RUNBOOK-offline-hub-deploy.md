# Offline Hub Deploy + Test Runbook — 2026-09-03

Deploy + smoke test for the offline hub: during an internet outage the shop's counter PC serves the
dashboard to every till and captain tablet on the LAN, takes orders into an append-only log, and
drains that log back to the cloud when the line returns.

Run this on **Sip & Kush only** first. Do not widen until it has held for a full trading week.

**What's being deployed — three pieces that must go together:**
- **Server:** dashboard-bundle publishing, hub designation, hub snapshot, hub replay, hub recovery.
- **Dashboard build:** the same bundle the cloud serves is what the hub serves. No separate build.
- **Windows print-agent EXE:** a re-release. The hub lives inside the agent every store already runs
  for printing, so this EXE ships to the whole fleet even though the feature is off for all but one.

**The gate is two locks, not one.** `flags.offlineHub` (per store, default `false`) AND the
`offlineMode` plan feature. Both must be on. A store missing either sees nothing and can write nothing.

---

## Step 0 — Before touching prod

- [ ] Confirm the fleet risk is understood: this EXE goes to every store that updates. The hub code
      is inert without the flag, but the agent process is shared with printing. If the agent dies,
      **printing stops for that store**. Watch agent connectivity after release, not just the pilot.

- [ ] Set the bundle directory on the cloud server. Without it the server falls back to
      `<cwd>/../client/dist`, which is correct only when the API and the built dashboard sit
      side by side. If they do not, the hub downloads nothing and serves 503 forever.
      ```
      DASHBOARD_BUNDLE_DIR=/var/www/restrobomb/client/dist
      ```

- [ ] Confirm the dashboard has actually been built on the server. `ls "$DASHBOARD_BUNDLE_DIR"`
      must show `index.html` and an `assets/` directory. An empty directory yields an empty
      manifest and a hub that serves nothing.

- [ ] Note the current prod commit SHA for rollback:
      ```bash
      git log --oneline -1
      ```

- [ ] Confirm `flags.offlineHub` is off everywhere before deploy:
      ```bash
      cd server && node src/scripts/set-store-flag.js offlineHub
      ```

---

## Step 1 — Deploy the server

- [ ] `git pull` on the production server, `npm install --production` in `server/`, restart PM2.

- [ ] Verify the bundle manifest answers (unauthenticated, rate-limited):
      ```bash
      curl -s https://app.restrobomb.com/api/v1/print-agent/dashboard-bundle/manifest | head -c 300
      ```
      Note the host: **app**.restrobomb.com, not api.restrobomb.com. nginx serves the dashboard AND
      proxies /api/ from the same host; `api.restrobomb.com` answers every /api/ path with the SPA's
      index.html at status 200. A wrong host here does not look like an error — it looks like HTML,
      which reads as "the deploy is broken" when the deploy is fine.
      ```
      ```
      Expect a JSON manifest with a version and a non-empty file list. An empty list means
      `DASHBOARD_BUNDLE_DIR` is wrong — fix before going further.

---

## Step 2 — Release the Windows agent

- [ ] Build and upload the EXE, then set the self-update vars so existing agents pick it up:
      ```
      PRINT_AGENT_WINDOWS_VERSION=<new version>
      PRINT_AGENT_WINDOWS_URL=https://<cdn>/print-agent-setup-<new version>.exe
      ```

- [ ] Restart the API so `GET /api/v1/print-agent/version` serves the new values.

- [ ] Watch the fleet for 30 minutes. Agents self-update on connect. **The signal that matters is
      printing, not the hub**: place a real order on two or three non-pilot stores and confirm the
      KOT and bill still print.

---

## Step 3 — Prepare the counter PC (pilot store, on site)

- [ ] **Give the counter PC a fixed address.** A DHCP lease that moves breaks every cached hub URL
      on every tablet, and the tablets cannot re-discover while the internet is down — that is the
      whole point of failure. Prefer a DHCP reservation on the router keyed to the PC's MAC.
      This shop class has already lost printer IPs to lease churn; treat it as expected, not unlucky.

- [ ] **Open the port inbound.** Windows Firewall blocks it by default and the failure is silent
      from the tablet's side — it simply cannot reach the hub.
      ```
      netsh advfirewall firewall add rule name="RestroBomb Offline Hub" ^
        dir=in action=allow protocol=TCP localport=7180
      ```

- [ ] Confirm from a tablet on the same wifi, while the internet is still up, that
      `http://<counter-pc-ip>:7180` loads a login page.

---

## Step 4 — Turn it on for the pilot store

- [ ] Confirm the store's plan carries the `offlineMode` feature. Without it the settings panel
      stays hidden and the server refuses the designation write.

- [ ] Dry run, then apply:
      ```bash
      cd server && node src/scripts/set-store-flag.js offlineHub on "Sip & Ku"
      cd server && node src/scripts/set-store-flag.js offlineHub on "Sip & Ku" --apply
      ```

- [ ] In the dashboard as the owner: Settings > Offline server. Pick the counter PC and click
      "Make this the hub". The panel then names the address staff will land on.

- [ ] **Leave it online for several minutes and re-open the panel.** It must say it has copied the
      menu, with a timestamp. Until that line appears the hub has no roster and no menu, and an
      outage would strand the shop. Do not proceed to the outage test before you see it.

---

## Step 5 — The real test: cut the internet

Do this before service, with the owner watching. Nothing below is simulated — unplug the WAN.

- [ ] Unplug the internet at the router. Leave wifi up.
- [ ] On a captain tablet, wait. It should move to the hub **by itself**, with no countdown and no
      staff action. Staff should not be asked to type an address.
- [ ] Log in on the hub as a captain, punch an order to a table, and confirm the KOT prints.
- [ ] Punch from a second device and confirm both devices see each other's orders.
- [ ] Settle a bill and confirm the bill prints.
- [ ] Confirm order labels are per-device (`A-3`, `B-7`) and never collide between devices.
- [ ] Try a cashier login and confirm a counter punch works — cashier is in the punch gate, and
      this is the role most likely to be broken by a permissions change.

## Step 6 — Restore the internet

- [ ] Plug the WAN back in.
- [ ] Devices return to the cloud on their own.
- [ ] **The drain rides the hourly refresh cycle, so allow up to an hour** before every offline order
      appears in the cloud. This is the current known behaviour, not a fault. Do not let anyone
      re-punch the missing orders during that window — that is how duplicates get created by hand.
- [ ] Once drained, reconcile: every order punched during the outage appears in the cloud
      **exactly once**, with the right staff name against it, and the day's total matches the till.

---

## If the counter PC dies during an outage

The op-log is the recovery artifact. On the dead PC's disk, in the print agent's data directory,
`oplog.jsonl` holds every order punched during the outage. Owner uploads it at
Settings > Offline server > Recovery. Re-uploading the same file is safe by design: ops already
applied are reported as already there, not applied twice.

---

## Rollback

Fastest, no deploy needed — turn the flag off:
```bash
cd server && node src/scripts/set-store-flag.js offlineHub off "Sip & Ku" --apply
```
The shop returns to cloud-only immediately.

**Orders already on the counter PC still come home after the flag goes off.** The flag decides whether
the hub may take NEW orders; it no longer decides whether takings already recorded may be handed back.
An undrained log still drains on the agent's next cycle, and Settings > Offline server > Recovery still
accepts the upload. Check the count the hub settings panel reports anyway, so you know whether to wait
for the drain before you walk away — but a non-zero count is no longer a reason to keep the flag on.

Two things a rollback does NOT reopen: the plan gate (an inactive plan, or `offlineMode` off the plan,
still refuses both routes) and the 24-hour window a machine gets after the hub role moves to a
different PC. Move the role and leave the old machine undrained for more than a day and the log has to
come back by upload.

If the server itself must be rolled back, redeploy the prior SHA; the agent tolerates the bundle
endpoints disappearing.

---

## Known limitations to tell the owner before they rely on this

- **The kitchen board does not accept status changes offline.** Tickets appear and accumulate; nobody
  can mark them ready until the cloud returns. Kitchens that drive off the board need paper for the
  duration.
- **Offline orders reach the cloud on the hourly cycle**, so reports lag by up to an hour after
  reconnect.
- The customer scan-to-order PWA is **not** served by the hub. Customers cannot self-order during an
  outage; staff punch for them.

---

## Appendix: setting up while the shop is mid-service

Written for JK, where the install happens during trading rather than on a quiet morning. The ordering
matters: everything in Phases 1 and 3 is invisible to a working till, Phase 2 is the only step that
interrupts anything, and Phase 4 cannot honestly be done during service at all.

### Phase 0 — before leaving (nothing touches the shop)

- [ ] Cloud server deployed. The hub endpoints are additive: no existing store's behaviour changes,
      and every store's flag stays off.
- [ ] Windows agent EXE built and on a USB stick, **plus a copy of the currently installed version**
      next to it. The rollback matters more than the upgrade.
- [ ] Hub exercised end to end on a development machine with the WAN actually unplugged.

### Phase 1 — at the shop, zero disruption (safe during service)

- [ ] **DHCP reservation** for the counter PC on the router — a reservation, not an IP change, so it
      takes effect at the next lease renewal and drops nothing now. Note the address.
- [ ] **Firewall rule** on the counter PC. No restart, no interruption:
      ```
      netsh advfirewall firewall add rule name="RestroBomb Offline Hub" ^
        dir=in action=allow protocol=TCP localport=7180
      ```
- [ ] **Install the Android shell on a spare tablet**, never on a till that is currently taking
      orders. Working tablets keep using the browser PWA; the shell coexists with it.

### Phase 2 — the one disruptive step: replacing the print agent

Printing STOPS while the agent restarts. Everything else here is reversible in seconds; this is the
step that can visibly hurt service, so treat it as the only real risk.

- [ ] Pick a genuine lull. Tell the counter staff what is about to happen.
- [ ] Stop the old agent, install the new EXE, and **start it with Run as administrator**.

      Elevation is not optional. Without it two things fail, and only one of them is visible:
      `schtasks /Create ... ERROR: Access is denied` scrolls past in the console, so the agent never
      registers its boot task and will NOT come back after a power cut — and a power cut and an
      outage are usually the same event, which is precisely when the hub is needed. Printing also
      does not work unelevated. Started by Windows at boot the task runs `/RL HIGHEST`, so the agent
      is elevated there; started by hand it is not, and it looks like a broken build rather than a
      missing right. This cost a rollback at a live shop on 2026-09-03.

- [ ] The agent logs to the console only — there is no log file. If anything looks wrong, run the EXE
      from an **administrator Command Prompt** rather than double-clicking it, or you get silence.
- [ ] **Immediately** place one real order and confirm the KOT and the bill both print.
- [ ] If anything does not print: reinstall the previous EXE straight away. Do not debug during
      service — the shop's printing matters more than today's rollout.

### Phase 3 — switch it on (safe during service)

The hub is inert while the internet is up, so enabling it mid-service changes nothing a customer sees.

- [ ] `node src/scripts/set-store-flag.js offlineHub on "<store>" --apply`
- [ ] Settings > Offline server > designate the counter PC.
- [ ] Wait, then re-open the panel and confirm it says it has copied the menu, with a timestamp.
      Until that line appears the hub holds no menu and no staff roster, and an outage would strand
      the shop. This takes a few minutes; do not skip the confirmation.

### Phase 4 — the validation, which service does not allow

Proving failover means taking the internet away, and that interrupts trading. There is no version of
this that is both honest and invisible.

- [ ] Do it **before opening or after close**: unplug the WAN, punch an order from a tablet, confirm
      the KOT prints and the kitchen screen shows it, restore the WAN, confirm the order reaches the
      cloud exactly once and the day's total is right.

If it genuinely must happen during service, a two-minute WAN unplug in a lull with staff briefed is
the only workable form, and someone must be watching the tills throughout.

**Do not treat an installed hub as a working hub until Phase 4 has passed.** An untested failover
reveals itself during a real outage, which is the exact moment nobody is free to debug it.
