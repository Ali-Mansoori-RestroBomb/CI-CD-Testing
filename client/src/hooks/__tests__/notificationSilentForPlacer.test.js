// Silent for the ID that punched, loud for everyone else (#2, Bestie Toastie).
//
// Several staff IDs sign in on separate devices against one restaurant. When one
// of them punches an order, every session gets the alert — including the person
// who just pressed the button, who does not need a beep telling them what they
// just did. Meanwhile the kitchen display DOES need the beep.
//
// The rule is therefore: the notification still appears visually everywhere, but
// the tone is suppressed on the session whose user placed it.

import { describe, it, expect } from 'vitest';
import { shouldPlayAlertTone } from '../notificationAlert.js';

const CONFIG = { enabled: true, sound: true };

describe('shouldPlayAlertTone', () => {
  it('stays silent for the ID that placed the order', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'staff-1' } };
    expect(shouldPlayAlertTone(doc, { userId: 'staff-1', typeConfig: CONFIG })).toBe(false);
  });

  it('beeps on every other ID', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'staff-1' } };
    expect(shouldPlayAlertTone(doc, { userId: 'kitchen-display', typeConfig: CONFIG })).toBe(true);
  });

  it('beeps when nobody is attributed — an unattributed order must not go silent everywhere', () => {
    // A customer PWA order has no placing staff. Falling silent for all would be
    // worse than a redundant beep for one person.
    const doc = { type: 'pwa_order', meta: {} };
    expect(shouldPlayAlertTone(doc, { userId: 'staff-1', typeConfig: CONFIG })).toBe(true);
  });

  it('beeps when the session has no user id yet', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'staff-1' } };
    expect(shouldPlayAlertTone(doc, { userId: null, typeConfig: CONFIG })).toBe(true);
  });

  it('compares ids as strings, since one side is a Mongo ObjectId', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 68123 } };
    expect(shouldPlayAlertTone(doc, { userId: '68123', typeConfig: CONFIG })).toBe(false);
  });

  it('still respects a global mute', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'other' } };
    expect(shouldPlayAlertTone(doc, { userId: 'me', typeConfig: CONFIG, muteAll: true })).toBe(false);
  });

  it('still respects the per-type sound:false setting', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'other' } };
    expect(shouldPlayAlertTone(doc, { userId: 'me', typeConfig: { enabled: true, sound: false } })).toBe(false);
  });

  it('still respects the device mute toggle', () => {
    const doc = { type: 'order_punched', meta: { placedByUserId: 'other' } };
    expect(shouldPlayAlertTone(doc, { userId: 'me', typeConfig: CONFIG, deviceMuted: true })).toBe(false);
  });

  it('defaults to beeping when no per-type config exists', () => {
    const doc = { type: 'bill_asked', meta: {} };
    expect(shouldPlayAlertTone(doc, { userId: 'me' })).toBe(true);
  });
});
