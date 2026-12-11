import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SERVICE_MODEL_MODES, modeForSegment, deriveServiceModel, serviceModelForMode } from './serviceModel.js';

test('modeForSegment maps qsr and cloud_kitchen to counter_token, else table_service', () => {
  assert.equal(modeForSegment('qsr'), 'counter_token');
  assert.equal(modeForSegment('cloud_kitchen'), 'counter_token');
  assert.equal(modeForSegment('cafe'), 'table_service');
  assert.equal(modeForSegment('restro'), 'table_service');
  assert.equal(modeForSegment(null), 'table_service');
});

test('deriveServiceModel returns mode + per-mode defaults', () => {
  assert.deepEqual(deriveServiceModel('qsr'), {
    mode: 'counter_token', seating: 'free', callBy: 'token', dineInLabel: 'Eat-in', defaultDashboard: 'tokens',
  });
  assert.deepEqual(deriveServiceModel('cafe'), {
    mode: 'table_service', seating: 'assigned', callBy: 'table', dineInLabel: 'Dine-in', defaultDashboard: 'tablemap',
  });
  assert.ok(SERVICE_MODEL_MODES.includes('hybrid'));
});

test('serviceModelForMode derives sub-fields from the given mode, independent of segment', () => {
  assert.deepEqual(serviceModelForMode('counter_token'), {
    mode: 'counter_token', seating: 'free', callBy: 'token', dineInLabel: 'Eat-in', defaultDashboard: 'tokens',
  });
  assert.equal(serviceModelForMode('table_service').dineInLabel, 'Dine-in');
});
