import { vi, test, expect, beforeEach } from 'vitest';

const sent: unknown[] = [];
vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn((m: unknown) => { sent.push(m); return Promise.resolve({}); }) },
});

import { initContent } from '../petpoojaEntry';
import { MSG } from '../../shared/messages';

beforeEach(() => { sent.length = 0; document.body.innerHTML = ''; });

test('initContent mounts the chip on a petpooja-like page', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div><div data-test-id="user-menu"></div>';
  initContent('app.petpooja.com');
  expect(document.getElementById('restrobomb-connect-chip-host')).not.toBeNull();
});

test('initContent does nothing on an unknown host', () => {
  initContent('example.com');
  expect(document.getElementById('restrobomb-connect-chip-host')).toBeNull();
});

test('focus event sends POS_TAB_FOCUSED to the worker', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div>';
  initContent('app.petpooja.com');
  window.dispatchEvent(new Event('focus'));
  expect(sent.some((m) => (m as { type?: string }).type === MSG.POS_TAB_FOCUSED)).toBe(true);
});

test('clicking the chip sends SYNC_NOW', () => {
  document.body.innerHTML = '<div data-test-id="reports-export-area"></div>';
  initContent('app.petpooja.com');
  const host = document.getElementById('restrobomb-connect-chip-host')!;
  host.shadowRoot!.querySelector('button')!.dispatchEvent(new Event('click'));
  expect(sent.some((m) => (m as { type?: string }).type === MSG.SYNC_NOW)).toBe(true);
});
