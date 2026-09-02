import Restaurant from '../models/Restaurant.js';

const AGENT_STALE_MS = 90_000;

/** Private ranges first: a shop tablet can reach 192.168.x.x, not a VPN or carrier-NAT address. */
function preferPrivate(addresses) {
  const isPrivate = (a) => /^192\.168\./.test(a) || /^10\./.test(a)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(a);
  return addresses.find(isPrivate) || addresses[0] || null;
}

/**
 * The URL a tablet should navigate to, or null if there is nowhere to go.
 *
 * Returning null is a normal answer, not an error: no designated hub, a hub that has
 * never reported an address, and a designation pointing at an unpaired agent all mean
 * the same thing to a client — stay in Phase 1 device-only mode.
 */
export function pickHubUrl(agents, hub) {
  if (!hub?.agentId) return null;
  const agent = (agents || []).find((a) => a.agentId === hub.agentId);
  if (!agent) return null;
  const address = preferPrivate(agent.lanAddresses || []);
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
  }));
  return {
    enabled: !!r.flags?.offlineHub,
    agentId: r.hub?.agentId || null,
    port: r.hub?.port || 7180,
    agents,
    hubUrl: r.flags?.offlineHub ? pickHubUrl(agents, r.hub) : null,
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
    const agentId = req.body?.agentId ? String(req.body.agentId).slice(0, 200) : null;
    const port = Number(req.body?.port) || 7180;
    if (port < 1024 || port > 65535) return res.status(400).json({ error: 'port must be between 1024 and 65535' });

    const r = await Restaurant.findById(req.user.restaurantId).select('flags hub printAgents');
    if (!r) return res.status(404).json({ error: 'Restaurant not found' });
    if (agentId && !(r.printAgents || []).some((a) => a.agentId === agentId)) {
      return res.status(400).json({ error: 'That device is not paired with this restaurant' });
    }
    r.hub = { agentId, port, designatedAt: agentId ? new Date() : null };
    await r.save();
    res.json(shape(r.toObject()));
  } catch (err) { next(err); }
}
