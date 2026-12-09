/**
 * RestroBomb Brain client — HTTP client for Sling FastAPI microservice.
 * Replaces direct Claude calls. All brain endpoints are internal (127.0.0.1:8080).
 *
 * Per spec Fix 8: callers must handle null return (brain down) with fallbacks.
 */

const BRAIN_URL = process.env.BRAIN_URL || 'http://127.0.0.1:8080';
const BRAIN_TIMEOUT_MS = 5000;
const BRAIN_STREAM_IDLE_MS = 90000; // SSE idle (silence) timeout — reset on every chunk, NOT a total-duration cap (an agentic answer with tool calls + a slow model legitimately streams for a while)
/** Pulse generation runs LLM + DB; allow longer than default API calls. */
const BRAIN_PULSE_GENERATE_TIMEOUT_MS = 120000;
/** Dead hour check may run LLM + Mongo aggregations. */
const BRAIN_DEAD_HOUR_TIMEOUT_MS = 60000;
/** Inventory alerts may run LLM action lines per item. */
const BRAIN_INVENTORY_ALERTS_TIMEOUT_MS = 60000;
/** Inventory scan triggers full alert recomputation. */
const BRAIN_INVENTORY_SCAN_TIMEOUT_MS = 120000;
/** Churn scan: Mongo aggregate + PG replace. */
const BRAIN_CHURN_TIMEOUT_MS = 120000;
/** Offer suggestions (LLM + Mongo aggregations). */
const BRAIN_OFFER_ENGINE_TIMEOUT_MS = 120000;
/** Prep predictions (Mongo aggregate + Supabase upsert). */
const BRAIN_PREP_TIMEOUT_MS = 120000;
/** Profile memory update — fire-and-forget from order completion; allow extra time for DB merge. */
const BRAIN_CUSTOMER_MEMORY_TIMEOUT_MS = 8000;
/** Pricing suggestions — Mongo aggregation + optional LLM call. */
const BRAIN_PRICING_TIMEOUT_MS = 30000;
/** Review response — LLM generation. */
const BRAIN_REVIEW_TIMEOUT_MS = 15000;
/** Photo → menu extraction: one file, Gemini vision + provider retries. */
const BRAIN_MENU_EXTRACT_TIMEOUT_MS = 120000;

/**
 * POST to brain (non-streaming). Returns parsed JSON or null on failure.
 */
async function post(path, data, timeoutMs = BRAIN_TIMEOUT_MS) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] POST error:', err.message);
    return null;
  }
}

/**
 * GET from brain. Returns parsed JSON or null on failure.
 */
async function get(path, timeoutMs = BRAIN_TIMEOUT_MS) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] GET error:', err.message);
    return null;
  }
}

function buildQuery(params = {}) {
  const pairs = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    pairs.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return pairs.length ? `?${pairs.join('&')}` : '';
}

/**
 * POST to brain with SSE streaming — proxies stream to Express res.
 * Call from route handler: streamPost('/brain/chat', data, req, res).
 * Handles client disconnect via req.on('close').
 */
async function streamPost(path, data, req, res) {
  const controller = new AbortController();
  const onResponseClose = () => {
    if (!res.writableEnded) controller.abort();
  };

  res.on('close', onResponseClose);
  // Abort only if the brain goes SILENT for BRAIN_STREAM_IDLE_MS — reset on every chunk below.
  let idleTimer = null;
  const armIdle = () => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => controller.abort(), BRAIN_STREAM_IDLE_MS);
  };

  try {
    armIdle();
    const response = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: controller.signal,
    });

    if (!response.ok) {
      // Read error body before sending — avoids leaving the fetch body open
      const errBody = await response.text().catch(() => '');
      if (!res.headersSent) {
        res.status(502).json({ error: 'Brain service error', detail: errBody.slice(0, 200) });
      }
      return;
    }

    // Verify brain actually returned SSE before committing to stream mode
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream')) {
      const body = await response.json().catch(() => ({}));
      if (!res.headersSent) {
        res.status(502).json({ error: 'Brain returned unexpected content-type', detail: contentType });
      }
      return;
    }

    // Commit SSE headers — must happen before any chunk is written
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    for await (const chunk of response.body) {
      armIdle(); // reset the idle window on every chunk from the brain
      if (res.writableEnded) break;
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      res.status(502).json({ error: 'Brain temporarily unavailable' });
    } else if (!res.writableEnded) {
      res.end();
    }
    console.error('[brainClient] streamPost error:', err.message);
  } finally {
    if (idleTimer) clearTimeout(idleTimer);
    res.off('close', onResponseClose);
  }
}

/**
 * GET from brain with the finder admin token forwarded.
 * Used by the superadmin finder-insights proxy.
 * Returns parsed JSON or null on failure (same contract as get()).
 */
export async function getFinderAdmin(path, timeoutMs = BRAIN_TIMEOUT_MS) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'x-finder-admin-token': process.env.FINDER_ADMIN_TOKEN || '' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] getFinderAdmin error:', err.message);
    return null;
  }
}

/**
 * POST to brain with the finder admin token forwarded.
 * Used by the superadmin finder push/marketing proxy.
 * Returns parsed JSON or null on failure.
 */
export async function postFinderAdmin(path, body, timeoutMs = BRAIN_TIMEOUT_MS) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'x-finder-admin-token': process.env.FINDER_ADMIN_TOKEN || '',
      },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] postFinderAdmin error:', err.message);
    return null;
  }
}

/**
 * Brain API — methods match spec Section 5.
 * chatSync: non-streaming JSON for menu chat (PWA expects JSON).
 * chat: streaming SSE for future use (data, req, res).
 */
export const brain = {
  extractMenu: (body) => post('/brain/menu/extract', body, BRAIN_MENU_EXTRACT_TIMEOUT_MS),
  chatSync: (data) => post('/brain/chat', data, BRAIN_REVIEW_TIMEOUT_MS),
  chat: (data, req, res) => streamPost('/brain/chat', data, req, res),
  mood: (data) => post('/brain/mood', data),
  search: (data) => post('/brain/search', data),
  identify: (data) => post('/brain/customer/identify', data),
  /** POST body snake_case: restaurant_id, phone_hash, name?, order_items, preferred_mood? */
  updateCustomerMemory: (data) =>
    post('/brain/customer/update-memory', data, BRAIN_CUSTOMER_MEMORY_TIMEOUT_MS),
  nudge: (data) => post('/brain/nudge', data),
  reorder: (data) => post('/brain/reorder', data),
  ask: (data, req, res) => streamPost('/brain/ask', data, req, res),
  confirmAction: (data) => post('/brain/ask/confirm', data),
  pulse: (restaurantId, dateStr) =>
    get(dateStr ? `/brain/pulse/${restaurantId}?date=${encodeURIComponent(dateStr)}` : `/brain/pulse/${restaurantId}`),
  advisor: (restaurantId, refresh = false) => get(`/brain/advisor/${restaurantId}${refresh ? '?refresh=true' : ''}`),
  /** Daily pulse generation (cron). pulse_date YYYY-MM-DD IST report day. */
  generatePulse: (body) => post('/brain/pulse/generate', body, BRAIN_PULSE_GENERATE_TIMEOUT_MS),
  /** Nightly operating-profile generation (cron). body: { restaurant_id }. */
  generateProfile: (body) => post('/brain/awareness/profile/generate', body, BRAIN_PULSE_GENERATE_TIMEOUT_MS),
  awarenessProfile: (restaurantId) => get(`/brain/awareness/profile/${restaurantId}`),
  awarenessLive: (restaurantId) => get(`/brain/awareness/live/${restaurantId}`),
  floorSignals: (restaurantId, role = 'floor') => post('/brain/floor/signals', { restaurant_id: restaurantId, role }),
  cartUpsell: (restaurantId, cartItemIds = [], candidateIds = null, hour = null) => post('/brain/floor/cart-upsell', { restaurant_id: restaurantId, cart_item_ids: cartItemIds, candidate_ids: candidateIds, hour }),
  logUpsell: (restaurantId, itemId, itemName = '') => post('/brain/floor/upsell/log', { restaurant_id: restaurantId, item_id: itemId, item_name: itemName }),
  reconcileUpsells: () => post('/brain/floor/upsell/reconcile', {}),
  checkDeadHour: (body) => post('/brain/dead-hour/check', body, BRAIN_DEAD_HOUR_TIMEOUT_MS),
  menuDoctor: (restaurantId, refresh = false) =>
    get(
      `/brain/menu-doctor/${restaurantId}${refresh ? '?refresh=true' : ''}`,
      BRAIN_PULSE_GENERATE_TIMEOUT_MS
    ),
  reviewResponse: (data) => post('/brain/review-response', data, BRAIN_REVIEW_TIMEOUT_MS),
  inventoryAlerts: (restaurantId) =>
    get(`/brain/inventory/alerts/${restaurantId}`, BRAIN_INVENTORY_ALERTS_TIMEOUT_MS),
  scanInventory: (data) => post('/brain/inventory/scan', data, BRAIN_INVENTORY_SCAN_TIMEOUT_MS),
  inventoryAction: (data) => post('/brain/inventory/action', data),
  churnReport: (restaurantId, refresh = false) =>
    get(
      `/brain/churn/${restaurantId}${refresh ? '?refresh=true' : ''}`,
      BRAIN_CHURN_TIMEOUT_MS
    ),
  churnScan: (body) => post('/brain/churn/scan', body, BRAIN_CHURN_TIMEOUT_MS),
  /** POST body: { restaurant_id } — same suggestions as GET. */
  generateOffer: (data) => post('/brain/offers/generate', data, BRAIN_OFFER_ENGINE_TIMEOUT_MS),
  offerSuggestions: (restaurantId) =>
    get(`/brain/offers/suggestions/${restaurantId}`, BRAIN_OFFER_ENGINE_TIMEOUT_MS),
  pricingSuggestions: (restaurantId) => get(`/brain/pricing/suggestions/${restaurantId}`, BRAIN_PRICING_TIMEOUT_MS),
  /** Cached or on-the-fly prep sheet for a calendar day (dateStr YYYY-MM-DD optional). */
  getPrepPrediction: (restaurantId, dateStr) =>
    get(
      dateStr
        ? `/brain/prep/${restaurantId}?date_str=${encodeURIComponent(dateStr)}`
        : `/brain/prep/${restaurantId}`,
      BRAIN_PREP_TIMEOUT_MS
    ),
  generatePrepPrediction: (body) =>
    post('/brain/prep/generate', body, BRAIN_PREP_TIMEOUT_MS),
  prepGuide: (restaurantId, date) =>
    get(
      date
        ? `/brain/prep/${restaurantId}?date_str=${encodeURIComponent(date)}`
        : `/brain/prep/${restaurantId}`,
      BRAIN_PREP_TIMEOUT_MS
    ),
  bottlenecks: (restaurantId) => get(`/brain/kitchen/bottlenecks/${restaurantId}`),
  sequenceOrders: (data) => post('/brain/kitchen/sequence', data),
  staffInsights: (restaurantId) => get(`/brain/staff/insights/${restaurantId}`),
  complaintPatterns: (restaurantId) => get(`/brain/complaints/patterns/${restaurantId}`),
  forecast: (restaurantId, days) => get(`/brain/forecast/${restaurantId}?days=${days}`),
  health: () => get('/brain/health'),
  stats: (restaurantId) => get(`/brain/stats/${restaurantId}`),
  expectedStock: (restaurantId, ingredientIds) =>
    get(`/brain/expected-stock${buildQuery({ restaurantId, ingredientIds })}`),
};
