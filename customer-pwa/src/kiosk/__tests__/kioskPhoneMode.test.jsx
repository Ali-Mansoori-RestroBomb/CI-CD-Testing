import { describe, it, expect } from 'vitest';
import { initialKioskStage, idleEnabled, showExitHotspot } from '../kioskMode.js';

// Contract: KioskApp must derive its start stage, idle-reset enablement, and
// exit-PIN hotspot presence from these helpers. Phone mode = no attract start,
// no idle wipe, no exit hotspot. (KioskApp itself is too hook-heavy to mount in
// a unit test; this pins the behavior it wires to, and the existing kiosk suite
// is the tablet-mode regression guard.)
describe('KioskApp phone-mode contract', () => {
  it('phone starts past attract', () => {
    expect(initialKioskStage('phone')).toBe('orderType');
  });
  it('phone never runs idle-reset', () => {
    expect(idleEnabled('phone', 'menu')).toBe(false);
    expect(idleEnabled('phone', 'cart')).toBe(false);
  });
  it('phone hides the exit hotspot', () => {
    expect(showExitHotspot('phone')).toBe(false);
  });
  it('tablet mode is unchanged', () => {
    expect(initialKioskStage('tablet')).toBe('attract');
    expect(idleEnabled('tablet', 'menu')).toBe(true);
    expect(showExitHotspot('tablet')).toBe(true);
  });
});
