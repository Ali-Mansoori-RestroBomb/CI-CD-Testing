import { describe, test, expect } from 'vitest';
import { canUseCms } from '../session.jsx';

// Mirrors server/src/services/cmsAccess.js — the two must agree.
describe('canUseCms', () => {
  test('content or content_publish admits', () => {
    expect(canUseCms({ role: 'support', permissions: ['content'] })).toBe(true);
    expect(canUseCms({ role: 'sales', permissions: ['content_publish'] })).toBe(true);
  });
  test('root is admitted by role, though its token omits the website permissions', () => {
    expect(canUseCms({ role: 'root', permissions: ['dashboard', 'leads'] })).toBe(true);
  });
  test('anyone else is not', () => {
    expect(canUseCms({ role: 'support', permissions: ['dashboard'] })).toBe(false);
    expect(canUseCms({ role: 'owner', restaurantId: 'r1' })).toBe(false);
    expect(canUseCms(null)).toBe(false);
  });
});
