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

/** Shared slug rules. A key is `<prefix>-<slug>`; drift here routes food nowhere. */
function slugify(name) {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
}

/** Stable key for a kitchen station: "Main Course" -> "kot-main-course". */
export function stationPrinterKey(name) {
  const slug = slugify(name);
  return slug ? `kot-${slug}` : '';
}

/**
 * Stable key for a service area: "AC Hall 1" -> "area-ac-hall-1".
 *
 * A hall or counter needs a printer key of its own. It cannot borrow a station's,
 * because it cooks nothing — and without a key there is nothing for an owner to
 * point an area at, nor anything for the print agent to bind a hall printer to.
 * Same slug rules as a station; only the prefix differs, which is what keeps an
 * area called "Tandoor" from colliding with a station of the same name.
 */
export function areaPrinterKey(name) {
  const slug = slugify(name);
  return slug ? `area-${slug}` : '';
}

/**
 * Every printer role this restaurant has, in display order.
 *
 * Bill and the main kitchen ticket always exist — the main ticket is where anything
 * unrouted lands, so a setup without it has nowhere to fall back to. Station roles
 * follow, then service-area roles.
 *
 * @param {object[]} stations settings.kitchen.stations
 * @param {object[]} [serviceAreas] settings.serviceAreas — omitted leaves the list
 *   exactly as it was for every existing caller.
 * @returns {{ key: string, label: string, hint: string }[]}
 */
export function printerRoles(stations, serviceAreas) {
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
  for (const a of Array.isArray(serviceAreas) ? serviceAreas : []) {
    const key = areaPrinterKey(a?.name);
    if (key && !roles.some((r) => r.key === key)) {
      roles.push({ key, label: a.name, hint: 'Service area' });
    }
  }
  return roles;
}
