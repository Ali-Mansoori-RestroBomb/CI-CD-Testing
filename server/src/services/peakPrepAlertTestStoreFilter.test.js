/**
 * runPeakPrepWhatsAppTick — third instance of the same bug class found while
 * investigating a client report: no isTestStore exclusion, so a QSR test
 * store on an active plan with a phone on file (kept that way to test crons
 * like this one) would get the real "busiest hour" WhatsApp like a paying
 * customer.
 *
 * This function has real Order-aggregation/hour-alignment logic that would
 * need a much larger fixture to exercise end-to-end (it has no prior test
 * coverage at all); this pins the one thing the fix actually changed — the
 * restaurant query — by capturing the filter Restaurant.find was called
 * with, rather than building a full integration harness for previously
 * untested code unrelated to this bug.
 */
import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';
import Restaurant from '../models/Restaurant.js';
import { runPeakPrepWhatsAppTick } from './peakPrepAlert.service.js';

describe('runPeakPrepWhatsAppTick', () => {
  test('excludes test stores from the restaurant query', async () => {
    const spy = mock.method(Restaurant, 'find', () => ({ select: () => ({ lean: async () => [] }) }));
    try {
      await runPeakPrepWhatsAppTick();
      assert.equal(spy.mock.callCount(), 1);
      const filter = spy.mock.calls[0].arguments[0];
      assert.deepEqual(filter.isTestStore, { $ne: true });
    } finally {
      spy.mock.restore();
    }
  });
});
