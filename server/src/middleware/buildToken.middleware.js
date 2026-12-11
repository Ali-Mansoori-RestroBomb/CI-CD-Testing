import crypto from 'node:crypto';

/**
 * Gate for the build-time content read. The website build is the only caller.
 *
 * An unset CMS_BUILD_TOKEN refuses every request. The opposite default — no
 * token configured means no check — would silently publish the content feed to
 * the internet on any box that forgot the env var.
 */
export function verifyBuildToken(req, res, next) {
  const expected = process.env.CMS_BUILD_TOKEN;
  // Whitespace-only (a quoted env in Docker/k8s) counts as unset: it would
  // otherwise be a secret anyone could guess.
  if (!expected || !expected.trim()) return res.status(401).json({ error: 'Unauthorized' });

  const provided = req.get('x-cms-build-token') || '';
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}
