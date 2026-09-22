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
