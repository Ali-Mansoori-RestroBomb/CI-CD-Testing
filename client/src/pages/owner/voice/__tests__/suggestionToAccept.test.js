import { describe, it, expect } from 'vitest';
import { isAffirmative, isNegative, suggestionToAccept, settleTurn, SUGGESTION_ANSWER_MS, CONFIRM_PUNCH, CONFIRM_SETTLE, cancelNamesOtherTable } from '../posVoiceLogic.js';

const chai = { menuItemId: 'm1', name: 'Masala Chai' };
const coach = { seedName: 'Omelette', suggestions: [chai] };
const NOW = 1_000_000;
const asked = { coach, askedKey: 'Masala Chai', askedAt: NOW - 3000, now: NOW };

describe('suggestionToAccept (#264 bug 2)', () => {
  // Every one of these put a dish on the bill on the test store (voicemisses, 28-31 Oct).
  for (const transcript of [
    'Hold karo.', 'Order repeat karo.', 'Punch kar do. Haan.', 'Paanch karo paanch.',
    'Okay. It will appear in your order.', 'Do omelette kar do.', 'Table five ko hold karo',
    'Haan boss main sun raha hun chalo shuru karen.',
  ]) {
    it(`"${transcript}" is not an answer`, () => {
      expect(suggestionToAccept({ ...asked, transcript })).toBe(null);
    });
  }

  for (const transcript of ['Haan.', 'haan ji', 'yes', 'okay', 'theek hai', 'haan add kar do', 'kar do', 'haan laga do', 'ji haan']) {
    it(`"${transcript}" right after the offer accepts it`, () => {
      expect(suggestionToAccept({ ...asked, transcript })).toBe(chai);
    });
  }

  it('a yes means nothing if Chotu never said the suggestion out loud', () => {
    expect(suggestionToAccept({ coach, askedKey: null, askedAt: 0, transcript: 'Haan.', now: NOW })).toBe(null);
  });

  it('a yes means nothing once the offer has gone stale', () => {
    expect(suggestionToAccept({ ...asked, askedAt: NOW - SUGGESTION_ANSWER_MS - 1, transcript: 'Haan.' })).toBe(null);
  });

  it('a yes to one offer does not accept a different suggestion now on the bubble', () => {
    expect(suggestionToAccept({ ...asked, askedKey: 'Cold Coffee', transcript: 'Haan.' })).toBe(null);
  });

  it('a no is a no', () => {
    expect(suggestionToAccept({ ...asked, transcript: 'nahi' })).toBe(null);
    expect(suggestionToAccept({ ...asked, transcript: 'haan nahi' })).toBe(null);
  });

  it('skips a combo, which needs taps, and takes a size-up', () => {
    const sizeup = { kind: 'sizeup', name: 'Latte → Large' };
    const c = { suggestions: [{ kind: 'combo', name: 'Meal' }, sizeup] };
    expect(suggestionToAccept({ coach: c, askedKey: sizeup.name, askedAt: NOW - 100, transcript: 'haan', now: NOW })).toBe(sizeup);
  });
});

describe('isAffirmative, the answer to a pending yes/no', () => {
  it('takes the ways people actually confirm', () => {
    for (const t of ['haan', 'haan ji', 'hanji', 'yes', 'confirm', 'confirm karo', 'theek hai', 'thik hai', 'theek hai na', 'kar do', 'kar dijiye', 'karo', 'done', 'chalega', 'haan chalega', 'haan bhaiya', 'haan yaar', 'haan madam']) {
      expect(isAffirmative(t), t).toBe(true);
    }
    for (const t of ['punch kar do', 'haan punch kar do', 'Punch kar do. Haan.', 'punch karo', 'order karo', 'haan bhej do', 'bhej do', 'achha', 'ji']) {
      expect(isAffirmative(t, CONFIRM_PUNCH), t).toBe(true);
    }
    expect(isAffirmative('settle karo', CONFIRM_SETTLE)).toBe(true);
  });
  it('does not fire on a sentence that merely has "karo" in it', () => {
    for (const t of ['hold karo', 'order repeat karo', 'do naan add karo', 'table 5 ko hold karo', 'Okay. It will appear in your order.']) {
      expect(isAffirmative(t, CONFIRM_PUNCH), t).toBe(false);
    }
  });
  it('"do karo" means make it two, not yes', () => {
    for (const t of ['do karo', 'do kar do', 'do']) expect(isAffirmative(t, CONFIRM_PUNCH), t).toBe(false);
  });
  it('"na" means no, unless it is a tag on the end', () => {
    for (const about of [[], CONFIRM_PUNCH, CONFIRM_SETTLE]) {
      for (const t of ['na', 'na karo', 'na kar do', 'na chalega', 'naa karo']) {
        expect(isAffirmative(t, about), `${t} ${about}`).toBe(false);
      }
    }
    expect(isNegative('na karo')).toBe(true);
    expect(isNegative('theek hai na')).toBe(false);
  });
  it('confirming one thing does not confirm another', () => {
    expect(isAffirmative('punch karo', CONFIRM_SETTLE)).toBe(false);
    expect(isAffirmative('settle karo', CONFIRM_PUNCH)).toBe(false);
    expect(isAffirmative('order karo')).toBe(false);
  });
  it('money and cancels need more than a nod', () => {
    for (const about of [[], CONFIRM_SETTLE]) {
      for (const t of ['achha', 'ji', 'bill', 'bill karo', 'de do', 'bhej do x']) {
        expect(isAffirmative(t, about), t).toBe(false);
      }
    }
    expect(settleTurn({ step: 'confirm', method: 'cash', tries: 0 }, 'bill karo', { total: 100 }).done).not.toBe(true);
  });
  it('a no wins', () => {
    expect(isAffirmative('nahi kar do')).toBe(false);
    expect(isAffirmative('mat karo')).toBe(false);
  });
});

describe('cancelNamesOtherTable', () => {
  it('stops a cancel for another table', () => {
    expect(cancelNamesOtherTable({ table: 4 }, 7)).toBe(true);
    expect(cancelNamesOtherTable({ table: 4 }, undefined)).toBe(true);
  });
  it('lets through this table, or none named', () => {
    expect(cancelNamesOtherTable({ table: 4 }, 4)).toBe(false);
    expect(cancelNamesOtherTable({}, 7)).toBe(false);
  });
});
