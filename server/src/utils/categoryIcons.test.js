/**
 * The server validates icon KEYS; each app draws them. Pin that the two apps'
 * drawings and the server's list are the same set, and that the two app copies
 * are byte-identical, so an icon an owner picks in the dashboard always draws in
 * the customer app.
 *
 * Run: cd server && node --test src/utils/categoryIcons.test.js
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CATEGORY_ICON_KEYS } from './categoryIcons.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const pwa = readFileSync(`${repo}customer-pwa/src/components/menu/categoryIcons.jsx`, 'utf8');
const dash = readFileSync(`${repo}client/src/components/menu/categoryIcons.jsx`, 'utf8');
const drawn = (src) => {
  const body = src.slice(src.indexOf('const DRAWINGS = {'), src.indexOf('\n};', src.indexOf('const DRAWINGS = {')));
  return [...body.matchAll(/^ {2}([a-z]+): \(/gm)].map((m) => m[1]);
};

it('the customer app draws exactly the server key set', () => {
  assert.deepEqual([...drawn(pwa)].sort(), [...CATEGORY_ICON_KEYS].sort());
});

it('the dashboard copy is identical to the customer app copy', () => {
  assert.equal(dash, pwa);
});
