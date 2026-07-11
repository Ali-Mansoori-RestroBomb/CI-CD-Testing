const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Read-like POSTs a view-only group session should still be allowed to hit.
// Empty at launch; add exact paths here if any read endpoint uses POST.
const READ_ALLOWLIST = new Set([]);

/**
 * Hard gate for group "view-only" branch sessions. A branch token minted with
 * access:'view' may only read. Mounted globally after token decode; a no-op for
 * every session that lacks `access` (normal owners, staff, public).
 */
export function enforceViewOnly(req, res, next) {
  if (req.user?.access === 'view' && MUTATING.has(req.method) && !READ_ALLOWLIST.has(req.path)) {
    return res.status(403).json({ error: 'This branch is view-only for your group account.' });
  }
  return next();
}
