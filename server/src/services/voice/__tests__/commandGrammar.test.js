import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommand, parseAddItem } from '../commandGrammar.js';

describe('matchCommand (Hinglish kitchen commands)', () => {
  const cases = [
    ['ho gaya', 'done'],
    ['hogaya', 'done'],
    ['ban gaya', 'done'],
    ['Ho Gaya!', 'done'],
    ['done', 'done'],
    ['ready', 'done'],
    ['next', 'next'],
    ['agla', 'next'],
    ['next karo', 'next'],
    ['ruko', 'hold'],
    ['hold', 'hold'],
    ['rok do', 'hold'],
    ['skip karo', 'skip'],
    ['chhod do', 'skip'],
    ['phir se bolo', 'repeat'],
    ['repeat', 'repeat'],
  ];
  for (const [text, intent] of cases) {
    it(`"${text}" -> ${intent}`, () => {
      assert.equal(matchCommand(text).intent, intent);
    });
  }

  it('returns null for unrecognized speech', () => {
    assert.equal(matchCommand('kya scene hai bhai').intent, null);
  });

  it('does NOT mark done under negation (safety)', () => {
    assert.equal(matchCommand('not ready').intent, null);
    assert.equal(matchCommand('ready nahi').intent, null);
    assert.equal(matchCommand('abhi nahi hua').intent, null);
  });
  it('does NOT match complete inside incomplete (word boundary)', () => {
    assert.equal(matchCommand('order incomplete hai').intent, null);
  });
  it('returns null for empty/garbage', () => {
    assert.equal(matchCommand('').intent, null);
    assert.equal(matchCommand(null).intent, null);
  });
});

test('kitchen intent matches under kitchen surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'kitchen' }).intent, 'done');
});

test('kitchen intent does NOT match under floor surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'floor' }).intent, 'add_item');
});

test('floor fixed command matches under floor surface only', () => {
  assert.equal(matchCommand('total kitna hua', { surface: 'floor' }).intent, 'query_total');
  assert.equal(matchCommand('total kitna hua', { surface: 'kitchen' }).intent, null);
});

test('default surface is kitchen (back-compat with existing callers)', () => {
  assert.equal(matchCommand('ho gaya').intent, 'done');
});

test('parseAddItem extracts leading Hindi number word + item phrase', () => {
  assert.deepEqual(parseAddItem(['do', 'cappuccino']), { qty: 2, itemPhrase: 'cappuccino' });
});

test('parseAddItem defaults qty to 1 when no number word', () => {
  assert.deepEqual(parseAddItem(['veg', 'pizza']), { qty: 1, itemPhrase: 'veg pizza' });
});

test('parseAddItem handles digit quantities', () => {
  assert.deepEqual(parseAddItem(['3', 'samosa']), { qty: 3, itemPhrase: 'samosa' });
});

test('parseAddItem returns null on empty tokens', () => {
  assert.equal(parseAddItem([]), null);
});

test('add_item is the floor fallback when no fixed command matches', () => {
  const r = matchCommand('do cappuccino', { surface: 'floor' });
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 2);
  assert.equal(r.itemPhrase, 'cappuccino');
});

test('add_item does NOT fire on kitchen surface', () => {
  assert.equal(matchCommand('do cappuccino', { surface: 'kitchen' }).intent, null);
});
