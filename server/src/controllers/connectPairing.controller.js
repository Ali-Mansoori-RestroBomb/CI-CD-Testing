import ConnectPairingSession from '../models/ConnectPairingSession.js';
import Restaurant from '../models/Restaurant.js';
import crypto from 'node:crypto';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // Crockford-ish, no 0/O/1/I/L
function generateShortCode() {
  const bytes = crypto.randomBytes(6);
  let s = '';
  for (const b of bytes) s += ALPHABET[b % ALPHABET.length];
  return `${s.slice(0, 3)}-${s.slice(3)}`;
}

export async function startPair(req, res) {
  const code = generateShortCode();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const url = process.env.PUBLIC_API_BASE_URL || 'https://api.restrobomb.com';
  if (!process.env.PUBLIC_API_BASE_URL && process.env.NODE_ENV !== 'production') {
    console.warn('[connectPairing] PUBLIC_API_BASE_URL not set — falling back to api.restrobomb.com in QR payload');
  }
  const session = await ConnectPairingSession.create({
    restaurantId: req.user.restaurantId,
    shortCode: code,
    qrPayload: JSON.stringify({ v: 1, url, code }),
    expiresAt,
  });
  res.json({ pairingId: session._id, shortCode: code, qrPayload: session.qrPayload, expiresAt });
}

export async function claimPair(req, res) {
  const { code, agentId, platform, version } = req.body;
  if (!code || !agentId) return res.status(400).json({ error: 'missing params', code: 'BAD_REQUEST' });
  const normalized = String(code).replace(/-/g, '').toUpperCase();
  if (normalized.length !== 6) return res.status(401).json({ error: 'invalid code', code: 'AGENT_PAIRING_INVALID' });
  const formatted = `${normalized.slice(0, 3)}-${normalized.slice(3, 6)}`;

  const session = await ConnectPairingSession.findOneAndUpdate(
    { shortCode: formatted, status: 'pending', expiresAt: { $gt: new Date() } },
    { $set: { status: 'claimed', claimedByAgentId: agentId, claimedAt: new Date() } },
    { new: true },
  );
  if (!session) return res.status(401).json({ error: 'invalid', code: 'AGENT_PAIRING_INVALID' });

  const r = await Restaurant.findById(session.restaurantId);
  if (!r) return res.status(401).json({ error: 'restaurant not found', code: 'AGENT_PAIRING_INVALID' });

  const existing = r.connectAgents.find((a) => a.agentId === agentId);
  let token = existing?.token;
  if (!existing) {
    token = crypto.randomBytes(32).toString('hex');
    r.connectAgents.push({ token, agentId, platform, version, installedAt: new Date(), lastSeenAt: new Date() });
    await r.save();
  }
  res.json({ token, serverUrl: process.env.PUBLIC_API_BASE_URL || 'https://api.restrobomb.com' });
}

export async function revoke(req, res) {
  await Restaurant.updateOne(
    { _id: req.user.restaurantId },
    { $pull: { connectAgents: { agentId: req.params.agentId } } }
  );
  res.json({ ok: true });
}

export async function status(req, res) {
  const r = await Restaurant.findById(req.user.restaurantId).lean();
  const agents = (r?.connectAgents || []).map((a) => ({
    agentId: a.agentId,
    platform: a.platform,
    version: a.version,
    posSource: a.posSource,
    installedAt: a.installedAt,
    lastSeenAt: a.lastSeenAt,
    connected: !!a.lastSeenAt && Date.now() - new Date(a.lastSeenAt).getTime() < 90_000,
  }));
  res.json({ agents, anyConnected: agents.some((a) => a.connected), totalAgents: agents.length });
}
