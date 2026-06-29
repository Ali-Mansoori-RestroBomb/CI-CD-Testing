/**
 * notificationDefaults — unit tests (pure, no I/O).
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *     node --test src/utils/notificationDefaults.test.js
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { NOTIFICATION_DEFAULTS, mergeNotificationSettings } from './notificationDefaults.js';

const EXPECTED_TYPES = ['pwa_order', 'order_punched', 'bill_asked', 'waiter_call', 'low_stock', 'expiring_stock'];

describe('mergeNotificationSettings', () => {
  it('returns all 6 types when stored is empty', () => {
    const result = mergeNotificationSettings({});
    assert.equal(result.muteAll, false, 'muteAll defaults to false');
    assert.deepEqual(Object.keys(result.types).sort(), EXPECTED_TYPES.slice().sort());
    for (const key of EXPECTED_TYPES) {
      const def = NOTIFICATION_DEFAULTS[key];
      const out = result.types[key];
      assert.equal(out.enabled, def.enabled, `${key}.enabled`);
      assert.equal(out.sound, def.sound, `${key}.sound`);
      assert.equal(out.volume, def.volume, `${key}.volume`);
      assert.equal(out.tone, def.tone, `${key}.tone`);
      assert.equal(out.reAlertMinutes, def.reAlertMinutes, `${key}.reAlertMinutes`);
    }
  });

  it('merges stored overrides without clobbering other defaults', () => {
    const result = mergeNotificationSettings({
      muteAll: true,
      types: { bill_asked: { sound: false } },
    });
    assert.equal(result.muteAll, true, 'muteAll should be true');
    // bill_asked: sound overridden to false, enabled still default true
    assert.equal(result.types.bill_asked.sound, false, 'bill_asked.sound overridden');
    assert.equal(result.types.bill_asked.enabled, true, 'bill_asked.enabled still default true');
    // other types untouched
    assert.equal(result.types.pwa_order.sound, NOTIFICATION_DEFAULTS.pwa_order.sound, 'pwa_order.sound untouched');
    assert.equal(result.types.waiter_call.tone, NOTIFICATION_DEFAULTS.waiter_call.tone, 'waiter_call.tone untouched');
  });

  it('handles undefined stored gracefully', () => {
    const result = mergeNotificationSettings(undefined);
    assert.equal(result.muteAll, false);
    assert.equal(Object.keys(result.types).length, 6);
  });
});
