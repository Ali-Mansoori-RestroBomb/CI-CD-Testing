import { vi, test, expect } from 'vitest';
import { captureViaFetch, isAllowedPetpoojaUrl } from '../capture';

test('isAllowedPetpoojaUrl accepts petpooja domains only', () => {
  expect(isAllowedPetpoojaUrl('https://app.petpooja.com/export/123.csv')).toBe(true);
  expect(isAllowedPetpoojaUrl('https://evil.com/x.csv')).toBe(false);
  expect(isAllowedPetpoojaUrl('https://petpooja.com.evil.com/x')).toBe(false);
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
