/**
 * Enumerate every path Express actually serves under a mount prefix.
 *
 * Walks the LIVE router stack rather than reading route files, because several
 * routers are mounted in app.js with the area already inside the mount path
 * (`/api/v1/restaurants/:rid/aggregator`). A file-based scan cannot see those —
 * which is exactly how `aggregator`, `notifications` and `kiosk-settings` stayed
 * ungoverned while every file-based check passed.
 *
 * Express 4 only. `app._router` does not exist in Express 5; if the server is
 * ever upgraded, this file is the single place that needs rewriting.
 */

/** Recover a mount path from an Express 4 layer's regexp + keys. */
export function mountPath(layer) {
  if (!layer.regexp || layer.regexp.fast_slash) return '';
  let s = layer.regexp.source;
  s = s.replace(/^\^/, '').replace(/\\\/\?\(\?=\\\/\|\$\)$/, '').replace(/\$$/, '');
  let i = 0;
  // Express 4 encodes `/:name` as `(?:\/([^/]+?))`: the slash sits INSIDE the
  // group and the character class is [^/] with no backslash before the slash.
  s = s.replace(/\(\?:\\\/\(\[\^\/\]\+\?\)\)/g, () => '/:' + (layer.keys[i++]?.name ?? 'p'));
  return s.replace(/\\\//g, '/').replace(/\\\./g, '.');
}

/**
 * @param {import('express').Express} app
 * @param {string} prefix e.g. '/api/v1/restaurants'
 * @returns {string[]} full paths, params left as `:name`
 */
export function collectMountedPaths(app, prefix) {
  const found = new Set();
  for (const layer of app._router.stack) {
    if (layer.name !== 'router' || !layer.handle?.stack) continue;
    const base = mountPath(layer);
    for (const sub of layer.handle.stack) {
      if (sub.route?.path) {
        found.add(base + sub.route.path);
        continue;
      }
      // A router mounted inside a router, e.g. restaurant.routes.js does
      // `router.use('/:rid', kioskRoutes)`.
      if (sub.name === 'router' && sub.handle?.stack) {
        const mid = mountPath(sub);
        for (const leaf of sub.handle.stack) {
          if (leaf.route?.path) found.add(base + mid + leaf.route.path);
        }
      }
    }
  }
  // Filter on the ASSEMBLED path, not the router's own mount path: a router
  // can be mounted at a shorter prefix with the area baked into each route's
  // own path string (e.g. group routes are `app.use('/api/v1', groupRoutes)`
  // with `router.get('/group/me', ...)` inside) — filtering by the layer's
  // mount path would discard them before any route inside was ever seen.
  return [...found].filter((p) => p.startsWith(prefix));
}
