import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRestaurantSpeech as n } from '../speechNormalize.js';

describe('normalizeRestaurantSpeech (#267)', () => {
  it('puts accent/noise spellings of "table" back', () => {
    assert.equal(n('Tablet 4 pe do chai'), 'table 4 pe do chai');
    assert.equal(n('tebal 3 ka bill'), 'table 3 ka bill');
  });

  it('turns English numbers into digits only after table/token', () => {
    assert.equal(n('table four ka order'), 'table 4 ka order');
    assert.equal(n('token two ready'), 'token 2 ready');
    // "for" elsewhere is an English word, and "do" is the Hindi 2 — both left alone.
    assert.equal(n('do chai for table 3'), 'do chai for table 3');
  });

  it('romanises Devanagari a translit pass left behind', () => {
    assert.equal(n('टेबल 4 पे दो Cappuccino'), 'table 4 pe do cappuccino');
    assert.equal(n('हो गया'), 'ho gaya');
  });

  it('fixes floor verbs with one meaning', () => {
    assert.equal(n('settel karo'), 'settle karo');
    assert.equal(n('parsal kar do'), 'parcel kar do');
  });

  it('leaves Hindi "to" alone: "table to kholo" is not table 2', () => {
    assert.equal(n('table to kholo'), 'table to kholo');
    assert.equal(n('table too kholo'), 'table too kholo');
  });

  it('"table for two" is a party, not table 4', () => {
    assert.equal(n('table for two'), 'table for two');
    assert.equal(n('table for 4 log'), 'table for 4 log');
    assert.equal(n('table for ka total'), 'table 4 ka total');
  });

  it('never turns a quantity into a punch', () => {
    assert.equal(n('roti panch kar do'), 'roti panch kar do');
  });

  it('empty in, empty out', () => {
    assert.equal(n(''), '');
    assert.equal(n('   '), '');
  });
});
