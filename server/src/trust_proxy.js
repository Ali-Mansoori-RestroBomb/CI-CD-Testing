/**
 * Resolve the Express `trust proxy` setting from env.
 * Default 1 (preserves prior behavior). Set TRUST_PROXY_HOPS to the real number
 * of trusted proxy hops in front of the app (e.g. Cloudflare-only = 1, CF + LB = 2)
 * so req.ip is derived from the correct X-Forwarded-For position and clients can't
 * spoof XFF to bypass per-IP rate limits. Special values: 'false' (trust none),
 * 'loopback'/'linklocal'/'uniquelocal' (Express named subnets).
 */
export function resolveTrustProxy(env = process.env) {
  const raw = (env.TRUST_PROXY_HOPS ?? '').toString().trim();
  if (raw === '') return 1;
  if (raw === 'false') return false;
  if (raw === 'true') return true;
  if (['loopback', 'linklocal', 'uniquelocal'].includes(raw)) return raw;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0) return n;
  return 1;   // garbage → safe default
}
