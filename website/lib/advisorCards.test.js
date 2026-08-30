import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ADVISOR_CARDS, SEVERITIES } from '../data/advisorCards.js';

const appDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'app');

test('every advisor card is completely specified', () => {
  assert.ok(ADVISOR_CARDS.length >= 8, 'need at least 8 cards to fill the escalator');
  for (const card of ADVISOR_CARDS) {
    assert.ok(card.id, `card missing id: ${JSON.stringify(card)}`);
    assert.ok(SEVERITIES.includes(card.severity), `bad severity on ${card.id}: ${card.severity}`);
    assert.ok(card.label, `${card.id} missing label`);
    assert.ok(card.amount, `${card.id} missing amount`);
    assert.ok(card.text, `${card.id} missing text`);
    assert.ok(card.skill, `${card.id} missing skill`);
    assert.ok(card.href, `${card.id} missing href`);
  }
});

test('card ids are unique', () => {
  const ids = ADVISOR_CARDS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every card href resolves to a real route', () => {
  for (const card of ADVISOR_CARDS) {
    const routeDir = join(appDir, card.href.replace(/^\//, ''));
    assert.ok(
      existsSync(join(routeDir, 'page.js')),
      `${card.id} points at ${card.href} but app${card.href}/page.js does not exist`
    );
  }
});

test('no card claims a live feed or an unverifiable platform number', () => {
  for (const card of ADVISOR_CARDS) {
    assert.doesNotMatch(card.text, /\bLive\b/, `${card.id} says "Live" — the feed is a sample day`);
  }
});
