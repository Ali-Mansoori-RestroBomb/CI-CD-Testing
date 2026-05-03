/**
 * Dyno aggregator webhook controllers (Phase 1 rewrite, 2026-05-02 spec).
 * Contract source: github.com/dynoapis/dams Java reference.
 *
 * Auth: token-in-path via verifyDynoToken middleware. After middleware,
 * `req.restaurant` is set to the looked-up Restaurant doc.
 *
 * Convention: handlers always 200 on parse-success; per-row failures
 * become AggregatorAlert rows. Never reject the batch.
 */

export function healthcheck(req, res) {
  res.json({ status: 200, message: 'Server is up and running' });
}

// Stubs — implemented in subsequent tasks (5–12).
export async function receiveOrders(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function pollOrderActions(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportOrderStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveOrderHistory(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function pollItemActions(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveCatalog(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportItemStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function reportCategoryStatus(req, res) { res.status(501).json({ error: 'not implemented' }); }
export async function receiveError(req, res) { res.status(501).json({ error: 'not implemented' }); }
