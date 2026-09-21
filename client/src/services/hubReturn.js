/**
 * Walking a device back from the shop's hub to the cloud once the cloud is back.
 *
 * `switchToHub` (hubSwitch.js) is one-way: nothing ever moved a device off the hub,
 * so after any cloud blip a tablet stayed on the hub's reduced dashboard for good —
 * no today's report, no paired-devices badge, and a separate hub login (its own
 * roster and sessions) on top of the cloud one. This is the return leg.
 *
 * It runs ONLY on a hub origin, and mirrors the jump's own rules:
 *   - it is a NAVIGATION (an http hub page cannot use the cloud's API as its own);
 *   - the in-flight cart rides the URL fragment, exactly like the outbound jump;
 *   - it is hysteretic: several consecutive good answers, not one, because the whole
 *     reason a device is here is that the cloud was flaky a minute ago;
 *   - it waits for the hub to finish uploading what was punched on it. Going back
 *     with orders still parked in the hub's op-log would show the captain a floor
 *     with those orders missing.
 */
import { buildHandoffUrl } from './hubSwitch.js';

export const RETURN_POLL_MS = 15 * 1000;
/** Consecutive good cloud answers required — ~45s of stable connectivity at the poll rate. */
export const RETURN_OK_STREAK = 3;
const PROBE_TIMEOUT_MS = 6000;

const PRIVATE_OR_LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/**
 * Where "the cloud" is, from the build-time API base — the same value axios was built
 * with. In production the dashboard and its API share a host, so the API origin IS the
 * dashboard origin. A dev build (http, localhost, LAN) yields null: there is no cloud
 * to walk back to and a developer's tab must never be redirected.
 */
export function cloudReturnTarget(builtInApiBase) {
  try {
    const u = new URL(builtInApiBase);
    if (u.protocol !== 'https:') return null;
    if (PRIVATE_OR_LOCAL.test(u.hostname)) return null;
    return { origin: u.origin, healthUrl: `${u.origin}${u.pathname.replace(/\/+$/, '')}/health` };
  } catch {
    return null;
  }
}

/**
 * Does the cloud answer at all?
 *
 * `no-cors`: the hub page is a different origin and the cloud does not list a LAN
 * address as a CORS origin, so a normal fetch would be refused even when the cloud is
 * perfectly healthy. A no-cors fetch resolves (opaque) when a response arrives and
 * rejects on a network failure — which is exactly the one bit of information needed.
 * An http page may fetch an https URL; only the reverse is mixed content.
 */
export async function checkCloud(healthUrl, { fetchImpl = fetch, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  const ctl = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
  try {
    await fetchImpl(healthUrl, { mode: 'no-cors', cache: 'no-store', signal: ctl?.signal });
    return true;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * How many ops this hub still holds that have not reached the cloud. `null` means
 * "could not tell" — an older hub build that predates the field, or a hub that did not
 * answer — and is treated as "go", so an old agent can never strand a device here.
 */
export async function readHubUndrained({ fetchImpl = fetch, origin }) {
  try {
    const res = await fetchImpl(`${origin}/api/v1/health`, { cache: 'no-store' });
    if (!res.ok) return null;
    const n = Number((await res.json())?.undrained);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** The decision loop, separated from timers and the DOM so it can be tested. */
export function createReturnLoop({ target, nav, pathname, getCart, checkCloud: check, readUndrained }) {
  let streak = 0;
  let inFlight = false;
  let navigated = false;
  return {
    async tick() {
      if (!target || inFlight || navigated) return;
      inFlight = true;
      try {
        const up = await check(target.healthUrl);
        streak = up ? streak + 1 : 0;
        if (streak < RETURN_OK_STREAK) return;
        const undrained = await readUndrained();
        if (undrained !== null && undrained > 0) return; // still uploading — stay put, try again
        try {
          nav.assign(buildHandoffUrl(target.origin, pathname(), getCart()));
          navigated = true; // the page is leaving; do not queue a second navigation behind it
        } catch {
          // A blocked navigation must never break the page it ran on; try again next tick.
        }
      } finally {
        inFlight = false;
      }
    },
  };
}

/** Start polling. Returns a stop function. Call ONLY when `isHubOrigin()` is true. */
export function startReturnToCloud({ builtInApiBase, getCart = () => null } = {}) {
  const target = cloudReturnTarget(builtInApiBase);
  if (!target || typeof window === 'undefined') return () => {};
  const loop = createReturnLoop({
    target,
    nav: window.location,
    pathname: () => window.location.pathname,
    getCart,
    checkCloud: (url) => checkCloud(url),
    readUndrained: () => readHubUndrained({ origin: window.location.origin }),
  });
  const id = setInterval(() => { loop.tick(); }, RETURN_POLL_MS);
  return () => clearInterval(id);
}
