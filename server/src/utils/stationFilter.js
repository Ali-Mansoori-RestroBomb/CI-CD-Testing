import { stationForItem } from './kotRouting.js';

/**
 * Should a station's kitchen screen show this order?
 *
 * Stations used to be a rail-mode concept. The filter read `order.waveProgress`,
 * which is only written under useRail/manualRail, so a cafe or QSR asking for one
 * station hit `if (!waveProgress?.length) return true` and got every order back
 * unfiltered. Those kitchens have stations too — a coffee counter, a food counter,
 * a dessert station — and had no way to split a board between them.
 *
 * Resolution goes through `stationForItem`, the same function that decides which
 * PRINTER a dish routes to, so one idea answers both "which screen shows this" and
 * "which printer prints it" instead of two that can disagree.
 *
 * @param {object} order      a kitchen order; may or may not carry waveProgress
 * @param {string} station    the selected station name, or 'All'/empty for no filter
 * @param {object[]} stations settings.kitchen.stations
 * @returns {boolean}
 */
export function orderMatchesStation(order, station, stations) {
  if (!station || station === 'All') return true;
  const list = Array.isArray(stations) ? stations : [];
  if (!list.length) return true;   // nothing defined to filter by

  // Rail orders are authoritative through their waves — a wave knows which station
  // is cooking it and whether that station is done, which the items cannot say.
  // Unchanged from the original filter so rail boards behave exactly as before.
  if (order?.waveProgress?.length) {
    return order.waveProgress.some((w) => w?.stationName === station && w?.status !== 'served');
  }

  const items = Array.isArray(order?.items) ? order.items : [];
  let placedAnywhere = false;
  for (const item of items) {
    const resolved = stationForItem(item, list);
    if (!resolved) continue;
    placedAnywhere = true;
    if (resolved.name === station) return true;
  }

  // Nothing on this order belongs to any station — an unmapped course, or no items
  // at all. Show it rather than hide it: the same call `splitKotByPrinter` makes
  // when a dish's station has no printer. If every screen is set to a station,
  // hiding it would make that food invisible on every board in the kitchen.
  return !placedAnywhere;
}
