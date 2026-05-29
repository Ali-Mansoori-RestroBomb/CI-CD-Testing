import { test, expect } from 'vitest';
import { resolveAutomator } from '../registry';

test('resolves petpooja for a petpooja.com host', async () => {
  const factory = resolveAutomator('app.petpooja.com');
  expect(factory).not.toBeNull();
});

test('returns null for an unknown host', () => {
  expect(resolveAutomator('example.com')).toBeNull();
});
