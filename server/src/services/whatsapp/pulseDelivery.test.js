import { test, beforeEach } from 'node:test';
import assert from 'node:assert';
import { deliverPulse, __setGatewaySend } from './pulseDelivery.js';

let calls;
beforeEach(() => { calls = []; __setGatewaySend(async (a) => { calls.push(a); return { status: 'sent' }; }); });

test('sends the formatted pulse as text from the platform instance to the owner', async () => {
  await deliverPulse({ _id: 'r1', owner: { phone: '9876543210' } }, 'PULSE TEXT');
  assert.equal(calls[0].instanceKey, 'platform');
  assert.equal(calls[0].to, '9876543210');
  assert.equal(calls[0].kind, 'text');
  assert.equal(calls[0].payload.text, 'PULSE TEXT');
});

test('no-op when owner has no phone', async () => {
  const r = await deliverPulse({ _id: 'r1', owner: {} }, 'x');
  assert.equal(r.status, 'blocked');
  assert.equal(calls.length, 0);
});
