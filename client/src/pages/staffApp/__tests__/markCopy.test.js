import { describe, test, expect } from 'vitest';
import { refusalCopy } from '../markCopy.js';

describe('refusalCopy', () => {
  test('low_accuracy asks for precise location', () => {
    expect(refusalCopy({ accepted: false, verdict: 'low_accuracy' })).toBe('Turn on precise location and try again');
  });
  test('an accepted mark has no copy', () => {
    expect(refusalCopy({ accepted: true, verdict: 'ok' })).toBeNull();
  });
});
