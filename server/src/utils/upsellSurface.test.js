import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upsellOn } from './upsellSurface.js';

const r = (upsell, extra = {}) => ({ plan: { tier: 'enterprise', isActive: true }, settings: { upsell, ...extra } });

test('main switch off = off everywhere, whatever the places say', () => {
  const x = r({ enabled: false, surfaces: { pwa: true, kiosk: true, fastPos: true, flashPos: true } });
  for (const s of ['pwa', 'kiosk', 'fastPos', 'flashPos', undefined]) assert.equal(upsellOn(x, s), false, s);
});

test('main on: each place follows its own switch, unset = on', () => {
  const x = r({ enabled: true, surfaces: { pwa: false, flashPos: false } });
  assert.equal(upsellOn(x, 'pwa'), false);
  assert.equal(upsellOn(x, 'flashPos'), false);
  assert.equal(upsellOn(x, 'kiosk'), true);
  assert.equal(upsellOn(x, 'fastPos'), true);
  assert.equal(upsellOn(r({ enabled: true }), 'pwa'), true);
});

test('a plan without upsell, or an owner opt-out, is off', () => {
  assert.equal(upsellOn({ plan: { tier: 'starter' }, settings: { upsell: { enabled: true } } }, 'pwa'), false);
  assert.equal(upsellOn(r({ enabled: true }, { smartFeatures: { upsell: false } }), 'pwa'), false);
});
