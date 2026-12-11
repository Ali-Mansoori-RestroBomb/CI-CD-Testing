/**
 * B5.2 (#211) — the inbound parser, as a table over real replies.
 *
 * v1 is read-only by decision, so this parser is the ONLY inbound that may
 * change anything, and all it may change is a score or a preference. Every
 * reply that is not unmistakably one of those four things gets the help line —
 * guessing is how a "4 orders cancel hue" becomes tonight's score of 4.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseReply } from '../replyParser.js';

const score = (value) => ({ intent: 'score', value });
const plain = (intent) => ({ intent, value: null });

/** [reply, expected] — the 30 the ticket asks for, and then some. */
const TABLE = [
  // --- digits, the common case -------------------------------------------
  ['1', score(1)],
  ['2', score(2)],
  ['3', score(3)],
  ['4', score(4)],
  ['5', score(5)],
  ['  4  ', score(4)],
  ['4.', score(4)],
  ['4!', score(4)],
  ['4/5', score(4)],
  ['4 out of 5', score(4)],
  ['3 se 5', score(3)],
  ['aaj 5', score(5)],
  ['5 star', score(5)],
  ['din 3 tha', score(3)],
  ['4 hai boss', score(4)],
  ['۴', score(4)],   // Arabic-Indic
  ['४', score(4)],   // Devanagari digit

  // --- words: Hinglish, English, Hindi ------------------------------------
  ['ek', score(1)],
  ['do', score(2)],
  ['teen', score(3)],
  ['tin', score(3)],
  ['char', score(4)],
  ['chaar', score(4)],
  ['paanch', score(5)],
  ['panch', score(5)],
  ['PAANCH', score(5)],
  ['four', score(4)],
  ['Five', score(5)],
  ['तीन', score(3)],
  ['पाँच', score(5)],
  ['chaar hi', score(4)],

  // --- stop ----------------------------------------------------------------
  ['stop', plain('stop')],
  ['STOP', plain('stop')],
  ['band karo', plain('stop')],
  ['bandh karo', plain('stop')],
  ['band kar do', plain('stop')],
  ['mat bhejo', plain('stop')],
  ['unsubscribe', plain('stop')],
  ['बंद करो', plain('stop')],
  ['stop bhai', plain('stop')],

  // --- less ----------------------------------------------------------------
  ['kam', plain('less')],
  ['kam karo', plain('less')],
  ['thoda kam', plain('less')],
  ['kam bhejo', plain('less')],
  ['less', plain('less')],
  ['less messages', plain('less')],
  ['कम करो', plain('less')],

  // --- everything else is the help line ------------------------------------
  ['', plain('help')],
  ['   ', plain('help')],
  [null, plain('help')],
  ['hi', plain('help')],
  ['kya haal hai', plain('help')],
  ['7', plain('help')],
  ['0', plain('help')],
  ['10', plain('help')],
  ['aaj 4 orders cancel hue', plain('help')],   // a number in a sentence is NOT a score
  ['2 ya 3', plain('help')],                     // two scores: ask again, never pick one
  ['kal ka report bhejo', plain('help')],
  ['kaam ho gaya', plain('help')],               // "kaam" is not "kam"
];

describe('parseReply', () => {
  for (const [input, expected] of TABLE) {
    test(`${JSON.stringify(input)} -> ${expected.intent}${expected.value ? ` ${expected.value}` : ''}`, () => {
      assert.deepEqual(parseReply(input), expected);
    });
  }

  test('stop wins over a score in the same message — the quieter reading is the safe one', () => {
    assert.deepEqual(parseReply('4 lekin ab band karo'), plain('stop'));
  });

  test('less wins over a score, for the same reason', () => {
    assert.deepEqual(parseReply('4 aur kam bhejo'), plain('less'));
  });

  test('a long essay that happens to contain a digit never scores the day', () => {
    assert.deepEqual(
      parseReply('aaj bahut busy tha, 4 table kam the aur kitchen late chal rahi thi'),
      plain('help'),
    );
  });

  test('a non-string never throws', () => {
    for (const v of [undefined, 4, {}, [], true]) assert.equal(parseReply(v).intent, 'help');
  });
});
