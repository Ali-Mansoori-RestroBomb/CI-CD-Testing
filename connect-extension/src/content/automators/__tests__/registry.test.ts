import { test, expect } from 'vitest';
import { resolveAutomator } from '../registry';

test('resolves petpooja for a petpooja.com host', async () => {
  const factory = resolveAutomator('app.petpooja.com');
  expect(factory).not.toBeNull();
});

test('returns null for an unknown host', () => {
  expect(resolveAutomator('example.com')).toBeNull();
});

test('resolves the bare petpooja.com apex host', () => {
  expect(resolveAutomator('petpooja.com')).not.toBeNull();
});

test('does not resolve a look-alike host (suffix without separating dot)', () => {
  // endsWith('.petpooja.com') must not match evilpetpooja.com
  expect(resolveAutomator('evilpetpooja.com')).toBeNull();
  // brand as a subdomain of an attacker domain
  expect(resolveAutomator('petpooja.com.attacker.io')).toBeNull();
});
