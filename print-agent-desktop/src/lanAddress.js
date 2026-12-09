import os from 'node:os';

/**
 * This machine's IPv4 addresses that another device on the LAN could actually reach.
 *
 * The client caches these WHILE ONLINE, because discovery at the moment the network
 * dies is impossible: an HTTPS page cannot probe a LAN address (mixed content), and a
 * blocked fetch hangs rather than failing, so it cannot even be attempted cheaply.
 *
 * 169.254.x.x is excluded deliberately. A link-local address means DHCP failed, so the
 * machine is not on the shop's network and advertising it would send tablets nowhere.
 *
 * @param {{ interfaces?: () => object }} [deps] injectable for tests
 * @returns {string[]}
 */
export function getLanAddresses(deps = {}) {
  const interfaces = deps.interfaces || (() => os.networkInterfaces());
  try {
    const out = [];
    const ifaces = interfaces() || {};
    for (const name of Object.keys(ifaces)) {
      for (const iface of ifaces[name] || []) {
        if (!iface || iface.family !== 'IPv4' || iface.internal) continue;
        if (iface.address.startsWith('169.254.')) continue;
        out.push(iface.address);
      }
    }
    return out;
  } catch {
    // An agent that cannot enumerate its interfaces must still print. Report nothing.
    return [];
  }
}
