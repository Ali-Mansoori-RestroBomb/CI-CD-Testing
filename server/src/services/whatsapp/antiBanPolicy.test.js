import { test } from 'node:test';
import assert from 'node:assert';
import { evaluateSend, dailyAllowance, DEFAULT_POLICY } from './antiBanPolicy.js';

const cfg = DEFAULT_POLICY;
const DAY = 86400000;
// a fixed weekday 12:00 UTC noon to avoid quiet hours (quiet 22-08)
const noon = Date.UTC(2026, 6, 6, 12, 0, 0); // 2026-07-06 12:00Z

function base(over = {}) {
  return { status: 'active', linkedAt: noon - 30 * DAY, dailyCount: 0, dailyYmd: '2026-07-06',
    hourlyCount: 0, hourStart: noon, healthScore: 100, lastSendAt: null, ...over };
}
const rng = () => 0.5;

test('allows a normal send and applies a mid-range delay', () => {
  const r = evaluateSend(base(), { now: noon, rng, config: cfg });
  assert.equal(r.allow, true);
  assert.equal(r.delayMs, cfg.minGapMs + 0.5 * (cfg.maxGapMs - cfg.minGapMs));
  assert.equal(r.nextState.dailyCount, 1);
});

test('blocks paused and banned numbers', () => {
  assert.equal(evaluateSend(base({ status: 'paused' }), { now: noon, rng, config: cfg }).reason, 'paused');
  assert.equal(evaluateSend(base({ status: 'banned' }), { now: noon, rng, config: cfg }).reason, 'paused');
});

test('blocks during quiet hours', () => {
  const night = Date.UTC(2026, 6, 6, 23, 0, 0);
  const r = evaluateSend(base({ hourStart: night }), { now: night, rng, config: cfg });
  assert.equal(r.allow, false);
  assert.equal(r.reason, 'quiet_hours');
});

test('a brand-new number is capped at the safe-mode daily cap, not the ceiling', () => {
  const s = base({ linkedAt: noon }); // age 0 days → safe mode
  assert.equal(dailyAllowance(s, noon, cfg), cfg.safeModeDailyCap);
});

test('enforces the daily cap', () => {
  const s = base({ linkedAt: noon, dailyCount: cfg.warmupStart }); // new number at its cap
  const r = evaluateSend(s, { now: noon, rng, config: cfg });
  assert.equal(r.allow, false);
  assert.equal(r.reason, 'daily_cap');
});

test('resets the daily window on a new date', () => {
  const s = base({ dailyYmd: '2026-07-05', dailyCount: 999 });
  const r = evaluateSend(s, { now: noon, rng, config: cfg });
  assert.equal(r.allow, true);
  assert.equal(r.nextState.dailyCount, 1);
  assert.equal(r.nextState.dailyYmd, '2026-07-06');
});

test('blocks when health is below the floor (cooling)', () => {
  const r = evaluateSend(base({ healthScore: 10 }), { now: noon, rng, config: cfg });
  assert.equal(r.reason, 'cooling');
});
