// server/src/controllers/__tests__/posVoice.controller.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosVoiceController } from '../posVoice.controller.js';

const MENU = [
  { _id: 'm1', name: 'Cold Coffee' },
  { _id: 'm8', name: 'Filter Coffee' },
  { _id: 'm3', name: 'Masala Chai', aliases: ['cutting'] },
];
function mk(transcript, missSink = []) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async (rid, m) => { missSink.push(m); },
  });
}
const reqres = (body = Buffer.from('x')) => {
  const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body };
  let payload, code = 200;
  const res = { status(c) { code = c; return this; }, json(p) { payload = p; return this; } };
  return { req, res, get: () => ({ code, payload }) };
};

test('add_item resolves an alias to add_line', async () => {
  const ctrl = mk('do cutting');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
  assert.equal(get().payload.action.itemId, 'm3');
  assert.equal(get().payload.action.qty, 2);
});

test('ambiguous "coffee" clarifies AND logs a miss', async () => {
  const sink = [];
  const ctrl = mk('coffee', sink);
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'clarify');
  assert.equal(get().payload.action.reason, 'ambiguous_item');
  assert.equal(sink.length, 1);
  assert.equal(sink[0].outcome, 'ambiguous');
});

test('punch returns a punch action', async () => {
  const ctrl = mk('punch karo');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'punch');
});

test('cross-tenant request is forbidden', async () => {
  const ctrl = mk('do cutting');
  const req = { params: { restaurantId: 'r2' }, user: { restaurantId: 'r1' }, body: Buffer.from('x') };
  let code = 200; const res = { status(c) { code = c; return this; }, json() { return this; } };
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(code, 403);
});
