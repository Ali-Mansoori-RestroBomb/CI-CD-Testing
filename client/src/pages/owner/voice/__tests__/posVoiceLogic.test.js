// client/src/pages/owner/voice/__tests__/posVoiceLogic.test.js
import { describe, it, expect } from 'vitest';
import assert from 'node:assert/strict';
import { isAffirmative, isNegative, resolveAddAction, variantFromSpeech, detectWake, numberFromSpeech, isVariantQuestion } from '../posVoiceLogic.js';
import { parsePaymentMethod, settleTurn, resolveOfferFromSpeech, resolveCartLineByPhrase } from '../posVoiceLogic.js';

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

describe('detectWake — "suno chotu" phrase (B.wake)', () => {
  it('strips the whole leading wake run, leaving only the command', () => {
    const r = detectWake('Suno Chotu, table 4 ka order le');
    assert.equal(r.wake, true);
    assert.equal(r.rest, 'table 4 ka order le');
  });
  it('bare "Suno Chotu" wakes with empty rest', () => {
    const r = detectWake('Suno Chotu.');
    assert.equal(r.wake, true);
    assert.equal(r.rest, '');
  });
  it('still supports bare "chotu" (back-compat)', () => {
    assert.equal(detectWake('chotu do chai').wake, true);
    assert.equal(detectWake('chotu do chai').rest, 'do chai');
  });
  it('plain speech does NOT wake', () => {
    assert.equal(detectWake('do cutting aur ek samosa').wake, false);
  });
  it('"suno" alone is a wake token (STT dropped "chotu")', () => {
    const r = detectWake('suno table 4 ka order le');
    assert.equal(r.wake, true);
    assert.equal(r.rest, 'table 4 ka order le');
  });
  it('strips a swapped/repeated wake run ("chotu suno table 4")', () => {
    assert.equal(detectWake('chotu suno table 4').rest, 'table 4');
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

describe('parsePaymentMethod', () => {
  it('maps Hinglish + wallets to canonical methods', () => {
    assert.equal(parsePaymentMethod('cash'), 'cash');
    assert.equal(parsePaymentMethod('nakad se'), 'cash');
    assert.equal(parsePaymentMethod('gpay kar do'), 'upi');
    assert.equal(parsePaymentMethod('phonepe'), 'upi');
    assert.equal(parsePaymentMethod('card pe'), 'card');
  });
  it('returns null when no method is present', () => {
    assert.equal(parsePaymentMethod('haan theek hai'), null);
  });
});

describe('settleTurn (armed settle state machine)', () => {
  it('entry with a method → jumps to confirm', () => {
    const r = settleTurn(null, 'settle karo', { total: 340, methodFromAction: 'cash' });
    assert.equal(r.state.step, 'confirm');
    assert.equal(r.state.method, 'cash');
    assert.match(r.say, /settle kar doon/i);
  });
  it('entry with no method → asks for method', () => {
    const r = settleTurn(null, 'settle karo', { total: 340 });
    assert.equal(r.state.step, 'method');
    assert.match(r.say, /cash.*upi.*card/i);
  });
  it('method step parses the spoken method → confirm', () => {
    const r = settleTurn({ step: 'method', tries: 0 }, 'UPI', { total: 340 });
    assert.equal(r.state.step, 'confirm');
    assert.equal(r.state.method, 'upi');
  });
  it('confirm + haan → fires settle and disarms', () => {
    const r = settleTurn({ step: 'confirm', method: 'cash', tries: 0 }, 'haan', { total: 340 });
    assert.deepEqual(r.settle, { paymentMethod: 'cash' });
    assert.equal(r.state, null);
    assert.equal(r.done, true);
  });
  it('any step + na → cancels and disarms', () => {
    const r = settleTurn({ step: 'confirm', method: 'cash', tries: 0 }, 'nahi', { total: 340 });
    assert.equal(r.state, null);
    assert.equal(r.settle, undefined);
    assert.match(r.say, /cancel/i);
  });
  it('method step: second unrecognized try → falls back to the sheet', () => {
    const r1 = settleTurn({ step: 'method', tries: 0 }, 'kya bola', { total: 340 });
    assert.equal(r1.state.step, 'method');
    assert.equal(r1.state.tries, 1);
    const r2 = settleTurn(r1.state, 'kya bola', { total: 340 });
    assert.equal(r2.state, null);
    assert.equal(r2.openSheet, true);
  });
});

describe('resolveOfferFromSpeech', () => {
  const OFFERS = [
    { _id: 'o1', name: 'Flat 10%', code: 'FLAT10' },
    { _id: 'o2', name: 'Weekend Special', code: 'WKND' },
  ];
  it('matches by name tokens', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, 'flat 10').offer._id, 'o1');
    assert.equal(resolveOfferFromSpeech(OFFERS, 'weekend').offer._id, 'o2');
  });
  it('matches by code', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, 'flat10').offer._id, 'o1');
  });
  it('no match → none with the offer list for read-back', () => {
    const r = resolveOfferFromSpeech(OFFERS, 'biryani');
    assert.equal(r.none, true);
    assert.equal(r.offers.length, 2);
  });
  it('empty phrase → none', () => {
    assert.equal(resolveOfferFromSpeech(OFFERS, '').none, true);
  });
});

describe('resolveCartLineByPhrase', () => {
  const CART = [
    { menuItemId: 'a', name: 'Margherita Pizza' },
    { menuItemId: 'b', name: 'Cold Coffee' },
  ];
  it('finds a line by a name token', () => {
    assert.equal(resolveCartLineByPhrase(CART, 'pizza').menuItemId, 'a');
    assert.equal(resolveCartLineByPhrase(CART, 'coffee').menuItemId, 'b');
  });
  it('returns null when nothing matches', () => {
    assert.equal(resolveCartLineByPhrase(CART, 'noodles'), null);
    assert.equal(resolveCartLineByPhrase(CART, ''), null);
  });
});

it('recognizes custom phrase after Suno', () => {
  expect(detectWake('suno ajay table 4', 'ajay')).toMatchObject({
    wake: true,
    rest: 'table 4',
  });
});

it('recognizes custom phrase after Suniye', () => {
  expect(detectWake('suniye ajay table 4', 'ajay')).toMatchObject({
    wake: true,
    rest: 'table 4',
  });
});

it('recognizes custom phrase after Hey', () => {
  expect(detectWake('hey ajay table 4', 'ajay')).toMatchObject({
    wake: true,
    rest: 'table 4',
  });
});

it('continues recognizing Chotu', () => {
  expect(detectWake('suno chotu', 'ajay').wake).toBe(true);
});
