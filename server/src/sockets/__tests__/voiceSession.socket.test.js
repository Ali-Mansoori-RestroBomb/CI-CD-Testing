import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachVoiceSession, statusOnRegister } from '../voiceSession.socket.js';

function fakeSocket() {
  const handlers = new Map();
  return {
    joined: [],
    sent: [],
    join(room) { this.joined.push(room); },
    emit(ev, payload) { this.sent.push([ev, payload]); },
    on(ev, fn) { handlers.set(ev, fn); },
    fire(ev, payload) { return handlers.get(ev)?.(payload); },
    has(ev) { return handlers.has(ev); },
  };
}
function fakeStore() {
  return {
    calls: [],
    async upsert(a) { this.calls.push(['upsert', a]); },
    async setStatus(a) { this.calls.push(['setStatus', a]); },
    async markDisconnected(a) { this.calls.push(['markDisconnected', a]); },
  };
}

describe('attachVoiceSession', () => {
  it("registering joins that person's own room and records the session", async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:register', { deviceId: 'dev1', stationName: 'Tandoor' });
    assert.equal(socket.joined.includes('staff:s1'), true);
    assert.equal(sessions.calls[0][0], 'upsert');
    assert.equal(sessions.calls[0][1].deviceId, 'dev1');
    assert.equal(sessions.calls[0][1].stationName, 'Tandoor');
  });

  it('registering without a deviceId is ignored — an unaddressable session is useless', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:register', {});
    assert.equal(socket.joined.length, 0);
    assert.equal(sessions.calls.length, 0);
  });

  it('a status change is recorded', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:status', { status: 'break' });
    assert.deepEqual(sessions.calls.at(-1), ['setStatus', { restaurantId: 'r1', staffId: 's1', status: 'break' }]);
  });

  it('an invalid status is ignored rather than stored', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:status', { status: 'dancing' });
    assert.equal(sessions.calls.length, 0);
  });

  it('disconnect marks only the device this socket registered as gone', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('voice:register', { deviceId: 'phone1' });
    await socket.fire('disconnect');
    assert.deepEqual(sessions.calls.at(-1), ['markDisconnected', { restaurantId: 'r1', staffId: 's1', deviceId: 'phone1' }]);
  });

  it("a dashboard tab closing never marks the person's phone away", async () => {
    // Every staff socket gets these listeners. A tab that never registered a
    // voice session must not end anyone's.
    const tab = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(tab, { staffId: 's1', restaurantId: 'r1', sessions });
    await tab.fire('disconnect');
    assert.equal(sessions.calls.length, 0);
  });

  it('registers all three listeners', () => {
    const socket = fakeSocket();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions: fakeStore() });
    for (const ev of ['voice:register', 'voice:status', 'disconnect']) {
      assert.equal(socket.has(ev), true, `${ev} not wired`);
    }
  });
});

describe('statusOnRegister', () => {
  it('a device coming back after a disconnect is free again', () => {
    assert.equal(statusOnRegister({ status: 'away', disconnectedAt: new Date() }), 'free');
  });
  it('a declared break survives a reconnect', () => {
    assert.equal(statusOnRegister({ status: 'break', disconnectedAt: new Date() }), null);
  });
  it("'away' declared while still connected is the person's own, and stays", () => {
    assert.equal(statusOnRegister({ status: 'away', disconnectedAt: null }), null);
  });
  it('a brand-new session takes the schema default', () => {
    assert.equal(statusOnRegister(null), null);
  });
});

describe('voice prefs on register', () => {
  it("a phone gets its person's output choice the moment it registers", async () => {
    const socket = fakeSocket();
    attachVoiceSession(socket, {
      staffId: 's1', restaurantId: 'r1', sessions: fakeStore(),
      prefs: { get: async ({ staffId }) => (staffId === 's1' ? 'speaker' : 'auto') },
    });
    await socket.fire('voice:register', { deviceId: 'phone1' });
    assert.deepEqual(socket.sent.at(-1), ['voice:prefs', { output: 'speaker' }]);
  });
  it('a failing prefs lookup still tells the phone something — auto', async () => {
    const socket = fakeSocket();
    attachVoiceSession(socket, {
      staffId: 's1', restaurantId: 'r1', sessions: fakeStore(),
      prefs: { get: async () => { throw new Error('db'); } },
    });
    await socket.fire('voice:register', { deviceId: 'phone1' });
    assert.deepEqual(socket.sent.at(-1), ['voice:prefs', { output: 'auto' }]);
  });
});

function fakeSpeaking() {
  return {
    marked: [], flushed: [],
    markSpeaking(staffId, forMs) { this.marked.push([staffId, forMs]); },
    async flushDeferred(staffId) { this.flushed.push(staffId); return 0; },
  };
}

/**
 * F2 (#179). whisper.service.js has had the deferral rule — speakingUntil,
 * isSpeaking, markSpeaking, the deferred queue — since the start, and nothing
 * ever called it. The Android half was finished too: ChotuBridge.setSpeaking →
 * ChotuService.reportSpeaking → SocketIoClient emits `voice:speaking`. This is
 * the missing middle.
 */
describe('voice:speaking (F2 — the deferral wire)', () => {
  const attach = (socket, speaking) =>
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions: fakeStore(), speaking });

  it('marks the person as speaking for the window the device reports', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    attach(socket, speaking);
    await socket.fire('voice:speaking', { forMs: 1200 });
    assert.deepEqual(speaking.marked, [['s1', 1200]]);
  });

  it('flushes what was deferred once the window is over, not before', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    const timers = [];
    attachVoiceSession(socket, {
      staffId: 's1', restaurantId: 'r1', sessions: fakeStore(), speaking,
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimer: () => {},
    });
    await socket.fire('voice:speaking', { forMs: 1200 });
    assert.deepEqual(speaking.flushed, [], 'nothing flushed while still speaking');
    assert.equal(timers.length, 1);
    // Past the window, not on its edge: isSpeaking compares speakingUntil to now,
    // so flushing exactly at the boundary would see the person still speaking and
    // the queue would sit there until the next whisper.
    assert.ok(timers[0].ms > 1200, 'flush is scheduled after the window, not on it');
    await timers[0].fn();
    assert.deepEqual(speaking.flushed, ['s1']);
  });

  it('a second clip replaces the pending flush instead of stacking one per clip', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    const timers = []; let cleared = 0;
    attachVoiceSession(socket, {
      staffId: 's1', restaurantId: 'r1', sessions: fakeStore(), speaking,
      setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimer: () => { cleared += 1; },
    });
    await socket.fire('voice:speaking', { forMs: 400 });
    await socket.fire('voice:speaking', { forMs: 900 });
    assert.equal(cleared, 1, 'the first flush was cancelled');
    assert.equal(timers.length, 2);
  });

  // A deferral longer than a breath is worse than an overlap: "table 4 ready"
  // waiting ten seconds is food going cold, and the device could report anything.
  it('caps an absurd window rather than muting Chotu', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    attach(socket, speaking);
    await socket.fire('voice:speaking', { forMs: 60 * 60 * 1000 });
    assert.equal(speaking.marked[0][1], 8000);
  });

  it('ignores a window that is not a usable number', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    attach(socket, speaking);
    await socket.fire('voice:speaking', { forMs: 'soon' });
    await socket.fire('voice:speaking', {});
    await socket.fire('voice:speaking', { forMs: -5 });
    assert.deepEqual(speaking.marked, []);
  });

  // The device says so when it finishes early — a clip shorter than it guessed.
  it('a zero window ends the turn and flushes immediately', async () => {
    const socket = fakeSocket(); const speaking = fakeSpeaking();
    attach(socket, speaking);
    await socket.fire('voice:speaking', { forMs: 0 });
    assert.deepEqual(speaking.marked, [['s1', 0]]);
    assert.deepEqual(speaking.flushed, ['s1']);
  });

  it('does nothing at all when no speaking service is injected', async () => {
    const socket = fakeSocket();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions: fakeStore() });
    await socket.fire('voice:speaking', { forMs: 500 });
  });
});
