/**
 * The half-typed cart that travels with a switch to the offline hub.
 *
 * Spec §3 allows the switch to be automatic, with no countdown, on one condition:
 * "Safe only because the in-flight cart travels with the navigation (§5)." This
 * module is the producer and consumer of that cart — `hubSwitch.js` owns the
 * carrying (a URL fragment, never a query string, so it is never sent to a server
 * and never lands in an access log).
 *
 * It has to be the fragment and not storage: every browser store — localStorage,
 * IndexedDB, cookies — is scoped to the origin, and the hub is a DIFFERENT origin
 * (http://192.168.x.x:7180). Whatever the cloud origin saved, the hub origin sees
 * an empty set of.
 */
import { useConnectionStore } from '../store/connectionStore.js';
import { readHandoff, clearHandoff } from './hubSwitch.js';

/**
 * Which punch screen a handed-over cart belongs to.
 *
 * `switchToHub` reuses the current pathname, so the same surface almost always
 * mounts on the other side — but "almost" is not a guarantee (a route can move, a
 * fragment can be pasted), and dropping one screen's cart into another's state
 * shape would restore nonsense. The tag makes the match explicit and lets a
 * mismatch be ignored rather than mis-restored.
 */
export const CART_SURFACES = {
  qsrPos: 'qsr-pos',
  /** The spot-map's counter/takeaway grid — `ItemGridCart`, mounted by `CounterMode`. */
  spotMapCart: 'spotmap-cart',
  /**
   * The dine-in punch screen — `OrderScreen`, mounted by `SpotMapPage` when a
   * captain taps a spot. Its own entry rather than sharing `spotMapCart`: the two
   * screens hold different state (this one also carries the customer row and the
   * dine-in/takeaway channel), so a cart handed from one must not be poured into
   * the other.
   */
  spotMapOrder: 'spotmap-order',
  /**
   * `TakeOrderPage`, routed at /take-order. Easy to miss and the most costly to
   * miss: it is the PINNED LANDING for cashier and supervisor on every non-cafe
   * segment (see OwnerLayout's PINNED_LANDING), so at a dine-in restaurant it is
   * the first screen those roles see and the one they punch from all shift.
   */
  takeOrder: 'take-order',
  /**
   * Super Flash POS's punch screen — `SuperFlashScreen`, mounted by `SpotMapPage`
   * instead of `OrderScreen` when `settings.fastPos.punchScreen === 'super'`. Its
   * own entry because its payload shape differs from `spotMapOrder`: no
   * `isTakeaway` toggle (this screen is always counter/takeaway) — but it DOES
   * carry `charges` (SuperFlashScreen grew its own charges panel in a later fix
   * round; see superFlashScreenCartHandoff.test.jsx) — a cart handed from one
   * must not be poured into the other.
   */
  superFlashOrder: 'super-flash-order',
};

/**
 * Hand the live cart to the connection store, where `setOnline` reads it at the
 * moment it decides to jump.
 *
 * An empty cart publishes NOTHING (null): `buildHandoffUrl` drops a falsy cart and
 * leaves the URL clean, which is what should happen — there is nothing to save.
 */
export function publishPendingCart(surface, payload) {
  const items = payload?.items;
  const hasItems = Array.isArray(items) && items.length > 0;
  useConnectionStore.getState().setPendingCart(hasItems ? { surface, ...payload } : null);
}

/** Leaving the punch screen: there is no longer an in-flight cart to carry. */
export function clearPendingCart() {
  useConnectionStore.getState().setPendingCart(null);
}

/**
 * The cart the previous origin handed over, if it was addressed to this surface.
 *
 * TAKE, not read: the fragment is cleared as soon as it is claimed. Left in place
 * it would survive in history, and a reload — the first thing anyone does when a
 * screen looks wrong — would resurrect a cart that was punched twenty minutes ago.
 * A mismatched surface is left alone rather than cleared: it is not ours to spend.
 */
export function takeHandoff(surface) {
  const handed = readHandoff();
  if (!handed || handed.surface !== surface) return null;
  clearHandoff();
  if (!Array.isArray(handed.items) || handed.items.length === 0) return null;
  return handed;
}
