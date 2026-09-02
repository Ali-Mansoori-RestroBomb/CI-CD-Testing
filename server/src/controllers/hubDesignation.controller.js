import Restaurant from '../models/Restaurant.js';
import { isStrictIpv4 } from '../utils/ipv4.js';

const AGENT_STALE_MS = 90_000;

/**
 * Private ranges only: a shop tablet can reach 192.168.x.x, not a VPN or carrier-NAT
 * address. Only ever called on addresses already filtered through `isStrictIpv4` —
 * these regexes are unanchored on the right on purpose (they only need to classify a
 * known-good dotted quad), never used to validate raw input.
 *
 * No fallback to `addresses[0]`: the client's `isSafeHubUrl` (client/src/services/
 * hubSwitch.js) accepts ONLY private ranges, so handing back a non-private address
 * (e.g. a CGNAT 100.64.x.x) here would produce a hubUrl the client silently refuses
 * to navigate to — the worst failure mode, since the owner sees a hub configured and
 * nothing happens during an outage. A shop whose counter PC has only a non-private
 * address genuinely has no reachable hub, so null is the honest answer.
 *
 * Deliberately NOT treating 127.0.0.1 as private, unlike the client's `isSafeHubUrl`:
 * that asymmetry is intentional, not a gap to close. `isSafeHubUrl` accepts loopback
 * because it is the till's own address for itself; this function must never
 * *advertise* loopback to OTHER devices, for whom it would resolve to themselves, not
 * the hub. The agent already filters internal addresses at source (lanAddress.js), so
 * this path can never actually receive 127.0.0.1 anyway — do not add it here to
 * "match" the client.
 */
function preferPrivate(addresses) {
  const isPrivate = (a) => /^192\.168\./.test(a) || /^10\./.test(a)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(a);
  return addresses.find(isPrivate) || null;
}

/**
 * The URL a tablet should navigate to, or null if there is nowhere to go.
 *
 * Returning null is a normal answer, not an error: no designated hub, a hub that has
 * never reported an address, and a designation pointing at an unpaired agent all mean
 * the same thing to a client — stay in Phase 1 device-only mode.
 *
 * `hubUrl` ends up handed to `location.assign` in a browser, so every candidate address
 * is validated as a strict dotted-quad IPv4 BEFORE anything is preferred or interpolated.
 * A string that merely starts with a private prefix (e.g. "192.168.1.1@evil.com", parsed
 * by a browser as host "evil.com") must never survive to become part of the URL — hence
 * filter-then-prefer, and no fallback to an address that failed validation.
 */
export function pickHubUrl(agents, hub) {
  if (!hub?.agentId) return null;
  const agent = (agents || []).find((a) => a.agentId === hub.agentId);
  if (!agent) return null;
  const validAddresses = (agent.lanAddresses || []).filter(isStrictIpv4);
  const address = preferPrivate(validAddresses);
  if (!address) return null;
  return `http://${address}:${hub.port || 7180}`;
}

function shape(r) {
  const now = Date.now();
  const agents = (r.printAgents || []).map((a) => ({
    agentId: a.agentId || null,
    deviceLabel: a.deviceLabel || null,
    lanAddresses: a.lanAddresses || [],
    connected: !!(a.lastSeenAt && now - new Date(a.lastSeenAt).getTime() < AGENT_STALE_MS),
    // What this machine last said it was still holding in its own op-log
    // (Important #6). Read for EVERY agent, not just the designated hub — the case
    // this exists for is the machine that USED to be the hub, still sitting on a
    // shift of undrained orders after the owner moved the role. Scoping this to
    // `hub.agentId`, the way snapshotVersion below is scoped, would hide precisely
    // the device an owner has to be told about.
    undrainedOps: Number(a.undrainedOps) || 0,
    deadLetteredOps: Number(a.deadLetteredOps) || 0,
  }));
  // The designated hub's own report of what it is holding, as of its last
  // agent:hello (order.socket.js). This is the ONLY channel by which an owner
  // reading Settings WHILE ONLINE — served by the cloud, not the hub — can learn
  // whether the hub is actually ready: the hub's own /__hub marker is same-origin
  // only when the SPA is being served BY the hub, which a cloud-served HTTPS
  // session never is (mixed content blocks a direct http://192.168.x.x fetch).
  const hubAgent = r.flags?.offlineHub && r.hub?.agentId
    ? (r.printAgents || []).find((a) => a.agentId === r.hub.agentId)
    : null;
  return {
    enabled: !!r.flags?.offlineHub,
    agentId: r.hub?.agentId || null,
    port: r.hub?.port || 7180,
    agents,
    hubUrl: r.flags?.offlineHub ? pickHubUrl(agents, r.hub) : null,
    snapshotVersion: hubAgent?.snapshotVersion || null,
    snapshotAt: hubAgent?.snapshotAt ? new Date(hubAgent.snapshotAt).toISOString() : null,
  };
}

export async function getHub(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('flags hub printAgents').lean();
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    res.json(shape(r));
  } catch (err) { next(err); }
}

export async function setHub(req, res, next) {
  try {
    const r = await Restaurant.findById(req.user.restaurantId).select('flags hub printAgents');
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    // The real gate: the offline hub is off everywhere until enabled per outlet
    // (flags.offlineHub). getHub is harmless to read while off — it always answers
    // enabled: false / hubUrl: null — but setHub is a write, and a restaurant without
    // the flag must not be able to persist Restaurant.hub at all, regardless of what
    // any client happens to render.
    if (!r.flags?.offlineHub) {
      return res.status(403).json({ error: 'Offline hub is not enabled for this restaurant' });
    }

    const agentId = req.body?.agentId ? String(req.body.agentId).slice(0, 200) : null;
    // Only an ABSENT port falls back to the default — a malformed one ("abc", "")
    // must 400 rather than silently becoming 7180, same as an out-of-range one does.
    let port = 7180;
    if (req.body?.port !== undefined && req.body?.port !== null && req.body?.port !== '') {
      const parsed = Number(req.body.port);
      if (!Number.isInteger(parsed)) {
        return res.status(400).json({ error: 'port must be a whole number between 1024 and 65535' });
      }
      port = parsed;
    }
    if (port < 1024 || port > 65535) return res.status(400).json({ error: 'port must be between 1024 and 65535' });

    if (agentId && !(r.printAgents || []).some((a) => a.agentId === agentId)) {
      return res.status(400).json({ error: 'That device is not paired with this restaurant' });
    }
    /**
     * Record who just lost the role, and when.
     *
     * The machine being displaced is usually still holding an undrained shift, and
     * its op-log is the only copy of it. `hubReplay.controller.js` keeps accepting
     * its drain for 24 hours off these two fields — without them the takings are
     * stranded the instant this call returns.
     *
     * Only an actual displacement overwrites them. Re-saving the same agent (a port
     * change, say) must not restamp `demotedAt`, and designating a hub when there
     * was none must not wipe the record of a machine demoted moments earlier — that
     * two-step (clear, then designate elsewhere) is exactly how an owner moves the
     * role from the Settings screen.
     */
    const priorAgentId = r.hub?.agentId || null;
    const displaced = priorAgentId && priorAgentId !== agentId;
    r.hub = {
      agentId,
      port,
      designatedAt: agentId ? new Date() : null,
      previousAgentId: displaced ? priorAgentId : (r.hub?.previousAgentId || null),
      demotedAt: displaced ? new Date() : (r.hub?.demotedAt || null),
    };
    await r.save();
    res.json(shape(r.toObject()));
  } catch (err) { next(err); }
}
