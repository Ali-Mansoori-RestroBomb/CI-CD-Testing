/**
 * The printer-key vocabulary, server side.
 *
 * This is a deliberate mirror of `client/src/utils/printerKeys.js`. The dashboard
 * derives a station's key from its NAME so the routing screen and the device screen
 * cannot drift; the print agent has to configure those same keys against physical
 * printers, and it has no way to see the dashboard. Something has to be able to tell
 * it "these are the seven printers this restaurant has" — that is this module, via
 * `GET /print-agent/assignments`.
 *
 * The two derivations MUST stay identical. A drift here does not throw: the agent
 * quietly configures a key nothing ever routes to, and that station's food stops
 * printing. `printerRoles.test.js` pins the slug rules character for character.
 */

export const BILL_KEY = 'bill';
export const MAIN_KOT_KEY = 'kot';

/** Stable key for a kitchen station: "Main Course" -> "kot-main-course". */
export function stationPrinterKey(name) {
  const slug = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
  return slug ? `kot-${slug}` : '';
}

/**
 * Every printer role this restaurant has, in display order.
 *
 * Bill and the main kitchen ticket always exist — the main ticket is where anything
 * unrouted lands, so a setup without it has nowhere to fall back to. Station roles
 * follow, one per defined station.
 *
 * @param {object[]} stations settings.kitchen.stations
 * @returns {{ key: string, label: string, hint: string }[]}
 */
export function printerRoles(stations) {
  const roles = [
    { key: BILL_KEY, label: 'Counter / bill', hint: 'Customer receipts and invoices' },
    { key: MAIN_KOT_KEY, label: 'Main kitchen KOT', hint: 'Anything not routed to a station' },
  ];
  for (const s of Array.isArray(stations) ? stations : []) {
    const key = stationPrinterKey(s?.name);
    if (key && !roles.some((r) => r.key === key)) {
      roles.push({ key, label: s.name, hint: 'Kitchen station' });
    }
  }
  return roles;
}
