// server/src/config/hrModule.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { MODULES, moduleForPath } from './modules.js';
import { PLAN_FEATURES } from './plans.js';

describe('hr module', () => {
  test('every /hr/* route resolves to the hr module', () => {
    assert.equal(moduleForPath('/RID/hr/attendance/2026-08-18', 'GET'), 'hr');
    assert.equal(moduleForPath('/RID/hr/attendance/2026-08-18', 'PATCH'), 'hr');
    assert.equal(moduleForPath('/RID/hr/people', 'GET'), 'hr');
    assert.equal(moduleForPath('/RID/hr/people/STAFFID', 'PUT'), 'hr');
  });

  test('declares exactly one segment, named for the module', () => {
    const hr = MODULES.find((m) => m.key === 'hr');
    assert.ok(hr, 'hr module missing');
    assert.deepEqual(hr.segments.map((s) => s.key), ['hr']);
  });

  test('is off on starter and on from growth up', () => {
    assert.equal(PLAN_FEATURES.starter.hr, false);
    assert.equal(PLAN_FEATURES.growth.hr, true);
    assert.equal(PLAN_FEATURES.pro.hr, true);
  });
});
