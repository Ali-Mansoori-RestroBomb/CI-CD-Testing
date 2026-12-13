// print-agent-desktop/src/hub/lifecycle.js
import { startHubServer } from './server.js';
import { syncBundle } from '../bundleStore.js';
import { syncSnapshot, deleteSnapshot } from './snapshotStore.js';
import { drainOpLog } from './drain.js';

const REFRESH_MS = 60 * 60 * 1000;

let activeServer = null; // { port, close } from startHubServer, once bound
let activeTimer = null;  // setInterval id for the refresh cadence
let generation = 0;      // bumped by every stopHub(), so a startHubServer() call
                          // still in flight from a superseded startHub() can tell it
                          // lost the race and must close itself instead of taking
                          // over as the active hub.
// What the running hub would need to drain: captured by startHub so standDown() can
// deliver the shift's takings on a demotion that arrives from OUTSIDE this module
// (agent.js's `hub:role`), where the caller has no handle on the op-log or the token.
let activeContext = null;
let syncInFlight = false; // true while a refresh (bundle AND snapshot) from THIS
                           // module is running — see refresh() below. One flag for
                           // both: they run back-to-back inside the same cycle, so a
                           // stalled snapshot fetch must block a re-entrant bundle
                           // sync exactly as a stalled bundle fetch already does.

/**
 * Whether a hub is currently bound and serving. Exported so callers outside this
 * module (agent.js's applyHubRole) can decide whether re-asserting an unchanged
 * `hub:role` needs to do anything, without reaching into activeServer/activeTimer
 * directly.
 */
export function isHubRunning() {
  return activeServer != null;
}

/**
 * Tear down whatever hub state is currently running: clears the refresh interval (if
 * any) and closes the bound server (if any).
 *
 * Safe to call at any time, including when nothing is running — launchAgent() is
 * re-entrant (it runs again on every settings save, via setup-server.js's onComplete
 * callback), so this has to be idempotent the same way stopHeartbeat() in agent.js
 * is for reconnects.
 */
export function stopHub() {
  generation += 1;
  activeContext = null;
  // Release the refresh guard.
  //
  // `syncInFlight` is cleared in refresh()'s own `.finally`, which a HUNG fetch never
  // reaches — so before the timeouts in bundleStore/snapshotStore existed, one stalled
  // download left this true for the life of the process and every later refresh was
  // skipped with "sync already in flight". The hub then sat with whatever it had, or
  // with nothing at all if it had just stood down, and no amount of re-designating it
  // helped: stopHub() closed the server but left the flag set, so the restart's own
  // first refresh was skipped too. Recovering needed someone physically at the counter
  // PC to restart the agent — which is exactly what happened at Jalaram on 2026-09-04.
  //
  // The timeouts make the hang self-limiting; this makes a stand-down a real reset, so
  // the role can be toggled remotely to recover a hub instead of sending someone.
  // Safe because the generation counter above already tells any in-flight refresh that
  // its results are stale: a late arrival cannot resurrect a superseded hub.
  syncInFlight = false;
  if (activeTimer) {
    clearInterval(activeTimer);
    activeTimer = null;
  }
  if (activeServer) {
    const server = activeServer;
    activeServer = null;
    server.close().catch(() => {});
  }
}

/**
 * One last attempt to deliver the shift's takings, then say what is left.
 *
 * Shared by both stand-down paths: the `not-hub` 403 inside the refresh cycle, and
 * `standDown()` below (agent.js's `hub:role` demotion, which is the one that actually
 * fires in practice). Never rejects — a failed drain must not stop a machine standing
 * down, and must never take the printing process with it.
 *
 * @returns {Promise<number>} how many ops are still undrained afterwards
 */
async function drainOnStandDown(server, ctx, reason) {
  try {
    const opLog = server?.opLog;
    if (!opLog) return 0;
    const pending = opLog.pendingDrain().length;
    if (pending === 0) return 0;
    if (!ctx?.agentToken) {
      console.log(`[hub] ${reason}: holding ${pending} undrained ops and no token to deliver them with — they stay in oplog.jsonl`);
      return pending;
    }
    await ctx.drainOpLogImpl({
      opLog, serverUrl: ctx.serverUrl, agentToken: ctx.agentToken,
      fetchImpl: ctx.fetchImpl, emit: server.emitSynced,
    }).catch((e) => console.log(`[hub] ${reason} drain failed: ${e.message}`));
    const left = opLog.pendingDrain().length;
    if (left > 0) {
      console.log(`[hub] ${reason}: holding ${left} undrained ops — they stay in oplog.jsonl and can be uploaded from Settings`);
    }
    return left;
  } catch (e) {
    console.log(`[hub] ${reason} drain failed: ${e.message}`);
    return 0;
  }
}

/**
 * Deliver whatever this hub is still holding, then stop.
 *
 * The stand-down path for a role the owner MOVED — agent.js's `hub:role` with
 * `enabled: false`, which fires within one heartbeat of the change. Before this it
 * was a bare `stopHub()`: the refresh interval (and with it the only thing that ever
 * drained) was cancelled while undrained ops sat in `oplog.jsonl`, and nothing
 * counted or reported them. A shift's takings on a machine nobody was looking at,
 * with `HubRecovery` the only way back and nothing pointing an owner at it.
 *
 * The drain is attempted, not assumed: the cloud's hub-replay endpoint checks
 * `isDesignatedHub`, so if the re-designation has already landed there this will 403
 * and deliver nothing. That is why it is one cheap attempt and then an honest report,
 * rather than a retry loop. Whatever is left stays in `oplog.jsonl` — never deleted —
 * and is counted on every subsequent `agent:hello`, which is how the owner is told
 * that the old counter PC is still holding N orders.
 *
 * Never rejects: this runs from a socket handler in a process that does every store's
 * printing and has no `uncaughtException` handler above it.
 */
export async function standDown() {
  await drainOnStandDown(activeServer, activeContext, 'standing down');
  stopHub();
}

/**
 * Start (or restart) the hub role: bind the LAN server and, ONLY once the bind
 * actually succeeds, begin refreshing the bundle from the cloud — once immediately,
 * then every `intervalMs`.
 *
 * Idempotent like startHeartbeat(): calls stopHub() first, so a re-entrant
 * launchAgent() (settings save) tears down the previous server + interval before
 * starting a new pair, instead of stacking another interval on top of a live one on
 * every save forever.
 *
 * Gating the refresh cadence on bind success matters on its own, independent of the
 * idempotency above: from the SECOND launchAgent() call onward — before this
 * function existed — binding the same port was guaranteed to fail EADDRINUSE against
 * the still-running previous server, yet a whole new sync cadence was scheduled
 * anyway. A printer-troubleshooting loop of a few dozen settings saves in a minute
 * would trip the dashboard-bundle manifest rate limit, and in steady state the leak
 * had no cap short of restarting the process. If the bind fails, some other instance
 * already holds the port and is presumably already refreshing, so scheduling nothing
 * here is correct, not merely convenient.
 *
 * Failing to bind, or failing to sync, must never stop the agent printing — both
 * paths are caught and only logged, never thrown.
 *
 * @param {{ port: number, bundleDir: string, agentToken?: string, serverUrl: string,
 *   fetchImpl?: function, intervalMs?: number, syncBundleImpl?: function,
 *   syncSnapshotImpl?: function, deleteSnapshotImpl?: function, onRoleLost?: function,
 *   drainOpLogImpl?: function }} opts
 *   — `fetchImpl` and `intervalMs` are injectable for tests; production callers omit
 *   them. `syncBundleImpl`/`syncSnapshotImpl` default to the real `syncBundle`/
 *   `syncSnapshot` and exist so tests can drive the refresh cycle (both-succeed,
 *   snapshot-fails, role-lost) without a network. `deleteSnapshotImpl` defaults to
 *   the real `deleteSnapshot` and exists so a test can prove the file was deleted
 *   without needing a real one on disk. `onRoleLost` defaults to `stopHub`
 *   itself — production's actual "stand down" — and is injectable so a test can
 *   observe that it fired without tearing down a real server. `drainOpLogImpl`
 *   defaults to the real `drainOpLog` (Task 7) and runs in the SAME guarded cycle,
 *   after the snapshot sync, delivering whatever this hub has collected to the
 *   cloud — skipped when the role was just lost (see the refresh cycle below).
 * @returns {Promise<{ started: boolean, port?: number, error?: string }>} resolves
 *   once the bind attempt (and, on success, the first refresh) has settled. Callers
 *   that don't care (main.js) let it run fire-and-forget; tests can await it.
 */
export function startHub({
  port, bundleDir, agentToken, serverUrl, fetchImpl, intervalMs = REFRESH_MS,
  syncBundleImpl = syncBundle, syncSnapshotImpl = syncSnapshot,
  deleteSnapshotImpl = deleteSnapshot, onRoleLost = stopHub, drainOpLogImpl = drainOpLog,
}) {
  stopHub();
  const myGeneration = generation;

  const info = () => ({ hubId: agentToken ? 'agent' : null, cloudReachable: null });

  return startHubServer({ port, bundleDir, info })
    .then((server) => {
      if (myGeneration !== generation) {
        // A later startHub()/stopHub() ran while this bind was still in flight —
        // don't take over as the active hub, just close what we opened.
        server.close().catch(() => {});
        return { started: false, error: 'superseded' };
      }
      activeServer = server;
      // Everything standDown() needs to deliver the log on a demotion that arrives
      // from outside this module. Recorded here, cleared by stopHub().
      activeContext = { serverUrl, agentToken, fetchImpl, drainOpLogImpl };
      console.log(`[main] Hub serving on 0.0.0.0:${server.port}`);

      // Non-reentrant: syncBundle()'s start-of-sync sweep deletes staging/ out from
      // under any run still writing into it, so two overlapping calls (a slow
      // first-time sync outliving one intervalMs tick, or a stale timer from a
      // superseded generation firing after this one's own first sync has already
      // started) would corrupt the bundle exactly the way bundleStore.js's own
      // header warns about — see hubLifecycle.test.js's re-entrancy test. Fixing #2
      // above (no restart on an unchanged role) removes the main trigger; this flag
      // is the belt-and-braces guard at the actual call site.
      //
      // The snapshot sync runs INSIDE the same guarded cycle, after the bundle sync,
      // rather than under a second flag of its own: a hub with a current dashboard
      // and a stale snapshot is worse than one that is obviously broken (it serves
      // last week's prices), so the two must refresh together, on the same cadence,
      // and a stalled fetch on either side must block a re-entrant run of both — not
      // just the half that stalled.
      const refresh = () => {
        if (myGeneration !== generation) {
          return Promise.resolve();
        }
        if (syncInFlight) {
          console.log('[main] Hub sync already in flight — skipping this refresh');
          return Promise.resolve();
        }
        syncInFlight = true;
        let roleLost = false;
        return syncBundleImpl({ serverUrl, dir: bundleDir, fetchImpl })
          .then((r) => {
            if (r.error) console.log(`[main] Bundle not refreshed: ${r.error}${r.at ? ` on ${r.at}` : ''} (holding ${r.version || 'nothing'})`);
            else if (r.skipped) console.log(`[main] Bundle up to date at ${r.version}`);
            else console.log(`[main] Bundle updated to ${r.version} (${r.downloaded} files)`);
          })
          .catch((e) => console.log(`[main] Bundle refresh failed: ${e.message}`))
          .then(() => syncSnapshotImpl({ serverUrl, agentToken, dir: bundleDir })
            .then((snap) => {
              if (snap?.error === 'not-hub') {
                // The owner moved the role to another machine, `flags.offlineHub`
                // went off, or the plan lapsed — `syncSnapshot` collapses all three
                // 403 reasons into this one code (see hubSnapshot.controller.js).
                // Stop rather than retry: two hubs answering on one LAN is the
                // failure this design exists to prevent.
                console.log('[hub] no longer the designated hub — standing down');
                roleLost = true;
                // Important #6: DRAIN FIRST, while this machine is still up and
                // still holds the log. Before this the drain was skipped outright
                // on the grounds that the cloud would 403 it anyway — true when
                // the re-designation has already landed there, but it costs one
                // request to find out, and the alternative was a shift's takings
                // sitting on a machine nobody was looking at with nothing counting
                // or reporting them. Whatever does not go stays in `oplog.jsonl`
                // (never deleted) and is reported on every subsequent
                // `agent:hello` — see agent.js's `undrainedOps`.
                return drainOnStandDown(server, { serverUrl, agentToken, fetchImpl, drainOpLogImpl }, 'demotion')
                  .then(() => {
                    // High #5: delete the roster on EVERY one of those reasons, not
                    // just an explicit re-designation. All three mean this machine's
                    // entitlement to hold the staff roster is gone, and a credential
                    // (bcrypt hashes for the whole shop) outliving its entitlement is a
                    // worse failure than a hub having to re-sync before the next
                    // outage. Without this, agent.js keeps reading the stale file every
                    // 30s and reporting it as if this were still the current hub, and
                    // — worse — if the role ever moves back before a fresh sync
                    // completes, the hub would serve logins out of that stale roster,
                    // including anyone deactivated since it was taken. AFTER the drain:
                    // deleting it first would leave the drain running against a hub
                    // that can no longer authorise anything.
                    deleteSnapshotImpl(bundleDir);
                    onRoleLost?.();
                  });
              }
              if (snap?.error) console.log(`[main] Snapshot not refreshed: ${snap.error} (holding ${snap.version || 'nothing'})`);
              else if (snap?.skipped) console.log(`[main] Snapshot up to date at ${snap.version}`);
              else console.log(`[main] Snapshot updated to ${snap?.version}`);
            })
            .catch((e) => console.log(`[main] Snapshot refresh failed: ${e.message}`)))
          .then(() => {
            // The drain (Task 7) runs in the SAME guarded cycle, after the
            // snapshot sync — not under a flag of its own, for the same reason
            // the snapshot sync itself isn't: a stalled drain must block a
            // re-entrant run of the whole cycle, not just the half that stalled.
            //
            // Skipped when the role was just lost — not because a drain would be
            // refused (the cloud now honours a 24-hour grace for the agent that
            // just lost the role: HUB_DEMOTION_GRACE_MS, hubReplay.controller.js),
            // but because `drainOnStandDown` above has ALREADY delivered on this
            // pass, and onRoleLost() may be tearing this hub down underneath us.
            // Also skipped with no agentToken at all (nothing to authenticate a
            // drain with).
            if (roleLost || !agentToken) return undefined;
            return drainOpLogImpl({
              opLog: server.opLog, serverUrl, agentToken, fetchImpl, emit: server.emitSynced,
            })
              .then((out) => {
                if (out.drained || out.failed) {
                  const refused = out.deadLettered
                    ? `, ${out.deadLettered} refused outright (parked in oplog.deadletter.jsonl)`
                    : '';
                  console.log(`[hub] drain: ${out.drained} delivered, ${out.failed} not applied${refused}${out.skipped ? ' (cloud unreachable)' : ''}`);
                }
              })
              .catch((e) => console.log(`[hub] drain failed: ${e.message}`));
          })
          .finally(() => { syncInFlight = false; });
      };

      const first = refresh();
      // Start the cadence only after the immediate refresh settles. Starting it
      // before that creates overlapping ticks for slow downloads and makes a
      // re-entrant start easy to observe through stale timers.
      return first.then(() => {
        if (myGeneration !== generation || activeServer !== server) {
          return { started: false, error: 'superseded' };
        }
        activeTimer = setInterval(refresh, intervalMs);
        activeTimer.unref?.();
        return { started: true, port: server.port };
      });
    })
    .catch((e) => {
      if (myGeneration === generation) {
        console.log(`[main] Hub failed to start: ${e.message}`);
      }
      return { started: false, error: e.message };
    });
}
