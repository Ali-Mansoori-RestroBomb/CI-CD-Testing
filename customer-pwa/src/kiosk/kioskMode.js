/**
 * Pure decisions for how the kiosk UI behaves per surface.
 *   'tablet' — a locked, owner-launched kiosk device (default; today's behavior).
 *   'phone'  — the same branded UI opened by a customer scanning the self-order QR;
 *              no attract loop, no idle-reset wipe, no exit-PIN (a personal phone
 *              owns its own session).
 */

/** Which experience the scanned counter QR should open, from the public config. */
export function resolveCounterExperience(config) {
  return config?.selfOrderExperience === 'kiosk' ? 'kiosk' : 'standard';
}

/** Stage the KioskApp state machine starts on. Phone skips the attract screen. */
export function initialKioskStage(mode) {
  return mode === 'phone' ? 'orderType' : 'attract';
}

/** Whether the idle-reset watchdog runs — tablet only, and never on attract. */
export function idleEnabled(mode, stage) {
  return mode === 'tablet' && stage !== 'attract';
}

/** Whether the hidden exit-PIN long-press hotspot is present — tablet only. */
export function showExitHotspot(mode) {
  return mode === 'tablet';
}

/**
 * Whether the app holds the screen — only an owner-launched kiosk machine on a store
 * that has it on. Never a customer's own phone, whatever the store's setting.
 */
export function holdsScreen(mode, config) {
  return mode === 'tablet' && config?.screenLock === true;
}

/**
 * Auto-reset countdown for the token screen. Only the wall tablet resets itself
 * for the next customer; a personal phone (counter-QR kiosk) must NOT auto-reset
 * back to the attract screen. Returns null on phone so TokenScreen skips it.
 */
export function autoResetSecondsFor(mode, configSeconds) {
  return mode === 'tablet' ? configSeconds : null;
}

/**
 * Phone-kiosk self-pay should REDIRECT to the gateway's hosted checkout (the
 * customer's own UPI app) rather than show an on-screen QR — that QR pattern is
 * for the shared wall tablet, scanned by a separate phone. Tablet never redirects.
 */
export function shouldRedirectSelfPay(mode, redirectUrl) {
  return mode === 'phone' && Boolean(redirectUrl);
}

/**
 * Extract the returning customer's last-order items from an identifyCustomer
 * result. Returns the array when non-empty, else null (nothing to reorder).
 */
export function resolveUsual(identifyResult) {
  const items = identifyResult?.brain?.last_order_items;
  return Array.isArray(items) && items.length > 0 ? items : null;
}

/** Distinct menu-item ids in the kiosk cart — the input to the checkout-upsell fetch. */
export function cartItemIds(items) {
  return [...new Set((items || []).map((i) => i.itemId).filter(Boolean))];
}

/** Loyalty points a customer will earn on an order (credited on settle). Mirrors loyalty.service. */
export function loyaltyPreview(total, per100) {
  return Math.floor((Number(total) || 0) / 100 * (Number(per100) || 0));
}

/**
 * Preview a loyalty redemption on the cart, mirroring the server's previewRedeem:
 * clamp the redeemable points to what the bill can absorb (floor(subtotal/perPoint))
 * and require the effective points to meet the minimum. Returns { points, amount }
 * where `points` is what to send as `loyaltyRedeemPoints` and `amount` is the ₹ off.
 * The server re-validates and is the source of truth; this only drives the UI.
 */
export function redeemPreview(points, subtotal, perPoint, min) {
  const per = Number(perPoint) || 0;
  if (per <= 0) return { points: 0, amount: 0 };
  const maxByBill = Math.floor((Number(subtotal) || 0) / per);
  const p = Math.min(Number(points) || 0, maxByBill);
  if (p <= 0 || p < (Number(min) || 0)) return { points: 0, amount: 0 };
  return { points: p, amount: Math.round(p * per) };
}

/**
 * Resolve a "curated for you" list (bestsellers use `menuItemId`, customer
 * suggestions use `_id`) to full menu items, in order, de-duped, available only.
 */
export function resolveCurated(list, itemsById) {
  if (!Array.isArray(list) || !itemsById) return [];
  const out = [];
  const seen = new Set();
  for (const raw of list) {
    const rawId = raw?.menuItemId ?? raw?._id;
    const id = rawId?.toString ? rawId.toString() : rawId;
    if (!id || seen.has(id)) continue;
    const item = itemsById[id];
    if (item && item.isAvailable !== false) { out.push(item); seen.add(id); }
  }
  return out;
}

/**
 * The payment mode ('counter' | 'self' | 'both') this kiosk surface follows. The
 * wall tablet uses the kiosk setting; a phone (counter QR, kiosk experience) uses
 * the self-order QR setting — kept separate on purpose (Restaurant.settings
 * .selfOrderQr), whose 'online' is the kiosk's 'self'.
 */
export function effectivePaymentMode(mode, config) {
  if (mode === 'phone') {
    const so = config?.selfOrderPaymentMode;
    if (so === 'online') return 'self';
    if (so === 'both') return 'both';
    return 'counter';
  }
  const pm = config?.paymentMode;
  return pm === 'self' || pm === 'both' ? pm : 'counter';
}

/**
 * What giving up on paying does to the order. "Pay now" only means pay first, so the
 * order is cancelled; with a counter option on offer it becomes pay-at-counter.
 */
export function giveUpAction(paymentMode) {
  return paymentMode === 'both' ? 'counter' : 'cancel';
}

/**
 * Razorpay checkout layout for the wall tablet: "scan with any UPI app" first. A
 * tablet has no UPI apps of its own, so the customer's phone does the paying; card
 * and the other methods stay below. A phone gets Razorpay's default layout (its own
 * UPI apps).
 */
export function kioskCheckoutConfig(mode) {
  if (mode !== 'tablet') return undefined;
  return {
    display: {
      blocks: {
        upiqr: {
          name: 'Scan and pay with any UPI app',
          instruments: [{ method: 'upi', flows: ['qr'] }],
        },
      },
      sequence: ['block.upiqr'],
      preferences: { show_default_blocks: true },
    },
  };
}
