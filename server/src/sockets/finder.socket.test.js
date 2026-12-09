import { test } from 'node:test';
import assert from 'node:assert';
import { _sanitizeMessage, attachFinderSocket } from './finder.socket.js';

// Build a fake io whose namespace (`io.of('/finder')`) owns `.to()` — mirroring
// real Socket.IO where rooms are per-namespace. The production code must
// broadcast on the namespace (`nsp.to(...)`), so the room mock lives on the
// object returned by `io.of()`.
function makeIo() {
  const emitted = [];
  const room = { emit: (ev, p) => emitted.push([ev, p]) };
  const nsp = { on: () => {}, to: () => room };
  const io = { of: () => nsp };
  return { io, emitted };
}

test('sanitizes + caps message text', () => {
  assert.equal(_sanitizeMessage('  hi  '), 'hi');
  assert.equal(_sanitizeMessage('x'.repeat(999)).length, 500);
  assert.equal(_sanitizeMessage(''), null);
  assert.equal(_sanitizeMessage(42), null);
});

test('group:send persists + broadcasts to the room', async () => {
  const { io, emitted } = makeIo();
  let updateCalled = false;
  const coll = {
    updateOne: async () => { updateCalled = true; return {}; },
    findOne: async () => ({ members: [{ deviceId: 'd2', username: 'Bo' }], messages: [] }),
  };
  const handler = attachFinderSocket(io, { groupColl: () => coll });
  await handler._onSend({ shortCode: 'ABC-DEF', deviceId: 'd2', username: 'Bo', text: 'veg or non-veg?' });
  assert.ok(updateCalled);
  const msg = emitted.find(([ev]) => ev === 'group:message');
  assert.equal(msg[1].text, 'veg or non-veg?');
});

test('group:send from a non-member is dropped (no persist, no broadcast)', async () => {
  const { io, emitted } = makeIo();
  let updateCalled = false;
  const coll = {
    updateOne: async () => { updateCalled = true; return {}; },
    findOne: async () => ({ members: [{ deviceId: 'someone-else', username: 'X' }], messages: [] }),
  };
  const handler = attachFinderSocket(io, { groupColl: () => coll });
  await handler._onSend({ shortCode: 'ABC-DEF', deviceId: 'intruder', username: 'Hax', text: 'hi' });
  assert.equal(updateCalled, false);
  assert.equal(emitted.length, 0);
});
