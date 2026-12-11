/**
 * The server stores allergen KEYS and nutrition fields; each app labels them.
 * Pin that both apps' copies are identical and name exactly the server's keys,
 * so an allergen an owner ticks always has a label in the customer app.
 *
 * Run: cd server && node --test src/utils/dishInfo.keys.test.js
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALLERGEN_KEYS, NUTRITION_FIELDS } from './dishInfo.js';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const pwa = readFileSync(`${repo}customer-pwa/src/utils/dishInfo.js`, 'utf8');
const dash = readFileSync(`${repo}client/src/components/menu/dishInfo.js`, 'utf8');

it('the two app copies are identical', () => assert.equal(dash, pwa));

it('the app labels exactly the server allergen keys', () => {
  const block = pwa.slice(pwa.indexOf('ALLERGEN_LABELS = {'), pwa.indexOf('};', pwa.indexOf('ALLERGEN_LABELS = {')));
  const keys = [...block.matchAll(/^ {2}([a-z]+): '/gm)].map((m) => m[1]);
  assert.deepEqual([...keys].sort(), [...ALLERGEN_KEYS].sort());
});

it('the app shows exactly the server nutrition fields', () => {
  const keys = [...pwa.matchAll(/\{ key: '([a-z]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...keys].sort(), Object.keys(NUTRITION_FIELDS).sort());
});
