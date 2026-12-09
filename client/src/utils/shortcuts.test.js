import { describe, it, expect } from 'vitest';
import { effectiveLetter, buildKeyMap, conflictFor } from './shortcuts.js';

const routes = ['/dashboard', '/orders', '/qsr-pos', '/menu'];

describe('shortcuts store', () => {
  it('effectiveLetter: default / override / cleared / unknown', () => {
    expect(effectiveLetter('/dashboard', {})).toBe('d');
    expect(effectiveLetter('/orders', { '/orders': 'x' })).toBe('x');
    expect(effectiveLetter('/dashboard', { '/dashboard': '' })).toBeNull();
    expect(effectiveLetter('/whatever', {})).toBeNull();
  });

  it('buildKeyMap: letter → route, first-come wins a clash', () => {
    const map = buildKeyMap(routes, {});
    expect(map.d).toBe('/dashboard');
    expect(map.p).toBe('/qsr-pos');
    const clash = buildKeyMap(routes, { '/orders': 'z', '/menu': 'z' });
    expect(clash.z).toBe('/orders'); // first route wins
  });

  it('conflictFor: detects a clash, ignores self, free letter ok', () => {
    expect(conflictFor('/menu', 'o', routes, {})).toBe('/orders');
    expect(conflictFor('/orders', 'o', routes, {})).toBeNull();
    expect(conflictFor('/menu', 'q', routes, {})).toBeNull();
  });
});
