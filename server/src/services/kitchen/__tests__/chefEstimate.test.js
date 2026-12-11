// server/src/services/kitchen/__tests__/chefEstimate.test.js
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CEILING_SEC, FLOOR_SEC, prepSecFor, estimateStartSec, estimateAskSec, startAskSec,
} from '../chefEstimate.js';

const T = 1_000_000;
const prep = new Map([['m20', 20], ['m5', 5], ['m1', 1], ['m0', 0]]);

describe('K2 — chef estimate', () => {
  it('prep time is the slowest known dish, in seconds', () => {
    assert.equal(prepSecFor({ itemIds: ['m5', 'm20'] }, prep), 1200);
  });

  it('no known dish → the 10-minute default', () => {
    assert.equal(prepSecFor({ itemIds: [] }, prep), 600);
    assert.equal(prepSecFor({}, prep), 600);
    assert.equal(prepSecFor({ itemIds: ['unknown', 'm0'] }, prep), 600);
  });

  it('time left on the in-progress dish has the elapsed time taken off', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    assert.equal(estimateStartSec({ inProgress, waitingAhead: [], prepMinById: prep, now: T + 60_000 }), 1140);
  });

  it('an in-progress dish past its prep time counts as nothing left, never negative', () => {
    const inProgress = { itemIds: ['m5'], startedAt: new Date(T) };
    assert.equal(estimateStartSec({ inProgress, waitingAhead: [], prepMinById: prep, now: T + 3_600_000 }), 0);
  });

  it('waiting dishes ahead are added in full', () => {
    const inProgress = { itemIds: ['m5'], startedAt: new Date(T) };
    const waitingAhead = [{ itemIds: ['m20'] }, { itemIds: [] }];
    assert.equal(estimateStartSec({ inProgress, waitingAhead, prepMinById: prep, now: T }), 300 + 1200 + 600);
  });

  it('no in-progress dish → start now', () => {
    assert.equal(estimateStartSec({ inProgress: null, waitingAhead: [], prepMinById: prep, now: T }), 0);
  });

  it('the ask comes after the dish itself is cooked', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    const self = { itemIds: ['m5'] };
    assert.equal(estimateAskSec({ self, inProgress, waitingAhead: [], prepMinById: prep, now: T + 60_000 }), 1140 + 300);
  });

  it('the backup estimate never stays silent past 30 minutes', () => {
    const inProgress = { itemIds: ['m20'], startedAt: new Date(T) };
    const waitingAhead = [{ itemIds: ['m20'] }, { itemIds: ['m20'] }];
    assert.equal(CEILING_SEC, 1800);
    assert.equal(estimateAskSec({ self: { itemIds: ['m20'] }, inProgress, waitingAhead, prepMinById: prep, now: T }), 1800);
  });

  it('once started, ask after the dish\'s own prep time, never sooner than 2 minutes', () => {
    assert.equal(FLOOR_SEC, 120);
    assert.equal(startAskSec({ itemIds: ['m5'] }, prep), 300);
    assert.equal(startAskSec({ itemIds: ['m1'] }, prep), 120);
    assert.equal(startAskSec({ itemIds: [] }, prep), 600);
  });

  it('a 60-minute dish is still asked about within the 30-minute ceiling', () => {
    assert.equal(startAskSec({ itemIds: ['m60'] }, new Map([['m60', 60]])), 1800);
  });
});
