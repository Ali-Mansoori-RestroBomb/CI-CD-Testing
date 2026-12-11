import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createQuestion, step, nextGapSec } from './dialogMachine.js';

const T0 = 1_000_000;
const base = () => createQuestion({
  id: 'q1', askedOf: 'chef1', about: { orderId: 'o1', itemId: 'i1' },
  expecting: 'item_ready', escalateTo: 'head1', firstAskAt: T0, baseGapSec: 60,
});

describe('nextGapSec — gaps widen so asks spread across cook time', () => {
  for (const [asksUsed, expected] of [[1, 60], [2, 120], [3, 240]]) {
    it(`after ask ${asksUsed} waits ${expected}s`, () => {
      assert.equal(nextGapSec(asksUsed, 60), expected);
    });
  }
});

describe('asking', () => {
  it('first ASK_DUE whispers and schedules the next ask', () => {
    const { state, actions } = step(base(), { type: 'ASK_DUE' }, T0);
    assert.equal(state.phase, 'asked');
    assert.equal(state.asksUsed, 1);
    assert.equal(state.nextAskAt, T0 + 60_000);
    assert.deepEqual(actions.find((a) => a.type === 'WHISPER'), {
      type: 'WHISPER', to: 'chef1', lineId: 'ask_item_ready', params: { orderId: 'o1', itemId: 'i1' },
      replyWindowSec: 90,
    });
  });

  it('escalates once 4 asks (1 + 3 re-asks) are spent, leaving status unknown', () => {
    let s = base();
    for (let i = 0; i < 4; i++) s = step(s, { type: 'ASK_DUE' }, T0 + i * 600_000).state;
    const { state, actions } = step(s, { type: 'ASK_DUE' }, T0 + 5_000_000);
    assert.equal(state.phase, 'escalated');
    assert.equal(actions.some((a) => a.type === 'ESCALATE' && a.to === 'head1'), true);
    assert.equal(actions.some((a) => a.type === 'WRITE'), false, 'never writes a status it was not told');
  });
});

describe('the reply window — answering a question Chotu just asked needs no wake word', () => {
  it('an un-woken reply inside the window is accepted', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: false }, T0 + 10_000);
    assert.equal(state.phase, 'answered', 'making him say "suno chotu" to answer would be absurd');
  });

  it('an un-woken reply AFTER the window closes is ignored', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const late = T0 + 91_000; // default window is 90s
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: false }, late);
    assert.equal(state.phase, 'asked');
    assert.equal(actions.some((a) => a.type === 'WRITE'), false, 'ambient talk must not write once the window shuts');
  });

  it('a WOKEN reply is accepted at any time, window or not', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 600_000);
    assert.equal(state.phase, 'answered');
  });

  it('each re-ask reopens the window', () => {
    let s = step(base(), { type: 'ASK_DUE' }, T0).state;
    s = step(s, { type: 'ASK_DUE' }, T0 + 200_000).state;
    assert.equal(s.replyOpenUntil, T0 + 200_000 + 90_000);
  });
});

describe('replies', () => {
  it('a reply from the asked person satisfies the question and writes', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 5_000);
    assert.equal(state.phase, 'answered');
    assert.deepEqual(actions.find((a) => a.type === 'WRITE'), {
      type: 'WRITE', intent: 'done', about: { orderId: 'o1', itemId: 'i1' }, by: 'chef1',
    });
  });

  it('a reply from someone else does NOT satisfy it', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'REPLY', from: 'chef2', intent: 'done', woken: true }, T0 + 5_000);
    assert.equal(state.phase, 'asked', 'still waiting on the person actually asked');
    assert.equal(actions.length, 0);
  });

  it('a reply to a question that was never asked writes nothing', () => {
    const { state, actions } = step(base(), { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0);
    assert.equal(state.phase, 'pending');
    assert.equal(actions.some((a) => a.type === 'WRITE'), false);
  });

  it('an answered question ignores further replies (idempotent)', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const answered = step(asked, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 1).state;
    const { actions } = step(answered, { type: 'REPLY', from: 'chef1', intent: 'done', woken: true }, T0 + 2);
    assert.equal(actions.length, 0);
  });
});

describe('solo mode — nobody to escalate to', () => {
  const solo = () => createQuestion({
    id: 'q1', askedOf: 'owner1', about: { orderId: 'o1', itemId: 'i1' },
    expecting: 'item_ready', escalateTo: null, firstAskAt: T0, baseGapSec: 60,
  });

  it('surfaces the dropped question on screen instead of going silent', () => {
    let s = solo();
    for (let i = 0; i < 4; i++) s = step(s, { type: 'ASK_DUE' }, T0 + i * 600_000).state;
    const { state, actions } = step(s, { type: 'ASK_DUE' }, T0 + 5_000_000);
    assert.equal(state.phase, 'escalated');
    assert.deepEqual(actions.find((a) => a.type === 'SURFACE'), {
      type: 'SURFACE', reason: 'escalate_no_answer', about: { orderId: 'o1', itemId: 'i1' },
    });
    assert.equal(actions.some((a) => a.type === 'ESCALATE'), false, 'nobody to whisper to');
    assert.equal(actions.some((a) => a.type === 'WRITE'), false);
  });

  it('surfaces on session loss too', () => {
    const asked = step(solo(), { type: 'ASK_DUE' }, T0).state;
    const { actions } = step(asked, { type: 'SESSION_LOST' }, T0 + 10_000);
    assert.equal(actions.some((a) => a.type === 'SURFACE'), true);
  });

  it('a solo operator can still answer their own question normally', () => {
    const asked = step(solo(), { type: 'ASK_DUE' }, T0).state;
    const { state } = step(asked, { type: 'REPLY', from: 'owner1', intent: 'done', woken: false }, T0 + 5_000);
    assert.equal(state.phase, 'answered');
  });
});

describe('session loss', () => {
  it('losing the session escalates rather than hanging forever', () => {
    const asked = step(base(), { type: 'ASK_DUE' }, T0).state;
    const { state, actions } = step(asked, { type: 'SESSION_LOST' }, T0 + 10_000);
    assert.equal(state.phase, 'escalated');
    assert.equal(actions.some((a) => a.type === 'ESCALATE'), true);
  });
});
