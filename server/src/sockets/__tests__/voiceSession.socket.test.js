import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attachVoiceSession } from '../voiceSession.socket.js';

function fakeSocket() {
  const handlers = new Map();
  return {
    joined: [],
    join(room) { this.joined.push(room); },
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

  it('disconnect marks the session gone', async () => {
    const socket = fakeSocket();
    const sessions = fakeStore();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions });
    await socket.fire('disconnect');
    assert.equal(sessions.calls.at(-1)[0], 'markDisconnected');
  });

  it('registers all three listeners', () => {
    const socket = fakeSocket();
    attachVoiceSession(socket, { staffId: 's1', restaurantId: 'r1', sessions: fakeStore() });
    for (const ev of ['voice:register', 'voice:status', 'disconnect']) {
      assert.equal(socket.has(ev), true, `${ev} not wired`);
    }
  });
});
