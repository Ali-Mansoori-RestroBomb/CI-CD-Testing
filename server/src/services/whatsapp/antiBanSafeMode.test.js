import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_POLICY, dailyAllowance, isInSafeMode } from './antiBanPolicy.js';

const DAY = 86400000;

describe('antiBan safe mode', () => {
  test('a brand-new number is in safe mode and capped at safeModeDailyCap', () => {
    const now = 1_000_000_000_000;
    const state = { linkedAt: now };             // age 0
    assert.equal(isInSafeMode(state, now), true);
    assert.equal(dailyAllowance(state, now, DEFAULT_POLICY), DEFAULT_POLICY.safeModeDailyCap); // 10, below the 20 ramp start
  });

  test('safe mode ends after safeModeDays; ramp then governs', () => {
    const now = 1_000_000_000_000;
    const state = { linkedAt: now - 15 * DAY };  // age 15 > safeModeDays 14, < warmupDays 21
    assert.equal(isInSafeMode(state, now), false);
    const allow = dailyAllowance(state, now, DEFAULT_POLICY);
    assert.ok(allow > DEFAULT_POLICY.safeModeDailyCap, 'ramp exceeds the safe-mode cap once safe mode ends');
    assert.ok(allow <= DEFAULT_POLICY.warmupCeiling);
  });

  test('a fully warmed number gets the ceiling', () => {
    const now = 1_000_000_000_000;
    const state = { linkedAt: now - 30 * DAY };  // age 30 >= warmupDays
    assert.equal(isInSafeMode(state, now), false);
    assert.equal(dailyAllowance(state, now, DEFAULT_POLICY), DEFAULT_POLICY.warmupCeiling);
  });
});
