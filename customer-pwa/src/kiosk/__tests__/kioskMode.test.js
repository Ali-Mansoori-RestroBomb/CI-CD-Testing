import { describe, it, expect } from 'vitest';
import { resolveCounterExperience, initialKioskStage, idleEnabled, showExitHotspot, autoResetSecondsFor } from '../kioskMode.js';

describe('resolveCounterExperience', () => {
  it('kiosk when set', () => expect(resolveCounterExperience({ selfOrderExperience: 'kiosk' })).toBe('kiosk'));
  it('standard by default', () => {
    expect(resolveCounterExperience({})).toBe('standard');
    expect(resolveCounterExperience(null)).toBe('standard');
    expect(resolveCounterExperience({ selfOrderExperience: 'weird' })).toBe('standard');
  });
});

describe('kiosk mode gates', () => {
  it('initial stage', () => {
    expect(initialKioskStage('phone')).toBe('orderType');
    expect(initialKioskStage('tablet')).toBe('attract');
  });
  it('idle only on tablet past attract', () => {
    expect(idleEnabled('tablet', 'menu')).toBe(true);
    expect(idleEnabled('tablet', 'attract')).toBe(false);
    expect(idleEnabled('phone', 'menu')).toBe(false);
  });
  it('exit hotspot only on tablet', () => {
    expect(showExitHotspot('tablet')).toBe(true);
    expect(showExitHotspot('phone')).toBe(false);
  });
  it('auto-reset only on tablet (phone never auto-resets to attract)', () => {
    expect(autoResetSecondsFor('tablet', 15)).toBe(15);
    expect(autoResetSecondsFor('phone', 15)).toBeNull();
    expect(autoResetSecondsFor('phone', undefined)).toBeNull();
  });
});
