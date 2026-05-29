import ConnectAuditLog from '../models/ConnectAuditLog.js';

const FORBIDDEN_META_KEYS = new Set([
  'token', 'password', 'cookie', 'authorization', 'secret', 'apiKey', 'api_key',
]);

function redact(metadata) {
  if (!metadata || typeof metadata !== 'object') return metadata;
  const safe = {};
  for (const [k, v] of Object.entries(metadata)) {
    if (FORBIDDEN_META_KEYS.has(k)) continue;
    safe[k] = v;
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
