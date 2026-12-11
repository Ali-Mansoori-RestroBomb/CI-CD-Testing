const KEY_PREFIX = 'tableos_order_';
const SESSION_PREFIX = 'tableos_session_';
const TABLE_SESSION_ID_PREFIX = 'tableos_table_session_id_';
const OWNER_TOKEN_PREFIX = 'tableos_owner_token_';
const WHO_DINING_DONE_PREFIX = 'tableos_who_dining_done_';
const CUSTOMER_PREFIX = 'tableos_customer_';
const ADDRESSES_PREFIX = 'tableos_addresses_';
const DELIVERY_DRAFT_PREFIX = 'tableos_delivery_draft_';
const LAST_SESSION_KEY = 'tableos_last_session';
const MAX_SAVED_ADDRESSES = 3;

function whoDiningDoneKey(restaurantId, tableToken) {
  const r = restaurantId != null ? String(restaurantId) : '';
  const t = tableToken != null ? String(tableToken) : '';
  return `${WHO_DINING_DONE_PREFIX}${r}_${t}`;
}

/** Mark that who's-dining flow was completed for this table/session (so we go straight to menu on return). */
export function saveWhoDiningDone(restaurantId, tableToken) {
  try {
    if (!restaurantId || !tableToken) return;
    localStorage.setItem(whoDiningDoneKey(restaurantId, tableToken), '1');
  } catch (e) {
    console.warn('saveWhoDiningDone failed', e);
  }
}

/** Whether who's-dining was already completed for this table/session. */
export function loadWhoDiningDone(restaurantId, tableToken) {
  try {
    if (!restaurantId || !tableToken) return false;
    return localStorage.getItem(whoDiningDoneKey(restaurantId, tableToken)) === '1';
  } catch (e) {
    return false;
  }
}

/**
 * Save the last active session so PWA Home can offer "Continue at [Restaurant]".
 * Call when table is resolved and session is started (or recovered).
 */
export function saveLastSession(restaurantId, tableToken, restaurantName, slug) {
  try {
    if (!restaurantId || !tableToken) return;
    const payload = {
      restaurantId: String(restaurantId),
      tableToken: String(tableToken),
      restaurantName: restaurantName != null ? String(restaurantName) : '',
      slug: slug != null ? String(slug) : undefined,
      updatedAt: Date.now(),
    };
    localStorage.setItem(LAST_SESSION_KEY, JSON.stringify(payload));
  } catch (e) {
    console.warn('saveLastSession failed', e);
  }
}

/**
 * Load last session for PWA Home "Continue" CTA.
 * Returns null if none stored or (for dine-in) if that session was closed (no table session id).
 * Delivery sessions are returned without requiring a table session id.
 */
export function loadLastSession() {
  try {
    const raw = localStorage.getItem(LAST_SESSION_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const { restaurantId, tableToken } = data;
    if (!restaurantId || !tableToken) return null;
    const isDelivery = tableToken === 'delivery';
    if (!isDelivery) {
      const sessionId = loadTableSessionId(restaurantId, tableToken);
      if (!sessionId) return null;
    }
    return {
      restaurantId: data.restaurantId,
      tableToken: data.tableToken,
      restaurantName: data.restaurantName || '',
      slug: data.slug,
      updatedAt: data.updatedAt,
    };
  } catch (e) {
    return null;
  }
}

/** Treat as fresh entry (e.g. QR scan or new tab) so we show who-dining again. */
export function isFreshSessionEntry() {
  try {
    const ref = typeof document !== 'undefined' ? document.referrer : '';
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    if (!ref) return true;
    return !ref.startsWith(origin);
  } catch (e) {
    return true;
  }
}

function clearWhoDiningDone(restaurantId, tableToken) {
  try {
    if (restaurantId && tableToken) {
      localStorage.removeItem(whoDiningDoneKey(restaurantId, tableToken));
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(WHO_DINING_DONE_PREFIX)) localStorage.removeItem(k);
      }
    }
  } catch (e) {
    console.warn('clearWhoDiningDone failed', e);
  }
}

export function orderStorageKey(restaurantId, tableToken) {
  return `${KEY_PREFIX}${restaurantId}_${tableToken}`;
}

export function sessionStorageKey(restaurantId, tableToken) {
  return `${SESSION_PREFIX}${restaurantId}_${tableToken}`;
}

function tableSessionIdKey(restaurantId, tableToken) {
  return `${TABLE_SESSION_ID_PREFIX}${restaurantId}_${tableToken}`;
}

/** Store the table session id when this device started the session (so refresh can resume). */
export function saveTableSessionId(restaurantId, tableToken, sessionId) {
  try {
    if (!restaurantId || !tableToken || !sessionId) return;
    const id = typeof sessionId === 'string' ? sessionId : sessionId?.toString?.();
    if (!id) return;
    localStorage.setItem(tableSessionIdKey(restaurantId, tableToken), id);
  } catch (e) {
    console.warn('saveTableSessionId failed', e);
  }
}

/** Get stored table session id for this table (if we started it). */
export function loadTableSessionId(restaurantId, tableToken) {
  try {
    if (!restaurantId || !tableToken) return null;
    return localStorage.getItem(tableSessionIdKey(restaurantId, tableToken)) || null;
  } catch (e) {
    return null;
  }
}

/** Clear stored table session id (e.g. when session is ended by staff). */
export function clearTableSessionId(restaurantId, tableToken) {
  try {
    if (restaurantId && tableToken) {
      localStorage.removeItem(tableSessionIdKey(restaurantId, tableToken));
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(TABLE_SESSION_ID_PREFIX)) localStorage.removeItem(k);
      }
    }
  } catch (e) {
    console.warn('clearTableSessionId failed', e);
  }
}

function ownerTokenKey(restaurantId, tableToken) {
  return `${OWNER_TOKEN_PREFIX}${restaurantId}_${tableToken}`;
}

/** Store owner token returned when this device started the session (proves ownership on resume). */
export function saveOwnerToken(restaurantId, tableToken, token) {
  try {
    if (!restaurantId || !tableToken || !token) return;
    localStorage.setItem(ownerTokenKey(restaurantId, tableToken), String(token));
  } catch (e) {
    console.warn('saveOwnerToken failed', e);
  }
}

export function getOwnerToken(restaurantId, tableToken) {
  try {
    if (!restaurantId || !tableToken) return null;
    return localStorage.getItem(ownerTokenKey(restaurantId, tableToken)) || null;
  } catch (e) {
    return null;
  }
}

export function clearOwnerToken(restaurantId, tableToken) {
  try {
    if (restaurantId && tableToken) {
      localStorage.removeItem(ownerTokenKey(restaurantId, tableToken));
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(OWNER_TOKEN_PREFIX)) localStorage.removeItem(k);
      }
    }
  } catch (e) {
    console.warn('clearOwnerToken failed', e);
  }
}

export function saveCurrentOrder(restaurantId, tableToken, order, tableInfo) {
  try {
    const payload = {
      _id: order._id,
      orderNumber: order.orderNumber,
      restaurantId: order.restaurantId,
      tableToken,
      restaurantName: tableInfo?.restaurantName ?? order.restaurantName,
      tableNumber: tableInfo?.tableNumber ?? order.tableNumber,
      orderType: order.orderType,
      isCounter: order.isCounter,
      items: order.items ?? [],
      estimatedTime: order.estimatedTime,
      createdAt: order.createdAt ?? new Date().toISOString(),
      status: order.status,
      captainNote: order.captainNote,
      tokenNumber: order.tokenNumber,
      isTakeaway: order.isTakeaway,
    };
    localStorage.setItem(orderStorageKey(restaurantId, tableToken), JSON.stringify(payload));
  } catch (e) {
    console.warn('orderStorage save failed', e);
  }
}

export function loadCurrentOrder(restaurantId, tableToken) {
  try {
    const raw = localStorage.getItem(orderStorageKey(restaurantId, tableToken));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (data.restaurantId !== restaurantId || data.tableToken !== tableToken) return null;
    return data;
  } catch (e) {
    return null;
  }
}

export function clearCurrentOrder(restaurantId, tableToken) {
  try {
    if (restaurantId && tableToken) {
      localStorage.removeItem(orderStorageKey(restaurantId, tableToken));
    } else {
      const keys = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(KEY_PREFIX)) keys.push(k);
      }
      keys.forEach((k) => localStorage.removeItem(k));
    }
  } catch (e) {
    console.warn('orderStorage clear failed', e);
  }
}

const COUNTER_SESSION_TTL_MS = 15 * 60 * 1000;

/**
 * Stored counter order still active: under 15 min and not served/delivered.
 * Matches orderType 'counter' or isCounter from API.
 */
export function loadActiveCounterOrder(restaurantId, tableToken) {
  try {
    const stored = loadCurrentOrder(restaurantId, tableToken);
    if (!stored) return null;
    if (stored.orderType !== 'counter' && !stored.isCounter) return null;
    const age = Date.now() - new Date(stored.createdAt).getTime();
    if (age > COUNTER_SESSION_TTL_MS) return null;
    if (stored.status === 'served' || stored.status === 'delivered') return null;
    return stored;
  } catch {
    return null;
  }
}

// --- Session (multiple orders per dine-in) for bill ---

function orderToSessionEntry(order, tableInfo) {
  return {
    _id: order._id,
    orderNumber: order.orderNumber,
    items: (order.items || []).map((i) => ({
      name: i.name,
      price: i.price,
      quantity: i.quantity,
      instructions: i.instructions,
    })),
    subtotal: order.subtotal,
    total: order.total,
    createdAt: order.createdAt ?? new Date().toISOString(),
  };
}

export function loadSession(restaurantId, tableToken) {
  try {
    const raw = localStorage.getItem(sessionStorageKey(restaurantId, tableToken));
    if (!raw) return { restaurantId, tableToken, restaurantName: '', tableNumber: null, orders: [] };
    const data = JSON.parse(raw);
    if (data.restaurantId !== restaurantId || data.tableToken !== tableToken) {
      return { restaurantId, tableToken, restaurantName: '', tableNumber: null, orders: [] };
    }
    return { ...data, orders: data.orders || [] };
  } catch (e) {
    return { restaurantId, tableToken, restaurantName: '', tableNumber: null, orders: [] };
  }
}

export function addOrderToSession(restaurantId, tableToken, order, tableInfo) {
  try {
    const session = loadSession(restaurantId, tableToken);
    const entry = orderToSessionEntry(order, tableInfo);
    const exists = session.orders.some((o) => o._id === entry._id || o.orderNumber === entry.orderNumber);
    if (exists) return session;
    session.orders.push(entry);
    if (tableInfo?.restaurantName) session.restaurantName = tableInfo.restaurantName;
    if (tableInfo?.tableNumber != null) session.tableNumber = tableInfo.tableNumber;
    localStorage.setItem(sessionStorageKey(restaurantId, tableToken), JSON.stringify(session));
    return session;
  } catch (e) {
    console.warn('session add failed', e);
    return loadSession(restaurantId, tableToken);
  }
}

export function clearSession(restaurantId, tableToken) {
  try {
    if (restaurantId && tableToken) {
      localStorage.removeItem(sessionStorageKey(restaurantId, tableToken));
      clearTableSessionId(restaurantId, tableToken);
      clearOwnerToken(restaurantId, tableToken);
      clearWhoDiningDone(restaurantId, tableToken);
    } else {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(SESSION_PREFIX)) localStorage.removeItem(k);
        if (k && k.startsWith(TABLE_SESSION_ID_PREFIX)) localStorage.removeItem(k);
        if (k && k.startsWith(OWNER_TOKEN_PREFIX)) localStorage.removeItem(k);
        if (k && k.startsWith(WHO_DINING_DONE_PREFIX)) localStorage.removeItem(k);
      }
    }
  } catch (e) {
    console.warn('session clear failed', e);
  }
}

// --- Customer (per restaurant) for recognition ---

export function customerStorageKey(restaurantId) {
  return `${CUSTOMER_PREFIX}${restaurantId}`;
}

export function saveCustomerForRestaurant(restaurantId, customer) {
  try {
    if (!restaurantId || !customer?._id) return;
    const payload = {
      customerId: customer._id,
      phone: customer.phone ?? '',
      name: customer.name ?? '',
    };
    localStorage.setItem(customerStorageKey(restaurantId), JSON.stringify(payload));
  } catch (e) {
    console.warn('customer save failed', e);
  }
}

export function loadCustomerForRestaurant(restaurantId) {
  try {
    if (!restaurantId) return null;
    const raw = localStorage.getItem(customerStorageKey(restaurantId));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data.customerId) return null;
    return data;
  } catch (e) {
    return null;
  }
}

// --- Saved delivery addresses (max 3 per restaurant, LRU) ---

function addressesKey(restaurantId) {
  return `${ADDRESSES_PREFIX}${restaurantId}`;
}

/**
 * @param {string} restaurantId
 * @returns {Array<{ address: string, landmark?: string, pinCode: string, phone: string, coords?: [number, number], label?: string }>}
 */
export function getSavedAddresses(restaurantId) {
  try {
    if (!restaurantId) return [];
    const raw = localStorage.getItem(addressesKey(restaurantId));
    if (!raw) return [];
    const data = JSON.parse(raw);
    return Array.isArray(data) ? data : [];
  } catch (e) {
    return [];
  }
}

/**
 * @param {string} restaurantId
 * @param {{ address: string, landmark?: string, pinCode: string, phone: string, coords?: [number, number], label?: string }} addressObj
 */
export function saveAddress(restaurantId, addressObj) {
  try {
    if (!restaurantId || !addressObj?.address?.trim() || !addressObj?.pinCode?.trim() || !addressObj?.phone?.trim()) return;
    const list = getSavedAddresses(restaurantId);
    const entry = {
      address: String(addressObj.address).trim().slice(0, 300),
      landmark: addressObj.landmark ? String(addressObj.landmark).trim().slice(0, 100) : undefined,
      pinCode: String(addressObj.pinCode).trim().slice(0, 10),
      phone: String(addressObj.phone).trim().slice(0, 20),
      coords: Array.isArray(addressObj.coords) && addressObj.coords.length >= 2
        ? [Number(addressObj.coords[0]), Number(addressObj.coords[1])]
        : undefined,
      label: addressObj.label ? String(addressObj.label).trim().slice(0, 50) : undefined,
      updatedAt: Date.now(),
    };
    const filtered = list.filter((a) => !(a.address === entry.address && a.pinCode === entry.pinCode && a.phone === entry.phone));
    const updated = [entry, ...filtered].slice(0, MAX_SAVED_ADDRESSES).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    localStorage.setItem(addressesKey(restaurantId), JSON.stringify(updated));
  } catch (e) {
    console.warn('saveAddress failed', e);
  }
}

export function deleteSavedAddress(restaurantId, index) {
  try {
    if (!restaurantId) return;
    const list = getSavedAddresses(restaurantId);
    if (index < 0 || index >= list.length) return;
    const updated = list.filter((_, i) => i !== index);
    localStorage.setItem(addressesKey(restaurantId), JSON.stringify(updated));
  } catch (e) {
    console.warn('deleteSavedAddress failed', e);
  }
}

/* ------------------------------------------------------------------ *
 * Delivery draft (#321 Bug 3, #322 Bug 4)
 *
 * The details a customer is part-way through typing. Distinct from
 * `saveAddress`, which is the deliberate "remember this address" list: the
 * draft is written on every change, unticked, and is what makes a refresh or a
 * tab change non-destructive.
 *
 * Before this existed the six fields were plain `useState('')`, so switching
 * from More to Menu and back lost everything the customer had typed.
 * ------------------------------------------------------------------ */

function deliveryDraftKey(restaurantId) {
  return `${DELIVERY_DRAFT_PREFIX}${restaurantId}`;
}

const DRAFT_LIMITS = {
  address: 300, landmark: 100, pinCode: 10, phone: 20,
  customerName: 120, customerPhone: 20,
};

/**
 * @param {string} restaurantId
 * @returns {{ address?: string, landmark?: string, pinCode?: string, phone?: string,
 *             coords?: [number, number], customerName?: string, customerPhone?: string }}
 */
export function getDeliveryDraft(restaurantId) {
  try {
    if (!restaurantId) return {};
    const raw = localStorage.getItem(deliveryDraftKey(restaurantId));
    if (!raw) return {};
    const data = JSON.parse(raw);
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
  } catch {
    return {};
  }
}

/**
 * Store the draft, keeping only fields that actually carry something. A blank
 * field is DROPPED rather than written as '' — a half-filled form must never
 * overwrite a good stored value with an empty string. A draft left with nothing
 * worth keeping removes the key instead of leaving `{}` behind.
 *
 * @param {string} restaurantId
 * @param {object} draft
 */
export function saveDeliveryDraft(restaurantId, draft) {
  try {
    if (!restaurantId || !draft || typeof draft !== 'object') return;
    const out = {};
    for (const [field, limit] of Object.entries(DRAFT_LIMITS)) {
      const v = draft[field];
      if (v == null) continue;
      const trimmed = String(v).trim();
      if (trimmed) out[field] = trimmed.slice(0, limit);
    }
    const c = draft.coords;
    if (Array.isArray(c) && c.length >= 2 && Number.isFinite(Number(c[0])) && Number.isFinite(Number(c[1]))) {
      out.coords = [Number(c[0]), Number(c[1])];
    }
    if (Object.keys(out).length === 0) {
      localStorage.removeItem(deliveryDraftKey(restaurantId));
      return;
    }
    localStorage.setItem(deliveryDraftKey(restaurantId), JSON.stringify(out));
  } catch (e) {
    console.warn('saveDeliveryDraft failed', e);
  }
}

/** @param {string} restaurantId */
export function clearDeliveryDraft(restaurantId) {
  try {
    if (!restaurantId) return;
    localStorage.removeItem(deliveryDraftKey(restaurantId));
  } catch (e) {
    console.warn('clearDeliveryDraft failed', e);
  }
}

/**
 * #322 Bug 5 — clear this device's memory of a table when a DIFFERENT session
 * takes it over.
 *
 * Everything this module stores for a dine-in table is keyed by
 * `restaurantId + tableToken`, never by session. Nothing about settling a
 * session removed it, so when the next customer scanned the same QR the layout
 * re-hydrated `loadCurrentOrder` and `loadSession` straight back into view:
 * someone else's items, and their un-submitted review prompt. On a shared
 * tablet that is a genuine cross-customer leak; on one handset it is exactly
 * what the ticket describes.
 *
 * Returns true only when it actually wiped something, so the caller can log it
 * and tests can tell a wipe from a no-op.
 *
 * Deliberately conservative: it wipes ONLY when a session id is already stored
 * AND the new one differs. A first-ever scan (nothing stored) and a refresh of
 * the same session both leave the device untouched — losing a live customer's
 * own order to an over-eager wipe would be a worse bug than the one being fixed.
 *
 * @param {string} restaurantId
 * @param {string} tableToken
 * @param {string} newSessionId  the session the server just reported
 * @returns {boolean} whether anything was cleared
 */
export function wipeTableStateForNewOccupancy(restaurantId, tableToken, newSessionId) {
  try {
    if (!restaurantId || !tableToken || !newSessionId) return false;
    const previous = loadTableSessionId(restaurantId, tableToken);
    if (!previous || String(previous) === String(newSessionId)) return false;
    clearCurrentOrder(restaurantId, tableToken);
    clearSession(restaurantId, tableToken);
    return true;
  } catch (e) {
    console.warn('wipeTableStateForNewOccupancy failed', e);
    return false;
  }
}
