import test from 'node:test';
import assert from 'node:assert/strict';
import { mayWhatsApp, TRIAL_KINDS } from '../trialGate.js';

const out = (phone = '9876543210', full) => ({
  owner: { phone },
  ...(full === undefined ? {} : { flags: { chotuWhatsappFull: full } }),
});
const call = (o) => mayWhatsApp({ outlets: [out()], audience: 'owner', kind: 'morning', to: '9876543210', ...o });

test('TRIAL_KINDS', () => assert.deepEqual(TRIAL_KINDS, ['morning', 'night', 'monday']));
test('trial owner morning to own phone ok', () => assert.deepEqual(call({}), { ok: true, reason: null }));
test('trial owner alert blocked', () => assert.equal(call({ kind: 'alert' }).reason, 'trial_owner_only'));
test('trial manager morning blocked', () => assert.equal(call({ audience: 'manager' }).reason, 'trial_owner_only'));
test('trial owner other number blocked', () => assert.equal(call({ to: '9111111111' }).reason, 'trial_owner_only'));
test('phone formats equal', () => {
  for (const to of ['+91 98765 43210', '098765 43210', '9876543210']) assert.equal(call({ to }).ok, true, to);
  assert.equal(call({ outlets: [out('+91 98765 43210')], to: '098765 43210' }).ok, true);
});
test('two outlets, one different owner phone blocked', () => {
  assert.equal(call({ outlets: [out(), out('9000000000')] }).reason, 'trial_owner_only');
});
test('empty phones never match', () => {
  assert.equal(call({ outlets: [out('')], to: '' }).ok, false);
  assert.equal(call({ outlets: [{}], to: '' }).ok, false);
  assert.equal(call({ outlets: [out('')], to: '9876543210' }).ok, false);
});
test('no outlets blocked', () => assert.equal(call({ outlets: [] }).ok, false));
test('full mode manager alert ok', () => {
  assert.deepEqual(call({ outlets: [out('1', true)], audience: 'manager', kind: 'alert', to: '5555555555' }), { ok: true, reason: null });
});
test('mixed outlets: stricter wins', () => {
  assert.equal(call({ outlets: [out('1', true), out('1', false)], audience: 'manager', kind: 'alert', to: '5555555555' }).reason, 'trial_owner_only');
});
test('missing flags / empty flags -> trial', () => {
  assert.equal(call({ outlets: [{ owner: { phone: '9876543210' } }], kind: 'alert' }).reason, 'trial_owner_only');
  assert.equal(call({ outlets: [{ owner: { phone: '9876543210' }, flags: {} }], kind: 'alert' }).reason, 'trial_owner_only');
  assert.equal(call({ outlets: [{ flags: { chotuWhatsappFull: 'true' } }], kind: 'alert' }).reason, 'trial_owner_only');
});
