import crypto from 'crypto';

/**
 * HMAC verifier for Dyno aggregator webhooks.
 *
 * Expects `req.body` to be a raw Buffer (mount express.raw with a catch-all
 * content type before this middleware). Validates `X-Dyno-Signature: sha256=<hex>` using a
 * timing-safe comparison, then parses the raw JSON body and replaces
 * `req.body` with the parsed object so downstream controllers can read fields
 * naturally (`req.body.orders`, etc).
 *
 * Response codes:
 *  - 503 if DYNO_WEBHOOK_SECRET is not configured
 *  - 400 if req.body is not a Buffer (raw body was consumed by json() first)
 *  - 401 if signature header is missing / malformed / mismatched
 *  - 400 if the raw body is not valid JSON
 */
export function verifyDynoHmac(req, res, next) {
  const secret = process.env.DYNO_WEBHOOK_SECRET;
  if (!secret) {
    return res.status(503).json({ error: 'Dyno webhook not configured' });
  }

  if (!Buffer.isBuffer(req.body)) {
    return res.status(400).json({ error: 'Expected raw body buffer' });
  }

  const header = (typeof req.get === 'function'
    ? req.get('X-Dyno-Signature')
    : req.headers?.['x-dyno-signature']) || '';

  if (!header || typeof header !== 'string' || !header.startsWith('sha256=')) {
    return res.status(401).json({ error: 'Missing or malformed signature' });
  }

  const providedHex = header.slice('sha256='.length);
  const expectedHex = crypto.createHmac('sha256', secret).update(req.body).digest('hex');

  const providedBuf = Buffer.from(providedHex, 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');

  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return res.status(401).json({ error: 'Invalid signature' });
  }

  let parsed;
  try {
    parsed = JSON.parse(req.body.toString('utf8'));
  } catch (_err) {
    return res.status(400).json({ error: 'Invalid JSON body' });
  }

  req.body = parsed;
  return next();
}

export default verifyDynoHmac;
