/**
 * Hand one op to the hub.
 *
 * Same envelope the cloud's replay consumes and the local outbox stores — only the
 * destination differs. Returning null on any failure is deliberate: the caller falls
 * back to this device's own IndexedDB outbox, so a hub that dies mid-shift degrades to
 * Phase 1 device-only mode rather than losing the punch.
 */
export async function postOpToHub(op) {
  try {
    const res = await fetch('/api/v1/hub/ops', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(op),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
