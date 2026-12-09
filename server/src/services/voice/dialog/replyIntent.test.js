import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { replyIntent } from './replyIntent.js';

describe('replyIntent', () => {
  it('plain answers mean done — including exactly what STT heard on the device', () => {
    for (const t of ['Ho gaya.', 'ho gaya', 'ban gaya', 'ready hai', 'haan ho gaya', 'tayyar', 'done']) {
      assert.equal(replyIntent(t), 'done', t);
    }
  });
  it('a negation is not a yes', () => {
    for (const t of ['abhi nahi hua', 'nahi ho gaya', 'abhi ho gaya nahi', 'thoda time lagega']) {
      assert.equal(replyIntent(t), null, t);
    }
  });
  it('a question is not an answer', () => {
    assert.equal(replyIntent('ho gaya kya?'), null);
    assert.equal(replyIntent('table 4 ka kab ho gaya'), null);
  });
  it('unrelated speech is not an answer', () => {
    assert.equal(replyIntent('do cutting chai'), null);
    assert.equal(replyIntent(''), null);
    assert.equal(replyIntent(null), null);
  });
});
