/**
 * Printing through the agent running on THIS machine, without the cloud.
 *
 * The normal agent path is a server-side queue: the browser POSTs to the API,
 * the API emits `print:job`, the agent prints. Every step needs the internet.
 * During an outage an agent-mode outlet therefore prints nothing at all — no
 * KOT to the kitchen, no bill to the customer — even though the agent is still
 * running beside the till and still talking to the same LAN printers.
 *
 * The agent already serves HTTP on 127.0.0.1:19100 for its setup UI, so the
 * browser can hand it the bytes directly. `127.0.0.1` specifically: a page
 * served over HTTPS is allowed to call localhost (it counts as a potentially
 * trustworthy origin) but is blocked from calling a LAN address such as
 * http://192.168.1.50 as mixed content. That is why this only rescues the
 * device the agent runs on, and why reaching an agent across the LAN needs a
 * hub that serves the page as well as the API.
 */

const LOCAL_AGENT_ORIGIN = 'http://127.0.0.1:19100';

/** Beyond this the till is better off falling through than waiting on a print. */
const TIMEOUT_MS = 3000;

/** Exported for printDispatcher.js's hub branch — same encoding, one implementation. */
export function toBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  // Chunked: String.fromCharCode(...arr) blows the argument limit on a long bill.
  let s = '';
  for (let i = 0; i < arr.length; i += 0x2000) {
    s += String.fromCharCode.apply(null, arr.subarray(i, i + 0x2000));
  }
  return btoa(s);
}

/**
 * @returns {Promise<boolean>} true only when the agent confirms it printed.
 * Never throws: every failure means "not available here", and the caller has
 * further fallbacks to try.
 */
export async function printViaLocalAgent({ printerKey, bytes, type }) {
  if (!bytes || typeof fetch !== 'function') return false;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${LOCAL_AGENT_ORIGIN}/api/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ printerKey, type, escposBase64: toBase64(bytes) }),
      signal: controller?.signal,
    });
    if (!res?.ok) return false;
    const body = await res.json().catch(() => null);
    return body?.ok !== false;
  } catch {
    // No agent on this machine, or it did not answer in time.
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
