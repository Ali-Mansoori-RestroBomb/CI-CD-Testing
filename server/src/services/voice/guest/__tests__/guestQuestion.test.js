import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseGuestQuestion } from '../guestQuestion.js';

const kinds = (t) => parseGuestQuestion(t);

describe('F6 — what did the guest ask?', () => {
  it('Chotu\'s own whisper echoed back is not a guest question', () => {
    assert.deepEqual(kinds('Spicy mein Chicken 65 — suggest karo'), []);
  });
  it('the two questions from the operating model', () => {
    assert.deepEqual(kinds('aapke yahan pe spicy kya hai'), ['spicy']);
    assert.deepEqual(kinds('starter mein acha kya hai'), ['starter', 'special']);
  });

  it('Hinglish spellings', () => {
    for (const t of ['teekha kya hai', 'tikha kuch', 'mirchi wala kya hai', 'kuch hot hai kya']) {
      assert.deepEqual(kinds(t), ['spicy'], t);
    }
    for (const t of ['best kya hai', 'yahan ka famous kya hai', 'kya recommend karoge', 'achha kya hai', 'special kya hai']) {
      assert.deepEqual(kinds(t), ['special'], t);
    }
    assert.deepEqual(kinds('snacks mein kya hai'), ['starter']);
    assert.deepEqual(kinds('meetha kya hai'), ['dessert']);
    assert.deepEqual(kinds('dessert mein kya milega'), ['dessert']);
    assert.deepEqual(kinds('jain kya hai'), ['jain']);
    assert.deepEqual(kinds('vegetarian kya hai'), ['veg']);
    assert.deepEqual(kinds('shakahari kya hai'), ['veg']);
  });

  it('kinds combine', () => {
    assert.deepEqual(kinds('spicy veg starter'), ['spicy', 'starter', 'veg']);
  });

  it('"non veg" is not the veg kind', () => {
    assert.deepEqual(kinds('non veg kya hai'), []);
    assert.deepEqual(kinds('nonveg mein spicy kya hai'), ['spicy']);
    assert.deepEqual(kinds('non-veg starter'), ['starter']);
  });

  it('table talk is not a question for Chotu', () => {
    for (const t of ['haan ji do minute', 'paani milega', 'bill kitna hua', '', null, undefined]) {
      assert.deepEqual(kinds(t), [], String(t));
    }
  });

  it('punctuation and case do not matter', () => {
    assert.deepEqual(kinds('SPICY kya hai?!'), ['spicy']);
  });
});
