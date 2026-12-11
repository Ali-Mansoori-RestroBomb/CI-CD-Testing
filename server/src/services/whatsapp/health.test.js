import { test } from 'node:test';
import assert from 'node:assert';
import { updateHealth, shouldPause, HEALTH } from './health.js';

test('failed sends decay health', () => { assert.equal(updateHealth(100, 'failed'), 100 - HEALTH.failPenalty); });
test('sent slowly recovers, clamped at max', () => { assert.equal(updateHealth(99, 'sent'), 100); });
test('never below min', () => { assert.equal(updateHealth(5, 'failed'), 0); });
test('pause below floor', () => { assert.equal(shouldPause(HEALTH.floor - 1), true); assert.equal(shouldPause(HEALTH.floor), false); });
