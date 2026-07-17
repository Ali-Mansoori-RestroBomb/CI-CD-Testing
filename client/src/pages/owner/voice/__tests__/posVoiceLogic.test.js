// client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { isAffirmative, isNegative, resolveAddAction, variantFromSpeech, detectWake, numberFromSpeech, isVariantQuestion } from '../posVoiceLogic.js';

const MENU = [
  { _id: 'm3', name: 'Masala Chai' },
  { _id: 'm4', name: 'Veg Pizza', priceVariants: [{ key: 'reg', label: 'Regular', price: 100 }] },
];

describe('confirm words', () => {
  it('affirmatives', () => { for (const t of ['haan', 'haan ji', 'yes', 'confirm', 'theek hai', 'kar do']) assert.equal(isAffirmative(t), true, t); });
  it('negatives', () => { for (const t of ['nahi', 'no', 'cancel', 'ruko', 'rehne do']) assert.equal(isNegative(t), true, t); });
  it('neither for an item phrase', () => { assert.equal(isAffirmative('do cutting'), false); assert.equal(isNegative('do cutting'), false); });
});

describe('resolveAddAction', () => {
  it('add_line without variants → add', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm3', qty: 2 });
    assert.equal(r.kind, 'add'); assert.equal(r.item._id, 'm3'); assert.equal(r.qty, 2);
  });
  it('add_line WITH variants → variant (needs a tap)', () => {
    const r = resolveAddAction(MENU, { action: 'add_line', itemId: 'm4', qty: 1 });
    assert.equal(r.kind, 'variant'); assert.equal(r.item._id, 'm4');
  });
  it('clarify → clarify with candidates', () => {
    const r = resolveAddAction(MENU, { action: 'clarify', reason: 'ambiguous_item', candidates: [{ itemId: 'm3', name: 'Masala Chai' }] });
    assert.equal(r.kind, 'clarify'); assert.equal(r.candidates.length, 1);
  });
  it('unknown itemId → miss', () => {
    assert.equal(resolveAddAction(MENU, { action: 'add_line', itemId: 'zzz', qty: 1 }).kind, 'miss');
  });
});

describe('variantFromSpeech (phonetic)', () => {
  const OMELETTE = { priceVariants: [{ key: 'h', label: 'Half', price: 60 }, { key: 'f', label: 'Full', price: 120 }] };
  it('literal + verby answers', () => {
    assert.equal(variantFromSpeech(OMELETTE, 'full kar do').key, 'f');
    assert.equal(variantFromSpeech(OMELETTE, 'half').key, 'h');
  });
  it('STT drift: "Fool kar do." / "Phul" still mean Full', () => {
    assert.equal(variantFromSpeech(OMELETTE, 'Fool kar do.').key, 'f');
    assert.equal(variantFromSpeech(OMELETTE, 'phul').key, 'f');
  });
  it('Hindi portion words: aadha -> Half, pura -> Full', () => {
    assert.equal(variantFromSpeech(OMELETTE, 'aadha kar do').key, 'h');
    assert.equal(variantFromSpeech(OMELETTE, 'pura').key, 'f');
  });
  it('no match -> null (re-prompt, never guess)', () => {
    assert.equal(variantFromSpeech(OMELETTE, 'kya bola'), null);
  });
});

describe('detectWake ("chotu" gate)', () => {
  it('wake word up front → wake + command remainder', () => {
    const r = detectWake('Chotu, table 4 ka order le');
    assert.equal(r.wake, true);
    assert.equal(r.rest, 'table 4 ka order le');
  });
  it('STT spellings all fold to the same wake', () => {
    for (const t of ['chhotu do chai', 'chotoo do chai', 'chottu do chai', 'choto do chai']) {
      assert.equal(detectWake(t).wake, true, t);
    }
  });
  it('bare "chotu" → wake with empty rest (page answers "haan boliye")', () => {
    const r = detectWake('Chotu.');
    assert.equal(r.wake, true);
    assert.equal(r.rest, '');
  });
  it('plain speech does NOT wake', () => {
    assert.equal(detectWake('do cutting aur ek samosa').wake, false);
    assert.equal(detectWake('bhaiya bill de do').wake, false);
  });
  it('mid-sentence mention (past the first 3 tokens) does NOT wake — ambient chatter', () => {
    assert.equal(detectWake('woh bola ki uska chotu bhai aayega').wake, false);
  });
  it('after a leading filler ("haan chotu punch karo") still wakes', () => {
    assert.equal(detectWake('haan chotu punch karo').wake, true);
  });
});

describe('isVariantQuestion (asking back while the picker is armed)', () => {
  it('questions about variants are recognized', () => {
    for (const t of ['Kaun se kaun se variant hai?', 'kya variant hai', 'kya options hai', 'which one', 'variants batao']) {
      assert.equal(isVariantQuestion(t), true, t);
    }
  });
  it('plain answers are NOT questions', () => {
    for (const t of ['full kar do', 'half', 'aadha', 'nahi rehne do']) {
      assert.equal(isVariantQuestion(t), false, t);
    }
  });
});

describe('numberFromSpeech (bare table number on the grid)', () => {
  it('whole-utterance number words and digits', () => {
    assert.equal(numberFromSpeech('Chaar.'), 4);
    assert.equal(numberFromSpeech('4'), 4);
    assert.equal(numberFromSpeech('das'), 10);
    assert.equal(numberFromSpeech('table chaar'), 4);
  });
  it('never fishes numbers out of longer speech', () => {
    assert.equal(numberFromSpeech('do cutting aur ek samosa'), null);
    assert.equal(numberFromSpeech('table 4 pe order lo'), null);
    assert.equal(numberFromSpeech('kya bola'), null);
  });
});
