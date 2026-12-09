import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import OpsAward from './OpsAward.js';

const oid = () => new mongoose.Types.ObjectId();
const good = () => ({
  restaurantId: oid(), staffId: oid(), staffName: 'Ramesh',
  periodFrom: '2026-07-01', periodTo: '2026-07-31',
  awardedBy: { kind: 'staff', userId: oid(), name: 'Asha' },
});

test('an award needs a restaurant, a person and a period', async () => {
  await assert.rejects(() => new OpsAward({}).validate());
  await assert.rejects(() => new OpsAward({ restaurantId: oid(), staffId: oid() }).validate());
  const ok = new OpsAward(good());
  await ok.validate();
  assert.ok(ok.awardedAt instanceof Date, 'awardedAt defaults to now');
});

test('the period must be a real range, in order', async () => {
  const build = (over) => new OpsAward({ ...good(), ...over }).validate();
  await assert.doesNotReject(() => build({ periodFrom: '2026-07-01', periodTo: '2026-07-01' }), 'one day is a range');
  await assert.rejects(() => build({ periodFrom: '2026-07-31', periodTo: '2026-07-01' }), 'backwards');
  await assert.rejects(() => build({ periodFrom: 'july', periodTo: '2026-07-31' }), 'malformed');
});

test('the staff name is stored, not referenced', async () => {
  // Snapshotted so the record survives the person leaving. A populated
  // reference would render blank the day they are deleted, and a record that
  // quietly loses its subject is worse than none.
  const a = new OpsAward(good());
  await a.validate();
  assert.equal(a.staffName, 'Ramesh');
});

test('a chain-given award records which group gave it', async () => {
  const gid = oid();
  const a = new OpsAward({ ...good(), groupId: gid, awardedBy: { kind: 'group', userId: oid(), name: 'Asha' } });
  await a.validate();
  assert.equal(String(a.groupId), String(gid));
  assert.equal(a.awardedBy.kind, 'group');
});

test('a reason is optional but bounded', async () => {
  const build = (reason) => new OpsAward({ ...good(), reason }).validate();
  await assert.doesNotReject(() => build(''));
  await assert.doesNotReject(() => build('Best on-time record all month'));
  await assert.rejects(() => build('x'.repeat(501)));
});
