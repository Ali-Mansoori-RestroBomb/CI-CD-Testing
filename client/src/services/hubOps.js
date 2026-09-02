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
export class HubRefused extends Error {
  constructor(status, body) {
    super(body?.error || `The hub refused this request (status ${status})`);
    this.name = 'HubRefused';
    this.isHubRefusal = true;
    this.response = { status, data: body };
  }
}

/**
 * Hand one op to the hub.
 *
 * Same envelope the cloud's replay consumes and the local outbox stores — only the
 * destination differs.
 *
 * Three outcomes:
 *   - success: the hub's `{ seq, ref, clientOpId }` (or whatever it answers) is
 *     returned.
 *   - refused (401/403): throws `HubRefused` — see that class for why this must
 *     never be treated the same as "failed to reach the hub".
 *   - anything else (unreachable, a non-401/403 non-2xx, a malformed response):
 *     returns `null`. The caller falls back to this device's own IndexedDB outbox,
 *     so a hub that dies mid-shift degrades to Phase 1 device-only mode rather than
 *     losing the punch.
 */
export async function postOpToHub(op) {
  let res;
  try {
    res = await fetch('/api/v1/hub/ops', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
  } catch {
    return null; // unreachable — a real transient failure, worth retrying
  }

  if (res.status === 401 || res.status === 403) {
    let body = null;
    try { body = await res.json(); } catch { /* refusal with no JSON body — still a refusal */ }
    throw new HubRefused(res.status, body);
  }

  if (!res.ok) return null;

  try {
    return await res.json();
  } catch {
    return null;
  }
}
