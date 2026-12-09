import Restaurant from '../models/Restaurant.js';
import { printerRoles } from '../utils/printerRoles.js';

/**
 * What a print agent needs to build its "assign printers" screen.
 *
 * The agent maps each printer KEY to a physical printer (a LAN IP, a Windows queue,
 * a Bluetooth device). It cannot see the dashboard and has no owner session, so
 * until this existed its wizard could only offer the two keys hardcoded into its
 * HTML — 'bill' and 'kot'. A kitchen with seven stations was impossible to set up
 * through the UI at all.
 *
 * Authenticated by the agentToken the device already holds. That token is the same
 * credential the socket handshake accepts, so this grants nothing new; the response
 * is deliberately just names and keys — no tokens, no orders, no customer data.
 *
 * Returns EVERY role the restaurant has, not only the ones this device is assigned.
 * The owner is expected to configure the machine BEFORE ticking roles in the
 * dashboard (a dashboard edit latches printerKeysManual, after which the agent can
 * no longer self-report), so restricting the list to current assignments would
 * recreate the deadlock this endpoint exists to break. `assigned` flags the ones
 * already pointed at this device.
 */
export async function getAgentAssignments(req, res, next) {
  try {
    const header = req.headers?.authorization || '';
    const agentToken = header.startsWith('Bearer ')
      ? header.slice(7).trim()
      : (req.headers?.['x-agent-token'] || '').trim();
    if (!agentToken) return res.status(401).json({ error: 'agent token required' });

    const restaurant = await Restaurant.findOne(
      { $or: [{ 'printAgents.token': agentToken }, { printAgentToken: agentToken }] },
      'name settings.kitchen.stations settings.serviceAreas printAgents'
    ).lean();
    if (!restaurant) return res.status(401).json({ error: 'unknown agent token' });

    // A legacy single-token pairing has no printAgents entry — it simply has no
    // assignment of its own, which is not an error.
    const mine = (restaurant.printAgents || []).find((a) => a.token === agentToken);
    const assigned = new Set((mine?.printerKeys || []).map(String));

    res.json({
      restaurantName: restaurant.name,
      deviceLabel: mine?.deviceLabel || null,
      // Service areas are handed over too: a hall or counter has a printer of its
      // own, and the agent is the only place a physical printer gets bound to a key.
      // Omit them and an owner can route a bill to `area-ac-hall-1` that no device
      // will ever claim — it would reroute to the main kitchen, silently.
      printers: printerRoles(
        restaurant.settings?.kitchen?.stations,
        restaurant.settings?.serviceAreas,
      ).map((r) => ({
        key: r.key,
        label: r.label,
        hint: r.hint,
        assigned: assigned.has(r.key),
      })),
    });
  } catch (err) {
    next(err);
  }
}
