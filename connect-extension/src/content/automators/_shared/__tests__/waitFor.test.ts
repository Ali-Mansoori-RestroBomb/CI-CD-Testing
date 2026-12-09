import { test, expect } from 'vitest';
import { waitForElement, sleep, jitter } from '../waitFor';

test('waitForElement resolves when the element appears', async () => {
  setTimeout(() => {
    const el = document.createElement('button');
    el.setAttribute('data-test-id', 'export-btn');
    document.body.appendChild(el);
  }, 30);
  const found = await waitForElement('[data-test-id="export-btn"]', 1000);
  expect(found).not.toBeNull();
});

test('waitForElement returns null after timeout', async () => {
  const found = await waitForElement('[data-test-id="never"]', 100);
  expect(found).toBeNull();
});

test('jitter returns a number within range', () => {
  const v = jitter(100, 200);
  expect(v).toBeGreaterThanOrEqual(100);
  expect(v).toBeLessThanOrEqual(200);
});

test('sleep resolves', async () => {
  await expect(sleep(10)).resolves.toBeUndefined();
});
