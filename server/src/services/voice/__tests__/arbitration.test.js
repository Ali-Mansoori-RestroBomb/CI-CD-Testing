import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createArbitrationRegistry } from '../arbitration.js';

const R = 'r1', D = 'dev1';

test('first acquire on a device succeeds and owns it', () => {
  const reg = createArbitrationRegistry();
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
  assert.equal(reg.isOwner({ restaurantId: R, deviceId: D, surface: 'floor' }), true);
});

test('a second surface cannot acquire the same device while held', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  const r = reg.acquire({ restaurantId: R, deviceId: D, surface: 'kitchen' });
  assert.equal(r.ok, false);
  assert.equal(r.heldBy, 'floor');
});

test('release frees the device for another surface', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.deepEqual(reg.release({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'kitchen' }), { ok: true });
});

test('a non-owner surface cannot release the device', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.equal(reg.release({ restaurantId: R, deviceId: D, surface: 'kitchen' }).ok, false);
});

test('re-acquire by the same surface is idempotent', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' }), { ok: true });
});

test('different devices never contend', () => {
  const reg = createArbitrationRegistry();
  reg.acquire({ restaurantId: R, deviceId: 'devA', surface: 'floor' });
  assert.deepEqual(reg.acquire({ restaurantId: R, deviceId: 'devB', surface: 'kitchen' }), { ok: true });
});

test('currentOwner reports the holding surface or null', () => {
  const reg = createArbitrationRegistry();
  assert.equal(reg.currentOwner({ restaurantId: R, deviceId: D }), null);
  reg.acquire({ restaurantId: R, deviceId: D, surface: 'floor' });
  assert.equal(reg.currentOwner({ restaurantId: R, deviceId: D }), 'floor');
});
