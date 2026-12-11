import { describe, it, expect } from 'vitest';
import { printableVariant } from '../printableVariant.js';

/**
 * Mirrors server/src/services/printableVariant.test.js. If that file's rules
 * change, change these with them — the two implementations exist so the agent
 * path and the browser-print path render a bill identically.
 */
describe('printableVariant (browser print)', () => {
  it('drops the AC zone label', () => {
    expect(printableVariant({ variantKey: 'ac', variantLabel: 'AC' })).toBe('');
  });

  it('drops the non-AC zone label', () => {
    expect(printableVariant({ variantKey: 'non_ac', variantLabel: 'Non-AC' })).toBe('');
  });

  it('keeps a real size', () => {
    expect(printableVariant({ variantKey: 'large', variantLabel: 'Large' })).toBe('Large');
    expect(printableVariant({ variantKey: 'half', variantLabel: 'Half' })).toBe('Half');
  });

  it('a size LABELLED AC still prints — the key decides, not the text', () => {
    expect(printableVariant({ variantKey: 'large', variantLabel: 'AC' })).toBe('AC');
  });

  it('matches zone keys whatever their case', () => {
    expect(printableVariant({ variantKey: 'AC', variantLabel: 'AC' })).toBe('');
    expect(printableVariant({ variantKey: 'Non_AC', variantLabel: 'Non-AC' })).toBe('');
  });

  it('a line with no variant prints nothing extra', () => {
    expect(printableVariant({ name: 'Chai' })).toBe('');
    expect(printableVariant(null)).toBe('');
  });
});
