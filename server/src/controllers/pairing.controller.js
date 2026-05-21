import PairingSession from '../models/PairingSession.js';
import { randomUUID } from 'crypto';
import { generateShortCode, formatShortCode } from '../utils/shortCode.js';

const PAIRING_TTL_MS = 10 * 60 * 1000;

let _warnedDefaultUrl = false;
/**
 * The server URL embedded in the QR payload + returned on /pair/claim.
 * Falls back to the prod URL when env vars are unset — DANGEROUS in staging/dev
 * because operators pasting that URL into an agent will accidentally point it at
 * production. Warns once if the fallback is hit in a non-production NODE_ENV.
 */
function publicServerUrl() {
  const fromEnv = process.env.PUBLIC_API_BASE_URL || process.env.API_BASE_URL;
  if (fromEnv) return fromEnv;
  if (!_warnedDefaultUrl && process.env.NODE_ENV !== 'production') {
    console.warn(
      '[pairing] Neither PUBLIC_API_BASE_URL nor API_BASE_URL is set. ' +
        'Pairing payloads will embed the production URL — operators may accidentally ' +
        'point agents at prod. Set one of these env vars in non-prod environments.'
    );
    _warnedDefaultUrl = true;
  }
  return 'https://api.restrobomb.com';
}

/**
 * POST /api/v1/restaurants/me/print-agent/pair/start
 * Auth: requireOwner
 * Body: { deviceLabel?: string }
 * Returns: { pairingId, shortCode, qrPayload, expiresAt }
 */
export async function startPairing(req, res, next) {
  try {
    const restaurantId = req.user?.restaurantId;
    if (!restaurantId) return res.status(404).json({ error: 'Restaurant not found' });

    const deviceLabel = String(req.body?.deviceLabel || '').trim().slice(0, 80) || undefined;

    // Retry up to 5 times on shortCode collision.
    let session = null;
    for (let attempt = 0; attempt < 5 && !session; attempt++) {
      const code = generateShortCode();
      try {
        session = await PairingSession.create({
          restaurantId,
          shortCode: code,
          agentToken: randomUUID(),
          deviceLabel,
          expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
        });
      } catch (err) {
        if (err?.code === 11000) continue; // unique-index collision, retry
        throw err;
      }
    }
    if (!session) {
      return res.status(500).json({ error: 'Could not allocate a unique pairing code' });
    }

    const qrPayload = JSON.stringify({
      v: 1,
      url: publicServerUrl(),
      code: session.shortCode,
    });

    res.json({
      pairingId: session._id.toString(),
      shortCode: formatShortCode(session.shortCode),
      qrPayload,
      expiresAt: session.expiresAt,
    });
  } catch (err) {
    next(err);
  }
}
