import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import * as ctrl from './brain.controller.js';

const mockRes = () => ({
  statusCode: 200,
  body: null,
  status(c) {
    this.statusCode = c;
    return this;
  },
  json(b) {
    this.body = b;
    return this;
  },
});

describe('brain advisor proxy', () => {
  test('returns advisor items from the brain', async () => {
    const req = {
      user: { role: 'owner', restaurantId: '69a9a9afd8c7faa0e4f76bf3' },
      params: { restaurantId: '69a9a9afd8c7faa0e4f76bf3' },
      query: {},
    };
    const res = mockRes();
    ctrl.__setBrainForTest?.({
      advisor: async () => ({ items: [{ id: 'stock:i1', category: 'stock', title: 't' }] }),
    });
    await ctrl.getAdvisor(req, res, (e) => {
      throw e;
    });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.items[0].category, 'stock');
  });
});
