/**
 * Thrown by `postOpToHub` when the hub answered but REFUSED the op — a 401 (this
 * device's hub session is no longer valid) or a 403 (this staff member's role, e.g.
 * `custom`, may not write on the hub — see `requireWriteRole`,
 * print-agent-desktop/src/hub/api.js).
 *
 * A refusal is a permanent, correct answer from the ONE server that gets to decide it
 * — it must never be confused with "unreachable". Confusing the two used to send the
 * op to IndexedDB, which `syncNow()` later replays against the CLOUD's replay route —
 * a different server from the one that refused it, retried up to the attempt cap
 * before dead-lettering, with the staff member never told why. Shaped like an axios
 * error (`.response.status`/`.response.data`) so it survives the trip back through
 * axiosInstance's own response interceptor unmolested and reaches whichever screen
 * called the write exactly as any other rejected request would — the existing
 * `err.response?.data?.error || 'fallback'` convention used across the dashboard's
 * `.catch` handlers renders the hub's own message ("role 'custom' cannot punch or
 * print orders on the hub") without any of those call sites needing to change. A 401
 * additionally re-enters axiosInstance's existing "real 401 → log out" branch, which
 * is the right outcome for a hub session that has gone stale.
 */
/**
 * How long a punch waits on the hub before falling back to this device's outbox.
 *
 * The counter PC has one event loop and does every store's printing on it: a long
 * Bluetooth print, a large `readFileSync` of a bundle file or thermal throttling can
 * all stop it answering without ever refusing the connection. A bare `fetch` waits
 * out the whole stall, so the punch never resolves, the POS spins, and the fallback
 * never runs. Spec §2b: anything tempted to "just try the hub and see" carries its
 * own AbortController, or it wedges the caller.
 *
 * 5s, where `localAgent.js`'s print uses 3s — a punch is worth waiting longer for
 * than a print. Giving up is only safe because the outbox now drains back to the hub
 * (`syncNow`, Critical #1); without that, an early give-up would strand the op
 * instead of merely delaying it.
 */
const HUB_OP_TIMEOUT_MS = 5000;

export class HubRefused extends Error {
  constructor(status, body) {
    super(body?.error || `The hub refused this request (status ${status})`);
    this.name = 'HubRefused';
    this.isHubRefusal = true;
    this.response = { status, data: body };
  }
}

/**
 * Hand one op to the hub, reporting WHY it did not land.
 *
 * Same envelope the cloud's replay consumes and the local outbox stores — only the
 * destination differs.
 *
 * Outcomes:
 *   - `{ ok: true, body }` — the hub's `{ seq, ref, clientOpId }` (or whatever it
 *     answers).
 *   - throws `HubRefused` (401/403) — see that class for why this must never be
 *     treated the same as "failed to reach the hub".
 *   - `{ ok: false, reachable: false }` — nothing answered (network error, or the
 *     request timed out; see `postOpToHub` below).
 *   - `{ ok: false, reachable: true, status }` — the hub answered and did not take
 *     it: a 400 from `validateOp`, a 500 from a failed `opLog.append` (a full disk),
 *     a 503 when the hub has no op-log, a body that is not JSON.
 *
 * The reachable/unreachable split is the whole reason this function exists next to
 * `postOpToHub`. The outbox drain (offlineSync.js) counts an attempt against an op
 * only when the HUB ITSELF answered and declined it — an op that keeps being
 * declined must eventually dead-letter, or it blocks every op queued behind it for
 * ever. A hub that merely blinked must cost the op nothing, or a few Wi-Fi drops
 * across a shift would dead-letter a punch that was always perfectly good.
 */
export async function sendOpToHub(op) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), HUB_OP_TIMEOUT_MS) : null;
  try {
    let res;
    try {
      res = await fetch('/api/v1/hub/ops', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(op),
        signal: controller?.signal,
      });
    } catch {
      // Unreachable, or it never answered in time. Either way the hub decided
      // nothing, so this is transient and the op is worth keeping.
      return { ok: false, reachable: false };
    }

    if (res.status === 401 || res.status === 403) {
      let body = null;
      try { body = await res.json(); } catch { /* refusal with no JSON body — still a refusal */ }
      throw new HubRefused(res.status, body);
    }

    if (!res.ok) return { ok: false, reachable: true, status: res.status };

    try {
      return { ok: true, body: await res.json() };
    } catch {
      return { ok: false, reachable: true, status: res.status };
    }
  } finally {
    // Cleared only once the BODY has been read too, not just the headers: a hub that
    // sends a status line and then stalls mid-body would otherwise hang here exactly
    // as it did before the timeout existed.
    if (timer) clearTimeout(timer);
  }
}

/**
 * `sendOpToHub` for the punch path, which only ever needs "did it land".
 *
 * Returns the hub's answer, or `null` for every non-refusal failure. The caller falls
 * back to this device's own IndexedDB outbox, so a hub that dies mid-shift degrades
 * to Phase 1 device-only mode rather than losing the punch — and `syncNow()` then
 * drains that outbox back to the hub (Critical #1), so the fallback is a delay, not a
 * dead end.
 */
export async function postOpToHub(op) {
  const result = await sendOpToHub(op);
  return result.ok ? result.body : null;
}
