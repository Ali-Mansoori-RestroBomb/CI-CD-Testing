/**
 * Who may discount a dine-in bill.
 *
 * The three dine-in discount endpoints sat behind `requireOwnerOrManager`, so a
 * supervisor or captain working the floor tapped "Apply discount" on the settle
 * sheet and got a bare "Forbidden" — the client renders that picker for every
 * role, so the button was offered to people the server would always refuse.
 *
 * The same person could already discount a COUNTER order (punch and settle both
 * run wider gates), which made the rule read as a bug rather than a policy.
 * Decision: owner, manager, supervisor, captain may discount. Cashier may not —
 * they keep the counter-punch path only.
 *
 * These assert the WIRING, not just the middleware: every other discount test in
 * this repo stubs `req.user` and mounts the controller directly, so none of them
 * can see which gate a route is actually bound to.
 *
 * Run:
 *   cd server && node --test src/routes/discountRoleGate.test.js
 */
import { test, describe, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
process.env.PAYMENT_ENCRYPTION_KEY = process.env.PAYMENT_ENCRYPTION_KEY || 'a'.repeat(64);

const DISCOUNT_PATHS = [
  ['post', '/:restaurantId/tables/:tableId/discount'],
  ['post', '/:restaurantId/tables/:tableId/manual-discount'],
  ['delete', '/:restaurantId/tables/:tableId/manual-discount'],
];

let router, requireOrdersTableMap, requireOwnerOrManager;

before(async () => {
  router = (await import('./table.routes.js')).default;
  ({ requireOrdersTableMap, requireOwnerOrManager } = await import('../middleware/auth.middleware.js'));
});

/** The middleware functions Express actually bound to this method+path. */
function handlersFor(method, path) {
  const layer = router.stack.find(
    (l) => l.route && l.route.path === path && l.route.methods[method]
  );
  assert.ok(layer, `no ${method.toUpperCase()} route registered at ${path}`);
  return layer.route.stack.map((s) => s.handle);
}

/** The role-checking element of a gate array (the closure requireRestaurantRole returns). */
const roleCheckOf = (gate) => gate[1];

describe('dine-in discount route gates', () => {
  for (const [method, path] of DISCOUNT_PATHS) {
    test(`${method.toUpperCase()} ${path} lets supervisor and captain through`, () => {
      const handlers = handlersFor(method, path);
      assert.ok(
        handlers.includes(roleCheckOf(requireOrdersTableMap)),
        'route is not bound to requireOrdersTableMap (owner/manager/supervisor/captain)'
      );
    });

    test(`${method.toUpperCase()} ${path} no longer carries the owner/manager-only gate`, () => {
      // Gates stack as an intersection — leaving the narrow one on would keep
      // refusing supervisor and captain no matter what else is added.
      const handlers = handlersFor(method, path);
      assert.ok(
        !handlers.includes(roleCheckOf(requireOwnerOrManager)),
        'requireOwnerOrManager is still on this route and will veto the wider gate'
      );
    });
  }
});

describe('the gate itself admits exactly the intended roles', () => {
  const run = (gate, role) => {
    let status = null;
    const req = { user: { id: 'u1', role, restaurantId: 'r1' }, params: { restaurantId: 'r1' } };
    const res = { status(c) { status = c; return this; }, json() { return this; } };
    let passed = false;
    roleCheckOf(gate)(req, res, () => { passed = true; });
    return { passed, status };
  };

  for (const role of ['owner', 'manager', 'supervisor', 'captain']) {
    test(`${role} may discount`, () => {
      const { passed } = run(requireOrdersTableMap, role);
      assert.equal(passed, true, `${role} was refused`);
    });
  }

  test('cashier may not discount a dine-in bill', () => {
    // Deliberate: the cashier keeps the counter-punch discount path and nothing
    // more. Widening this is a money decision, not a cleanup.
    const { passed, status } = run(requireOrdersTableMap, 'cashier');
    assert.equal(passed, false, 'cashier slipped through the dine-in discount gate');
    assert.equal(status, 403);
  });

  test('kitchen may not discount', () => {
    const { passed } = run(requireOrdersTableMap, 'kitchen');
    assert.equal(passed, false);
  });
});
