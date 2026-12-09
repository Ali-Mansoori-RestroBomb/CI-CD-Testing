import { test, expect, beforeEach } from 'vitest';
import { mountChip, unmountChip } from '../chip';

beforeEach(() => { document.body.innerHTML = ''; unmountChip(); });

test('mountChip attaches a shadow host as a body sibling, not inside POS DOM', () => {
  const posRoot = document.createElement('div');
  posRoot.id = 'pos-app';
  document.body.appendChild(posRoot);

  mountChip({ onClick: () => {} });

  const host = document.getElementById('restrobomb-connect-chip-host');
  expect(host).not.toBeNull();
  expect(host?.shadowRoot).not.toBeNull();
  expect(posRoot.contains(host)).toBe(false);
});

test('chip badge count renders inside the shadow root', () => {
  mountChip({ onClick: () => {}, badge: 3 });
  const host = document.getElementById('restrobomb-connect-chip-host')!;
  expect(host.shadowRoot!.textContent).toContain('3');
});

test('unmountChip removes the host', () => {
  mountChip({ onClick: () => {} });
  unmountChip();
  expect(document.getElementById('restrobomb-connect-chip-host')).toBeNull();
});

test('clicking the chip fires onClick', () => {
  let clicked = false;
  mountChip({ onClick: () => { clicked = true; } });
  const host = document.getElementById('restrobomb-connect-chip-host')!;
  const btn = host.shadowRoot!.querySelector('button')!;
  btn.dispatchEvent(new Event('click'));
  expect(clicked).toBe(true);
});
