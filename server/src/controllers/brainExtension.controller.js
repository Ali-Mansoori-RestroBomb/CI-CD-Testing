/**
 * Brain extension endpoints — thin proxies to the Sling brain service.
 * Used by the Connect browser extension to surface intelligence without
 * requiring the full restaurant dashboard.
 *
 * All endpoints return 503 when the brain is unavailable (brain methods return null).
 */
import { brain } from '../services/brainClient.js';

export async function pulse(req, res) {
  const data = await brain.pulse(req.params.rid);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function alerts(req, res) {
  const data = await brain.inventoryAlerts(req.params.rid);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function forecast(req, res) {
  const days = parseInt(req.query.days, 10) || 7;
  const data = await brain.forecast(req.params.rid, days);
  if (!data) return res.status(503).json({ error: 'brain_unavailable', code: 'BRAIN_DOWN' });
  res.json(data);
}

export async function ask(req, res) {
  // brain.ask handles SSE headers + streaming internally
  await brain.ask(req.body, req, res);
}
