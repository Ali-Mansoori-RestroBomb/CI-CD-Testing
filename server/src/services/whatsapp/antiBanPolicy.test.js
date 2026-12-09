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

test('blocks during quiet hours (23:00 UTC is 04:30 IST, still quiet)', () => {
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

// Quiet hours are India time. 2026-10-27 23:00 IST = 17:30Z.
const ist = (h, m = 0) => Date.UTC(2026, 9, 27, h, m) - 330 * 60000;

test('quiet hours read IST: 23:00 and 07:59 are quiet, 08:00 and 21:59 are open', () => {
  const at = (now) => evaluateSend(base({ hourStart: now }), { now, rng, config: cfg });
  assert.equal(at(ist(23)).reason, 'quiet_hours');
  assert.equal(at(ist(7, 59)).reason, 'quiet_hours');
  assert.equal(at(ist(8)).allow, true);
  assert.equal(at(ist(21, 59)).allow, true);
});

test('a config without quietTz keeps reading UTC', () => {
  const { quietTz, ...noTz } = cfg;
  const night = Date.UTC(2026, 6, 6, 23, 0, 0);
  assert.equal(evaluateSend(base({ hourStart: night }), { now: night, rng, config: noTz }).reason, 'quiet_hours');
  // 12:00 UTC is open in UTC, and 17:30 IST is open too, so use 05:00 UTC = 10:30 IST to tell them apart
  const fiveUtc = Date.UTC(2026, 6, 6, 5, 0, 0);
  assert.equal(evaluateSend(base({ hourStart: fiveUtc }), { now: fiveUtc, rng, config: noTz }).reason, 'quiet_hours');
  assert.equal(evaluateSend(base({ hourStart: fiveUtc }), { now: fiveUtc, rng, config: cfg }).allow, true);
});

test('ignoreQuietHours lets a 23:00 IST send through, and only that check', () => {
  const now = ist(23);
  const o = { now, rng, config: cfg, ignoreQuietHours: true };
  assert.equal(evaluateSend(base({ hourStart: now }), o).allow, true);
  assert.equal(evaluateSend(base({ hourStart: now }), { now, rng, config: cfg }).reason, 'quiet_hours');
  assert.equal(evaluateSend(base({ hourStart: now, healthScore: 10 }), o).reason, 'cooling');
  assert.equal(evaluateSend(base({ hourStart: now, status: 'paused' }), o).reason, 'paused');
  const capped = base({ hourStart: now, dailyYmd: '2026-10-27', dailyCount: 999 });
  assert.equal(evaluateSend(capped, o).reason, 'daily_cap');
  assert.equal(evaluateSend(base({ hourStart: now, hourlyCount: cfg.hourlyCap }), o).reason, 'hourly_cap');
  assert.equal(evaluateSend(base({ hourStart: now }), o).delayMs, cfg.minGapMs + 0.5 * (cfg.maxGapMs - cfg.minGapMs));
});
