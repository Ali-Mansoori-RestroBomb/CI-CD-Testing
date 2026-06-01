import { vi, test, expect } from 'vitest';
import { captureViaFetch, isAllowedPetpoojaUrl } from '../capture';

test('isAllowedPetpoojaUrl accepts petpooja domains only', () => {
  expect(isAllowedPetpoojaUrl('https://app.petpooja.com/export/123.csv')).toBe(true);
  expect(isAllowedPetpoojaUrl('https://petpooja.com/x')).toBe(true);
  expect(isAllowedPetpoojaUrl('https://evil.com/x.csv')).toBe(false);
  expect(isAllowedPetpoojaUrl('https://petpooja.com.evil.com/x')).toBe(false);
});

test('isAllowedPetpoojaUrl rejects look-alike / homograph domains', () => {
  // suffix look-alike — no separating dot before petpooja.com
  expect(isAllowedPetpoojaUrl('https://evilpetpooja.com/x.csv')).toBe(false);
  // brand in path/query of an attacker domain
  expect(isAllowedPetpoojaUrl('https://evil.com/?x=petpooja.com')).toBe(false);
  expect(isAllowedPetpoojaUrl('https://evil.com/petpooja.com/x')).toBe(false);
  // http (not https) rejected
  expect(isAllowedPetpoojaUrl('http://app.petpooja.com/x')).toBe(false);
  // brand as a subdomain of an attacker domain
  expect(isAllowedPetpoojaUrl('https://petpooja.com.attacker.io/x')).toBe(false);
});

test('captureViaFetch rejects a cross-origin URL', async () => {
  await expect(captureViaFetch('https://evil.com/x.csv', 'orders')).rejects.toThrow(/cross_origin/);
});

test('captureViaFetch returns a base64 envelope for an allowed URL', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    headers: { get: (h: string) => (h === 'content-type' ? 'text/csv' : null) },
    arrayBuffer: async () => new TextEncoder().encode('a,b\n1,2').buffer,
  }));
  const env = await captureViaFetch('https://app.petpooja.com/export/o.csv', 'orders');
  expect(env.entity).toBe('orders');
  expect(env.mime).toBe('text/csv');
  expect(atob(env.bytesBase64)).toBe('a,b\n1,2');
});
