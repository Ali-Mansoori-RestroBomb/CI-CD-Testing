import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveIntake, deriveIntake, ALLOWED_INTAKE } from './intake.js';

describe('deriveIntake', () => {
  it('counter → self_qr', () => assert.equal(deriveIntake({ isCounter: true, isDelivery: false }), 'self_qr'));
  it('dine-in → qr_dinein', () => assert.equal(deriveIntake({ isCounter: false, isDelivery: false }), 'qr_dinein'));
  it('delivery → online', () => assert.equal(deriveIntake({ isCounter: false, isDelivery: true }), 'online'));
});

describe('resolveIntake', () => {
  it('honors a valid body intake', () => {
    assert.equal(resolveIntake('self_qr', { isCounter: true, isDelivery: false }), 'self_qr');
    assert.equal(resolveIntake('kiosk', { isCounter: true, isDelivery: false }), 'kiosk');
  });
  it('falls back to the derived default for counter when intake is missing/invalid', () => {
    assert.equal(resolveIntake(undefined, { isCounter: true, isDelivery: false }), 'self_qr');
    assert.equal(resolveIntake('nonsense', { isCounter: true, isDelivery: false }), 'self_qr');
  });
  it('falls back to qr_dinein for a dine-in order with no intake', () => {
    assert.equal(resolveIntake(null, { isCounter: false, isDelivery: false }), 'qr_dinein');
  });
  it('exposes the enum as the single source of truth', () => {
    assert.deepEqual(ALLOWED_INTAKE, ['pos', 'self_qr', 'kiosk', 'qr_dinein', 'online']);
  });
});
