import { describe, it, expect } from 'vitest';
import { experienceLabel } from '../SelfOrderQrCard.jsx';

describe('experienceLabel', () => {
  it('maps values', () => {
    expect(experienceLabel('kiosk')).toBe('Kiosk-style');
    expect(experienceLabel('standard')).toBe('Standard menu');
    expect(experienceLabel(undefined)).toBe('Standard menu');
  });
});
