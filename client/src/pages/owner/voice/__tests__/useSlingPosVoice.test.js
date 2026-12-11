// client/src/pages/owner/voice/__tests__/useSlingPosVoice.test.js
import { test, beforeEach } from 'vitest';
import assert from 'node:assert/strict';
import { renderHook, act } from '@testing-library/react';
import useSlingPosVoice from '../useSlingPosVoice.js';
import { _resetForTest, isAwake, wakeAttention } from '../../../../services/slingSpeaker.js';

beforeEach(() => _resetForTest());

// Harness: queue of server responses; each speechEnd() consumes the next one.
function setup({ responses, requireWake = true }) {
  const actions = [];
  const queue = [...responses];
  let speechEnd;
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const postUtterance = async () => queue.shift();
  const hook = renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: (a) => actions.push(a),
    createVad, postUtterance, autoStart: true, requireWake,
  }));
  return { actions, utter: () => speechEnd(new Float32Array(1600)), hook };
}

test('requireWake:false — an utterance posts WAV and fires onAction (raw loop)', async () => {
  const { actions, utter } = setup({
    requireWake: false,
    responses: [{ transcript: 'do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } }],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action.action, 'add_line');
  assert.equal(actions[0].transcript, 'do cutting');
});

test('asleep + no wake word → command is DROPPED (ambient chatter guard)', async () => {
  const { actions, utter } = setup({
    responses: [{ transcript: 'do samosa add karo', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } }],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 0);
  assert.equal(isAwake(), false);
});

test('"chotu <command>" wakes AND executes; follow-up command rides the open window', async () => {
  const { actions, utter } = setup({
    responses: [
      { transcript: 'chotu do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } },
      { transcript: 'ek samosa', kind: 'command', action: { action: 'add_line', itemId: 'm7', qty: 1 } },
    ],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); }); // wake + command in one breath
  assert.equal(actions.length, 1);
  assert.equal(isAwake(), true);
  await act(async () => { await utter(); }); // no wake word — window is open
  assert.equal(actions.length, 2);
  assert.equal(actions[1].action.itemId, 'm7');
});

test('bare "chotu" → wake_only action (page speaks "haan boliye")', async () => {
  const { actions, utter } = setup({
    responses: [{ transcript: 'Chotu', kind: 'command', action: { action: 'none', reason: 'unrecognized' } }],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].action.action, 'wake_only');
  assert.equal(isAwake(), true);
});

test('stop() destroys the mic and flips voiceOn off (real OFF, not mute)', async () => {
  let destroyed = 0;
  const createVad = async () => ({ start() {}, pause() {}, destroy() { destroyed += 1; } });
  const { result } = renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: () => {},
    createVad, postUtterance: async () => null, autoStart: true,
  }));
  await act(async () => { await Promise.resolve(); });
  assert.equal(result.current.voiceOn, true);
  await act(async () => { result.current.stop(); });
  assert.equal(result.current.voiceOn, false);
  assert.equal(destroyed, 1);
});

test('wake-gated: asleep utterance is NOT posted; after onWake it IS', async () => {
  let posts = 0;
  let onWake;
  let speechEnd;
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const createWakeEngine = async (opts) => { onWake = opts.onWake; return { start() {}, stop() {}, ready: true }; };
  const postUtterance = async () => { posts += 1; return { transcript: 'table 4', kind: 'command', action: { action: 'none' } }; };
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: () => {},
    createVad, createWakeEngine, postUtterance, autoStart: true, requireWake: true,
  }));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  // asleep + wake engine ready → dropped, never posted (the cost/privacy win)
  await act(async () => { await speechEnd(new Float32Array(1600)); });
  assert.equal(posts, 0);
  // local wake fires → awake → next utterance posts
  await act(async () => { onWake(); });
  await act(async () => { await speechEnd(new Float32Array(1600)); });
  assert.equal(posts, 1);
});

test('biometric: enrolled voice opens session; stranger stays silent (no action)', async () => {
  let onWake, speechEnd;
  const actions = [];
  const responses = [
    { transcript: 'chotu do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } },
    { transcript: 'chotu do cutting', kind: 'command', action: { action: 'add_line', itemId: 'm3', qty: 2 } },
  ];
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const createWakeEngine = async (opts) => { onWake = opts.onWake; return { start() {}, stop() {}, ready: true }; };
  const postUtterance = async () => responses.shift();
  // stranger first (null), then enrolled owner
  const verdicts = [null, { label: 'Owner', staffId: null }];
  const verifySpeaker = async () => verdicts.shift();
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: (a) => actions.push(a),
    createVad, createWakeEngine, postUtterance, verifySpeaker, autoStart: true, requireWake: true,
  }));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  // stranger: probation fires, utterance posts, but biometric rejects → no session, no action
  await act(async () => { onWake(); await speechEnd(new Float32Array(1600)); });
  assert.equal(actions.length, 0);
  assert.equal(isAwake(), false);
  // enrolled owner: verified → session opens + command fires
  await act(async () => { onWake(); await speechEnd(new Float32Array(1600)); });
  assert.equal(actions.length, 1);
  assert.equal(isAwake(), true);
});

test('fallback: wake engine not ready → posts regardless (today\'s behavior)', async () => {
  let posts = 0;
  let speechEnd;
  const createVad = async ({ onSpeechEnd }) => { speechEnd = onSpeechEnd; return { start() {}, pause() {}, destroy() {} }; };
  const createWakeEngine = async () => ({ start() {}, stop() {}, ready: false });
  const postUtterance = async () => { posts += 1; return { transcript: 'x', kind: 'command', action: { action: 'none' } }; };
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: () => {},
    createVad, createWakeEngine, postUtterance, autoStart: true, requireWake: true,
  }));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  await act(async () => { await speechEnd(new Float32Array(1600)); });
  assert.equal(posts, 1);
});

test('already-awake window accepts answers without re-waking (armed flows)', async () => {
  wakeAttention(); // e.g. Sling just asked "kaunsa variant?"
  const { actions, utter } = setup({
    responses: [{ transcript: 'full kar do', kind: 'command', action: { action: 'none', reason: 'unrecognized' } }],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].transcript, 'full kar do');
});

// ── #267 barge-in ───────────────────────────────────────────────────────────
import { playB64, isSpeaking } from '../../../../services/slingSpeaker.js';
import { vi } from 'vitest';

class FakeAudio {
  static last = null;
  constructor() { this.paused = false; this.volume = 1; this.listeners = {}; FakeAudio.last = this; }
  addEventListener(ev, fn) { this.listeners[ev] = fn; }
  play() { return Promise.resolve(); }
  pause() { this.paused = true; }
}

function setupOverlap(responses) {
  const actions = [];
  const posted = [];
  const queue = [...responses];
  let speechEnd; let speechStart;
  const createVad = async ({ onSpeechEnd, onSpeechStart }) => {
    speechEnd = onSpeechEnd; speechStart = onSpeechStart;
    return { start() {}, pause() {}, destroy() {} };
  };
  const postUtterance = async (...args) => { posted.push(args); return queue.shift(); };
  renderHook(() => useSlingPosVoice({
    restaurantId: 'r1', enabled: true, onAction: (a) => actions.push(a),
    createVad, postUtterance, autoStart: true,
  }));
  return { actions, posted, start: () => speechStart(), end: () => speechEnd(new Float32Array(1600)) };
}

test('#267 a captain can cut Chotu off: speech over him is sent, he stops, the command runs', async () => {
  vi.stubGlobal('Audio', FakeAudio);
  try {
    const { actions, posted, start, end } = setupOverlap([
      { transcript: 'chotu table 5 ka order le', kind: 'command', action: { action: 'open_table', table: 5 } },
    ]);
    await act(async () => { await Promise.resolve(); });
    playB64('QUJD', 'Table 4 pe 2 Cappuccino aur 1 Sandwich hai');
    const chotu = FakeAudio.last;
    assert.equal(isSpeaking(), true);

    start();
    assert.equal(chotu.volume, 0.25, 'ducked the moment the captain started talking');
    await act(async () => { await end(); });

    assert.equal(posted.length, 1, 'sent, not dropped by the echo guard');
    assert.equal(posted[0][2].bargeIn, true);
    assert.equal(chotu.paused, true, 'Chotu stopped mid-line');
    assert.equal(isSpeaking(), false);
    assert.equal(actions.length, 1);
    assert.equal(actions[0].action.action, 'open_table');
  } finally { vi.unstubAllGlobals(); }
});

test('#267 Chotu hearing himself is still dropped, and he carries on at full volume', async () => {
  vi.stubGlobal('Audio', FakeAudio);
  try {
    const { actions, start, end } = setupOverlap([
      { transcript: '2 cappuccino aur 1 sandwich', kind: 'command', action: { action: 'add_multi', lines: [] } },
    ]);
    await act(async () => { await Promise.resolve(); });
    wakeAttention();
    playB64('QUJD', 'Table 4 pe 2 Cappuccino aur 1 Sandwich hai');
    const chotu = FakeAudio.last;
    start();
    await act(async () => { await end(); });
    assert.equal(actions.length, 0);
    assert.equal(chotu.paused, false);
    assert.equal(chotu.volume, 1);
  } finally { vi.unstubAllGlobals(); }
});

test('#267 bargeIn:false keeps the old hard echo guard', async () => {
  vi.stubGlobal('Audio', FakeAudio);
  try {
    const posted = [];
    let speechEnd; let speechStart;
    const createVad = async ({ onSpeechEnd, onSpeechStart }) => { speechEnd = onSpeechEnd; speechStart = onSpeechStart; return { start() {}, pause() {}, destroy() {} }; };
    renderHook(() => useSlingPosVoice({
      restaurantId: 'r1', enabled: true, onAction: () => {}, createVad, autoStart: true, bargeIn: false,
      postUtterance: async (...a) => { posted.push(a); return null; },
    }));
    await act(async () => { await Promise.resolve(); });
    playB64('QUJD', 'kuch bhi');
    speechStart();
    await act(async () => { await speechEnd(new Float32Array(1600)); });
    assert.equal(posted.length, 0);
  } finally { vi.unstubAllGlobals(); }
});

// #265: the server answers some turns with words, not an action — a scope
// refusal, "table 4 ka order kahan hai", a chef's reply to Chotu. Those words
// came back on `res.speak` and were dropped here, so Chotu went silent.
test('a spoken server reply rides through to onAction as `speak`', async () => {
  const { actions, utter } = setup({
    requireWake: false,
    responses: [{
      transcript: 'aaj ka sale kitna hua', kind: 'refused',
      speak: 'Yeh main nahi bata sakta.',
      action: { action: 'speak', text: 'Yeh main nahi bata sakta.', reason: 'out_of_scope' },
    }],
  });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 1);
  assert.equal(actions[0].speak, 'Yeh main nahi bata sakta.');
  assert.equal(actions[0].kind, 'refused');
});

test('"not heard" is said once, so noise cannot keep Chotu talking', async () => {
  const notHeard = { transcript: '', kind: 'none', action: { action: 'clarify', reason: 'not_heard', text: 'phir boliye' } };
  const { actions, utter } = setup({ requireWake: false, responses: [notHeard, notHeard, notHeard] });
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await utter(); });
  await act(async () => { await utter(); });
  await act(async () => { await utter(); });
  assert.equal(actions.length, 1);
});
