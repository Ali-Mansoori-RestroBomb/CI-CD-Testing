/**
 * Printer keys a paired device can be given (#30).
 *
 * Keys used to be typed by hand as a comma-separated string. A typo there fails
 * silently — the device simply never receives that job, with nothing to indicate
 * why — so the roles are now offered as a fixed list derived from what the
 * restaurant actually has.
 *
 * A station's key is DERIVED from its name rather than entered separately, so the
 * device screen and the KOT routing screen cannot drift out of sync.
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
 * Every role a device can be assigned, in display order.
 *
 * Bill and the main kitchen ticket always exist; station roles appear only for
 * stations the owner has defined. The counter/bill printer is included because a
 * device is often both — the counter prints receipts AND the main KOT.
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
