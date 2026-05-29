import ConnectAuditLog from '../models/ConnectAuditLog.js';

/** Canonical denylist — case + separator insensitive. Compared after `canonicalKey(k)`. */
const FORBIDDEN_META_KEYS = new Set([
  'token', 'tokens',
  'accesstoken', 'refreshtoken', 'idtoken', 'sessiontoken', 'bearertoken',
  'password', 'passwd', 'pwd', 'pass',
  'cookie', 'cookies', 'setcookie',
  'authorization', 'auth', 'authheader',
  'secret', 'secrets', 'clientsecret',
  'apikey', 'apisecret',
  'jwt', 'jws', 'jwe',
  'sessionid', 'sid', 'csrftoken', 'xsrftoken',
  'privatekey', 'signingkey',
]);

const MAX_REDACT_DEPTH = 6;
const canonicalKey = (k) => String(k).toLowerCase().replace(/[-_\s]/g, '');

function redact(value, depth = 0, seen = new WeakSet()) {
  if (value == null) return value;
  if (typeof value !== 'object') return value;
  if (depth >= MAX_REDACT_DEPTH) return '[depth-cap]';
  if (seen.has(value)) return '[circular]';
  seen.add(value);

  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1, seen));

  const safe = {};
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_META_KEYS.has(canonicalKey(k))) continue;
    safe[k] = v && typeof v === 'object' ? redact(v, depth + 1, seen) : v;
  }
  return safe;
}

export async function auditWrite({
  restaurantId, action, actorType, actorId, targetEntity, targetCount, ip, userAgent, metadata,
}) {
  try {
    await ConnectAuditLog.create({
      timestamp: new Date(),
      restaurantId, action, actorType, actorId, targetEntity, targetCount, ip, userAgent,
      metadata: redact(metadata),
    });
  } catch (err) {
    // Audit failures must never block the request path.
    console.error('audit.write.failed', { action, err: err.message });
  }
}
