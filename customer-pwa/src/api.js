import axios from 'axios';
// CI-CD Trigger for CMS

const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

export const api = axios.create({
  baseURL,
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
});

export function resolveSlug(slug) {
  return api.get(`/public/resolve-slug/${encodeURIComponent(slug)}`).then((r) => r.data);
}

/** Public business page data for <slug>.restrobomb.com (contact, menu + prices, policies). */
export function getBusinessPage(slug) {
  return api.get(`/public/business/${encodeURIComponent(slug)}`).then((r) => r.data);
}

export function resolveTable(token) {
  return api.get('/public/tables/resolve', { params: { token } }).then((r) => r.data);
}

export function startTableSession(token, ownerToken = null, sessionId = null) {
  const body = { token };
  if (ownerToken) body.ownerToken = ownerToken;
  // Only one phone in a party holds the ownerToken; the rest identify the session by id.
  if (sessionId) body.sessionId = sessionId;
  return api.post('/public/tables/start-session', body).then((r) => r.data);
}

/** Keep dine-in session alive while customer browses (no order yet). */
export function pingTableSession(token) {
  return api.post('/public/tables/session-ping', { token }).then((r) => r.data);
}

export function recoverSession(restaurantId, { phone, tableToken }) {
  return api
    .post(`/public/restaurants/${restaurantId}/session-recover`, { phone: phone?.trim(), tableToken: tableToken?.trim() })
    .then((r) => r.data);
}

export function getPublicMenu(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/menu`).then((r) => r.data);
}

export function checkDelivery(restaurantId, { pinCode, lat, lng }) {
  return api
    .post(`/public/restaurants/${restaurantId}/check-delivery`, {
      pinCode: pinCode?.trim() || undefined,
      lat: lat != null ? Number(lat) : undefined,
      lng: lng != null ? Number(lng) : undefined,
    })
    .then((r) => r.data);
}

export function getBestsellers(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/bestsellers`).then((r) => r.data);
}

export function getWaitlistView(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/waitlist-view`).then((r) => r.data);
}

export function joinWaitlist(restaurantId, { guestName, partySize, phone } = {}) {
  return api
    .post(`/public/restaurants/${restaurantId}/waitlist/join`, {
      guestName: guestName?.trim(),
      partySize,
      phone: phone?.trim() || undefined,
    })
    .then((r) => r.data);
}

export function getMyWaitlistEntry(restaurantId, entryId, viewToken) {
  return api
    .get(`/public/restaurants/${restaurantId}/waitlist/entry/${entryId}`, {
      params: { viewToken: viewToken || '' },
    })
    .then((r) => r.data);
}

export function cancelWaitlistEntry(restaurantId, entryId, viewToken) {
  return api.delete(`/public/restaurants/${restaurantId}/waitlist/entry/${entryId}`, {
    params: { viewToken: viewToken || '' },
  });
}

export function getDishSummary(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/reviews/dish-summary`).then((r) => r.data);
}

/** Notify floor staff (waiter) or manager (assistance) from dine-in session. */
export function callStaffFromTable(tableSessionId, type) {
  return api.post('/public/call-staff', { tableSessionId, type }).then((r) => r.data);
}

export function identifyCustomer(restaurantId, { phone, name }) {
  return api
    .post(`/public/restaurants/${restaurantId}/customers/identify`, { phone: phone?.trim(), name: name?.trim() })
    .then((r) => r.data);
}

export function getCustomerSuggestions(restaurantId, phone) {
  return api
    .get(`/public/restaurants/${restaurantId}/customers/suggestions`, { params: { phone: phone?.trim() } })
    .then((r) => r.data);
}

export function getMoodSuggestions(restaurantId, { mood, customMood } = {}) {
  const body = customMood ? { customMood: String(customMood).trim().slice(0, 150) } : { mood };
  return api.post(`/public/restaurants/${restaurantId}/mood-suggestions`, body).then((r) => r.data);
}

export function menuChat(restaurantId, message, { cartItemNames = [], cartCategories = [], moodContext = '', dietaryPreference = '' } = {}) {
  const body = {
    message: message?.trim() || '',
    cartItemNames: Array.isArray(cartItemNames) ? cartItemNames : [],
  };
  if (Array.isArray(cartCategories) && cartCategories.length > 0) {
    body.cartCategories = cartCategories.map((c) => String(c).trim()).filter(Boolean);
  }
  if (moodContext && String(moodContext).trim()) {
    body.moodContext = String(moodContext).trim().slice(0, 200);
  }
  const diet = String(dietaryPreference || '').trim().toLowerCase();
  if (['veg', 'non_veg', 'jain', 'vegan'].includes(diet)) {
    body.dietaryPreference = diet;
  }
  return api.post(`/public/restaurants/${restaurantId}/menu-chat`, body).then((r) => r.data);
}

export function smartMenuSearch(restaurantId, { q, cart, veg }) {
  return api
    .get(`/public/restaurants/${restaurantId}/menu-search`, {
      params: {
        q: q != null ? String(q).trim() : '',
        cart: Array.isArray(cart) ? cart.join(',') : cart,
        veg: veg || undefined,
      },
    })
    .then((r) => r.data);
}

export function requestBill(restaurantId, tableToken) {
  return api
    .post(`/public/restaurants/${restaurantId}/bill-request`, { tableToken })
    .then((r) => r.data);
}

export function getSessionStatus(restaurantId, tableToken, { includeCustomerBill = false } = {}) {
  return api
    .get(`/public/restaurants/${restaurantId}/session-status`, {
      params: {
        tableToken: tableToken || '',
        ...(includeCustomerBill ? { includeCustomerBill: '1' } : {}),
      },
    })
    .then((r) => r.data);
}

export function startGroup(restaurantId, { tableId, tableToken }) {
  return api
    .post(`/public/restaurants/${restaurantId}/group/start`, { tableId, tableToken })
    .then((r) => r.data);
}

export function getGroupCart(restaurantId, groupId) {
  return api
    .get(`/public/restaurants/${restaurantId}/group/${groupId}/cart`)
    .then((r) => r.data);
}

export function joinGroup(restaurantId, groupId) {
  return api
    .post(`/public/restaurants/${restaurantId}/group/${groupId}/join`)
    .then((r) => r.data);
}

export function leaveGroup(restaurantId, groupId) {
  return api
    .post(`/public/restaurants/${restaurantId}/group/${groupId}/leave`)
    .then((r) => r.data);
}

export function updateGroupCart(restaurantId, groupId, items) {
  return api
    .post(`/public/restaurants/${restaurantId}/group/${groupId}/cart`, { items })
    .then((r) => r.data);
}

export function placeOrder(payload) {
  return fetch(`${baseURL}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).then((r) => r.json());
}

export function getOrderStatus(orderNumber, restaurantId) {
  return api
    .get('/public/orders/status', { params: { orderNumber, restaurantId } })
    .then((r) => r.data);
}

// Confirm a redirect/QR-flow payment (PhonePe v2) by asking the server to poll the
// gateway status API. Returns { status: 'paid' | 'pending' | 'failed' }.
export function confirmPaymentStatus(restaurantId, orderId) {
  return api
    .post(`/public/restaurants/${restaurantId}/payments/status`, { orderId })
    .then((r) => r.data);
}

/**
 * Record a Marketing-Kit scan + (optionally) a WhatsApp offers opt-in. Used by the
 * kiosk "Join WhatsApp for offers" button — the opted-in phone joins win-back/offer broadcasts.
 */
export function recordMarketingScan(restaurantId, { phone, name, whatsappOptIn, surface } = {}) {
  return api
    .post(`/public/restaurants/${restaurantId}/marketing/scan`, {
      phone: phone?.trim ? phone.trim() : phone,
      name: name?.trim ? name.trim() || undefined : name || undefined,
      whatsappOptIn: !!whatsappOptIn,
      surface: surface || 'kiosk',
    })
    .then((r) => r.data);
}

/** Attach a phone (+ name) to an already-placed order so loyalty points can bank on settle. */
export function attachOrderContact(restaurantId, orderId, { phone, name } = {}) {
  return api
    .post(`/public/restaurants/${restaurantId}/orders/${orderId}/contact`, {
      phone: phone?.trim ? phone.trim() : phone,
      name: name?.trim ? name.trim() || undefined : name || undefined,
    })
    .then((r) => r.data);
}

export function submitReview(payload) {
  return api.post('/public/reviews', payload).then((r) => r.data);
}

export function submitComplaint(payload) {
  return api.post('/public/complaints', payload).then((r) => r.data);
}

export function uploadPhoto(dataUrl) {
  return api.post('/public/upload-photo', { image: dataUrl }).then((r) => r.data);
}

export function registerPushSubscription(orderId, subscription) {
  return api.post(`/public/orders/${orderId}/push-subscription`, subscription).then((r) => r.data);
}

export function registerMarketingPushSubscription(restaurantId, subscription, metadata = {}) {
  const body = { ...subscription, ...metadata };
  return api.post(`/public/restaurants/${restaurantId}/marketing-push-subscription`, body).then((r) => r.data);
}

// --- Payment ---
export function getPaymentConfig(restaurantId) {
  return api.get(`/public/restaurants/${restaurantId}/payment-config`).then((r) => r.data);
}

export function createPaymentOrder(restaurantId, { orderId, sessionId, amount }) {
  return api
    .post(`/public/restaurants/${restaurantId}/payments/create-order`, { orderId, sessionId, amount })
    .then((r) => r.data);
}

/**
 * Kiosk / counter-QR customer gave up paying: the server switches the order to
 * pay-at-counter ('counter') or cancels it ('cancel') — or answers 'paid' when the
 * payment landed after all. `clientToken` (create-order's one-time token) proves the caller
 * is the device that started the payment.
 */
export function abandonSelfPay(restaurantId, orderId, action, clientToken) {
  return api
    .post(`/public/restaurants/${restaurantId}/payments/abandon`, { orderId, action, clientToken })
    .then((r) => r.data);
}

export function verifyPayment(restaurantId, payload) {
  return api
    .post(`/public/restaurants/${restaurantId}/payments/verify`, payload)
    .then((r) => r.data);
}

export function getCustomerHistory(restaurantId, phone) {
  return api
    .get(`/public/restaurants/${restaurantId}/customer-history`, { params: { phone: phone?.trim() } })
    .then((r) => r.data);
}

/** `surface` = which Settings → Upsell switch applies ('pwa' or 'kiosk'); the server answers [] when it is off. */
export function getUpsellPairings(restaurantId, itemId, surface = 'pwa') {
  return api
    .get(`/public/restaurants/${restaurantId}/upsell/pairings`, { params: { itemId, surface } })
    .then((r) => r.data);
}

/** Fire-and-forget upsell tracking for analytics. */
// Returns the (never-rejecting) promise: callers chain .catch() on it, and the
// item sheet's size nudge crashed on `undefined.catch` when this returned nothing.
export function trackUpsell(restaurantId, { type, triggerItemId, suggestedItemId, source = 'pairing' }) {
  return api
    .post(`/public/restaurants/${restaurantId}/upsell/track`, {
      type,
      triggerItemId: triggerItemId || undefined,
      suggestedItemId: suggestedItemId || undefined,
      source: ['pairing', 'checkout_upsell', 'size_nudge', 'waiter'].includes(source) ? source : 'pairing',
    })
    .then(() => undefined)
    .catch(() => {});
}

export function getUpsellCheckoutSuggestions(restaurantId, cartItemIds, surface = 'pwa') {
  const ids = Array.isArray(cartItemIds) ? cartItemIds : [];
  const cartItemIdsParam = ids.map((id) => (id?.toString?.() ?? id)).filter(Boolean).join(',');
  if (!cartItemIdsParam) return Promise.resolve([]);
  return api
    .get(`/public/restaurants/${restaurantId}/upsell/checkout`, { params: { cartItemIds: cartItemIdsParam, surface } })
    .then((r) => r.data);
}

/**
 * Validate a promo code pre-submit so the customer sees the discount before placing the order.
 * Server re-validates on place-order — never trust the client discount number.
 *
 * @param {string} restaurantId
 * @param {{ code: string, items: {menuItemId: string, quantity: number, price: number}[], subtotal: number }} body
 * @returns {Promise<{ ok: true, label: string, discountAmount: number }>}
 * @throws axios error with response.data.error on 400
 */
export function validateOffer(restaurantId, { code, items, subtotal }) {
  return api
    .post(`/public/restaurants/${restaurantId}/offers/validate`, {
      code: String(code || '').trim(),
      items: Array.isArray(items) ? items : [],
      subtotal: Number(subtotal) || 0,
    })
    .then((r) => r.data);
}

export function getComboProgress(restaurantId, cartItemIds) {
  const ids = Array.isArray(cartItemIds) ? cartItemIds : [];
  const cartItemIdsParam = ids.map((id) => (id?.toString?.() ?? id)).filter(Boolean).join(',');
  if (!cartItemIdsParam) return Promise.resolve({ combos: [] });
  return api
    .get(`/public/restaurants/${restaurantId}/combo-progress`, { params: { cartItemIds: cartItemIdsParam } })
    .then((r) => r.data);
}
