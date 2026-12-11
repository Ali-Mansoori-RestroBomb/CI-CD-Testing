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

/**
 * The ordered middleware/handler function names Express will actually run
 * for one exact (path, method) pair — not what a route file's source text
 * SAYS is mounted, what the live router will DO.
 *
 * Exists because a path-shape check (canAccessGroupPath / groupModuleForPath)
 * can only prove a URL is refused; it says nothing about which middleware is
 * actually wired to the matching route. A route accidentally mounted on the
 * wrong gate array — e.g. `chainGate` swapped in for `ownerGate` — leaves
 * every path-shape test green, because the path itself didn't move. This is
 * the check that catches that class of mistake: it fails if the named
 * middleware isn't in the stack, regardless of whether the URL is refused by
 * some other, independent gate.
 *
 * @param {import('express').Express} app
 * @param {string} routePath  the FULL assembled path (mount prefix included,
 *   params as `:name`), e.g. '/api/v1/group/finance/targets/:tid/decision' —
 *   same convention collectMountedPaths' return values use.
 * @param {string} method
 * @returns {string[]|null} handler names in registration order, or null if no
 *   route matches that exact (path, method) pair.
 */
export function routeHandlerNames(app, routePath, method) {
  const verb = String(method || 'GET').toLowerCase();
  for (const layer of app._router.stack) {
    if (layer.name !== 'router' || !layer.handle?.stack) continue;
    const base = mountPath(layer);
    for (const sub of layer.handle.stack) {
      if (sub.route?.path && base + sub.route.path === routePath && sub.route.methods[verb]) {
        return sub.route.stack.map((l) => l.name || '<anonymous>');
      }
      // A router mounted inside a router — see collectMountedPaths above.
      if (sub.name === 'router' && sub.handle?.stack) {
        const mid = mountPath(sub);
        for (const leaf of sub.handle.stack) {
          if (leaf.route?.path && base + mid + leaf.route.path === routePath && leaf.route.methods[verb]) {
            return leaf.route.stack.map((l) => l.name || '<anonymous>');
          }
        }
      }
    }
  }
  return null;
}
