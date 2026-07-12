import { verifyToken } from '../services/auth.service.js';
import { AUTH_COOKIE } from '../services/cookieAuth.js';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Read-like POSTs a view-only group session should still be allowed to hit.
// Empty at launch; add exact paths here if any read endpoint uses POST.
const READ_ALLOWLIST = new Set([]);

/**
 * Resolve the `access` claim for this request. Prefers `req.user.access`
 * (set by `authenticate` when it runs earlier in the chain); falls back to
 * decoding the bearer/cookie token directly, since app-level middleware
 * runs before per-route `authenticate` and `req.user` may not exist yet.
 */
function accessFromReq(req) {
  if (req.user?.access) return req.user.access;
  let token = req.cookies?.[AUTH_COOKIE];
  if (!token) {
    const h = req.headers?.authorization;
    if (h?.startsWith('Bearer ')) token = h.slice(7);
  }
  if (!token) return null;
  try { return verifyToken(token).access || null; } catch { return null; }
}

/**
 * Hard gate for group "view-only" branch sessions. A branch token minted with
 * access:'view' may only read. Mounted globally; a no-op for every session
 * that lacks `access` (normal owners, staff, public).
 */
export function enforceViewOnly(req, res, next) {
  // Group navigation + logout are never branch writes — a view-only session must still switch/leave.
  const path = req.path || '';
  if (path.startsWith('/api/v1/group/') || path === '/api/v1/restaurants/sessions/logout') return next();
  if (MUTATING.has(req.method) && !READ_ALLOWLIST.has(req.path) && accessFromReq(req) === 'view') {
    return res.status(403).json({ error: 'This branch is view-only for your group account.' });
  }
  return next();
}
