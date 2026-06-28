import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommand } from '../commandGrammar.js';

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
