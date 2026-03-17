/**
 * RestroBomb Brain client — HTTP client for Sling FastAPI microservice.
 * Replaces direct Claude calls. All brain endpoints are internal (127.0.0.1:8080).
 *
 * Per spec Fix 8: callers must handle null return (brain down) with fallbacks.
 */

const BRAIN_URL = process.env.BRAIN_URL || 'http://127.0.0.1:8080';
const BRAIN_TIMEOUT_MS = 5000;
const BRAIN_STREAM_TIMEOUT_MS = 30000;

/**
 * POST to brain (non-streaming). Returns parsed JSON or null on failure.
 */
async function post(path, data) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(BRAIN_TIMEOUT_MS),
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
async function get(path) {
  try {
    const res = await fetch(`${BRAIN_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(BRAIN_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Brain ${res.status}`);
    return await res.json();
  } catch (err) {
    console.error('[brainClient] GET error:', err.message);
    return null;
  }
}

/**
 * POST to brain with SSE streaming — proxies stream to Express res.
 * Call from route handler: streamPost('/brain/chat', data, req, res).
 * Handles client disconnect via req.on('close').
 */
async function streamPost(path, data, req, res) {
  const controller = new AbortController();
  req.on('close', () => controller.abort());

  try {
    const response = await fetch(`${BRAIN_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(BRAIN_STREAM_TIMEOUT_MS)]),
    });

    if (!response.ok) {
      res.status(502).json({ error: 'Brain service error' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    for await (const chunk of response.body) {
      if (res.writableEnded) break;
      res.write(chunk);
    }
    res.end();
  } catch (err) {
    if (!res.writableEnded) {
      res.status(502).json({ error: 'Brain temporarily unavailable' });
    }
    console.error('[brainClient] streamPost error:', err.message);
  }
}

/**
 * Brain API — methods match spec Section 5.
 * chatSync: non-streaming JSON for menu chat (PWA expects JSON).
 * chat: streaming SSE for future use (data, req, res).
 */
export const brain = {
  chatSync: (data) => post('/brain/chat', data),
  chat: (data, req, res) => streamPost('/brain/chat', data, req, res),
  mood: (data) => post('/brain/mood', data),
  search: (data) => post('/brain/search', data),
  identify: (data) => post('/brain/customer/identify', data),
  nudge: (data) => post('/brain/nudge', data),
  reorder: (data) => post('/brain/reorder', data),
  ask: (data, req, res) => streamPost('/brain/ask', data, req, res),
  pulse: (restaurantId, dateStr) =>
    get(dateStr ? `/brain/pulse/${restaurantId}?date=${encodeURIComponent(dateStr)}` : `/brain/pulse/${restaurantId}`),
  menuDoctor: (restaurantId) => get(`/brain/menu-doctor/${restaurantId}`),
  reviewResponse: (data) => post('/brain/review-response', data),
  inventoryAlerts: (restaurantId) => get(`/brain/inventory/alerts/${restaurantId}`),
  generateOffer: (data) => post('/brain/offer/generate', data),
  pricingSuggestions: (restaurantId) => get(`/brain/pricing/suggestions/${restaurantId}`),
  prepGuide: (restaurantId, date) => get(`/brain/kitchen/prep/${restaurantId}?date=${date}`),
  bottlenecks: (restaurantId) => get(`/brain/kitchen/bottlenecks/${restaurantId}`),
  sequenceOrders: (data) => post('/brain/kitchen/sequence', data),
  staffInsights: (restaurantId) => get(`/brain/staff/insights/${restaurantId}`),
  complaintPatterns: (restaurantId) => get(`/brain/complaints/patterns/${restaurantId}`),
  forecast: (restaurantId, days) => get(`/brain/forecast/${restaurantId}?days=${days}`),
  health: () => get('/brain/health'),
  stats: (restaurantId) => get(`/brain/stats/${restaurantId}`),
};
