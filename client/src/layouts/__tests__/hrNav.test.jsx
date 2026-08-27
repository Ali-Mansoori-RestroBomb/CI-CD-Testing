import { describe, test, expect } from 'vitest';
import { MODULES } from '../../config/modules.js';

describe('client hr module mirror', () => {
  test('declares hr with a single segment, matching the server', () => {
    const hr = MODULES.find((m) => m.key === 'hr');
    expect(hr).toBeTruthy();
    expect(hr.segments.map((s) => s.key)).toEqual(['hr']);
  });
});
