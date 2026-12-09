import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import app from '../app.js';
import { routeHandlerNames } from '../config/routeCoverage.js';

const R = '/api/v1/restaurants/:restaurantId/brain';

const ASK_ROUTES = [
  [`${R}/ask`, 'POST', 'askOwner'],
  [`${R}/ask/confirm`, 'POST', 'confirmAskAction'],
];

describe('Brain Ask route security gates', () => {
  test('Ask and confirmation require authentication, owner/manager, module permissions and an active plan', () => {
    for (const [path, method, handler] of ASK_ROUTES) {
      const chain = routeHandlerNames(app, path, method);

      assert.ok(chain, `${method} ${path} is not mounted`);
      assert.equal(chain[0], 'authenticate', `${path} must authenticate first`);
      assert.equal(chain[1], '<anonymous>', `${path} must retain requireOwnerOrManager`);
      assert.equal(chain[2], 'enforceModulePermissions', `${path} must enforce module permissions`);
      assert.equal(chain[3], 'requireActivePlan', `${path} must require an active plan`);
      assert.equal(chain.length, 6, `${path} middleware chain changed: ${chain.join(' -> ')}`);
      assert.equal(chain[4], '<anonymous>', `${path} must retain the brainAsk feature gate`);
      assert.equal(chain[5], handler, `${path} must end at ${handler}`);
    }
  });

  test('Ask and confirmation use the same security middleware sequence', () => {
    const ask = routeHandlerNames(app, `${R}/ask`, 'POST');
    const confirm = routeHandlerNames(app, `${R}/ask/confirm`, 'POST');

    assert.ok(ask, 'Ask route is not mounted');
    assert.ok(confirm, 'Ask confirmation route is not mounted');
    assert.deepEqual(ask.slice(0, 5), confirm.slice(0, 5));
  });
});
