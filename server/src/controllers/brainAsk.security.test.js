import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as ctrl from './brain.controller.js';

const RESTAURANT_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const RESTAURANT_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';

function makeRequest(role) {
  return {
    user: { id: 'staff-1', role, restaurantId: RESTAURANT_A },
    params: { restaurantId: RESTAURANT_B },
    body: {
      question: 'Show restaurant sales',
      actionId: 'action-1',
      tool: 'get_sales',
    },
  };
}

async function captureControllerError(controller, req) {
  let forwardedError;
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await controller(req, res, (error) => {
    forwardedError = error;
  });

  return { res, forwardedError };
}

describe('Brain Ask cross-tenant security', () => {
  test('askOwner rejects a foreign restaurant for owner and manager', async () => {
    let brainCalls = 0;
    ctrl.__setBrainForTest({
      ask: async () => {
        brainCalls += 1;
      },
    });

    for (const role of ['owner', 'manager']) {
      const { forwardedError } = await captureControllerError(
        ctrl.askOwner,
        makeRequest(role),
      );

      assert.equal(forwardedError?.status, 403, `${role} must receive 403`);
    }

    assert.equal(brainCalls, 0, 'Brain must not be called for a foreign restaurant');
  });

  test('confirmAskAction rejects a foreign restaurant for owner and manager', async () => {
    for (const role of ['owner', 'manager']) {
      const { forwardedError } = await captureControllerError(
        ctrl.confirmAskAction,
        makeRequest(role),
      );

      assert.equal(forwardedError?.status, 403, `${role} must receive 403`);
    }
  });
});

describe('Brain Ask same-tenant access', () => {
  test('askOwner allows owner and manager through tenant guard', async () => {
    for (const role of ['owner', 'manager']) {
      const req = makeRequest(role);
      req.params.restaurantId = RESTAURANT_A;
      req.body = {};

      const { res, forwardedError } = await captureControllerError(
        ctrl.askOwner,
        req,
      );

      assert.equal(forwardedError, undefined);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.error, 'question required');
    }
  });

  test('confirmAskAction allows owner and manager through tenant guard', async () => {
    for (const role of ['owner', 'manager']) {
      const req = makeRequest(role);
      req.params.restaurantId = RESTAURANT_A;
      req.body = {};

      const { res, forwardedError } = await captureControllerError(
        ctrl.confirmAskAction,
        req,
      );

      assert.equal(forwardedError, undefined);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.error, 'actionId required');
    }
  });
});
