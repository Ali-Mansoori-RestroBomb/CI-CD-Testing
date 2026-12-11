import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Restaurant from '../../models/Restaurant.js';
import { listEnrollments, addEnrollment, deleteEnrollment, EMBED_DIM } from '../voiceEnroll.controller.js';

let mongod;
let restaurantId;

const mockRes = () => {
  const r = { statusCode: 200, body: null };
  r.status = (c) => { r.statusCode = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  return r;
};
// Every authenticated request carries id and role (auth.middleware sets both from
// the JWT), so the default fixture does too. Enrolments now belong to a PERSON;
// a request without an id is not a shape production can produce.
let actingUserId;
const req = (over = {}) => ({
  user: { restaurantId, id: actingUserId, role: 'owner' },
  params: {}, body: {}, ...over,
});
const vec = (d = EMBED_DIM, fill = 0.1) => Array.from({ length: d }, () => fill);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
  actingUserId = new mongoose.Types.ObjectId().toString();
  const r = await Restaurant.create({
    name: 'T', address: 'a', segment: 'cafe',
    owner: { name: 'O', email: 'o@x.com', phone: '9999999999', passwordHash: 'x' },
  });
  restaurantId = r._id;
});

test('POST rejects dim != EMBED_DIM (400)', async () => {
  const res = mockRes();
  await addEnrollment(req({ body: { label: 'Owner', vector: vec(128), dim: 128 } }), res);
  assert.equal(res.statusCode, 400);
});

test('POST rejects vector.length != dim (400)', async () => {
  const res = mockRes();
  await addEnrollment(req({ body: { label: 'Owner', vector: vec(EMBED_DIM - 1), dim: EMBED_DIM } }), res);
  assert.equal(res.statusCode, 400);
});

test('POST valid → 201 with id; GET omits vector; DELETE removes', async () => {
  const add = mockRes();
  await addEnrollment(req({ body: { label: 'Owner', vector: vec(), dim: EMBED_DIM } }), add);
  assert.equal(add.statusCode, 201);
  const id = add.body.id;
  assert.ok(id);

  const list = mockRes();
  await listEnrollments(req(), list);
  assert.equal(list.body.enrollments.length, 1);
  assert.equal(list.body.enrollments[0].label, 'Owner');
  assert.equal(list.body.enrollments[0].dim, EMBED_DIM);
  assert.equal('vector' in list.body.enrollments[0], false); // never shipped in the list

  const del = mockRes();
  await deleteEnrollment(req({ params: { id } }), del);
  assert.equal(del.body.ok, true);

  const list2 = mockRes();
  await listEnrollments(req(), list2);
  assert.equal(list2.body.enrollments.length, 0);
});

// ── Per-person enrolment ────────────────────────────────────────────────────
// The whole point of the biometric is telling ONE person from everyone else in
// earshot. An enrolment with no staffId cannot do that: verifyOwner filters by
// staffId, so a null one is invisible to the gate it exists to feed.

test('an enrolment records the signed-in person, not whoever is passed in', async () => {
  const me = new mongoose.Types.ObjectId().toString();
  const res = mockRes();
  await addEnrollment(
    req({ user: { restaurantId, id: me }, body: { label: 'Ramesh headset', vector: vec(), dim: EMBED_DIM } }),
    res,
  );
  assert.equal(res.statusCode, 201);
  const r = await Restaurant.findById(restaurantId).lean();
  assert.equal(String(r.voiceEnrollments[0].staffId), me);
});

test('a client cannot enrol a voiceprint against someone else', async () => {
  // Otherwise one staff member could register their voice as another's and
  // command the till as them.
  const me = new mongoose.Types.ObjectId().toString();
  const someoneElse = new mongoose.Types.ObjectId().toString();
  await addEnrollment(
    req({ user: { restaurantId, id: me }, body: { label: 'x', staffId: someoneElse, vector: vec(), dim: EMBED_DIM } }),
    mockRes(),
  );
  const r = await Restaurant.findById(restaurantId).lean();
  assert.equal(String(r.voiceEnrollments[0].staffId), me, 'staffId must come from the token');
});

test('the channel it was captured on is recorded', async () => {
  const me = new mongoose.Types.ObjectId().toString();
  await addEnrollment(
    req({ user: { restaurantId, id: me }, body: { label: 'x', channel: 'sco16k', vector: vec(), dim: EMBED_DIM } }),
    mockRes(),
  );
  const r = await Restaurant.findById(restaurantId).lean();
  assert.equal(r.voiceEnrollments[0].channel, 'sco16k');
});

test('listing shows only your own prints unless you are the owner', async () => {
  const me = new mongoose.Types.ObjectId().toString();
  const other = new mongoose.Types.ObjectId().toString();
  await addEnrollment(req({ user: { restaurantId, id: me }, body: { label: 'mine', vector: vec(), dim: EMBED_DIM } }), mockRes());
  await addEnrollment(req({ user: { restaurantId, id: other }, body: { label: 'theirs', vector: vec(), dim: EMBED_DIM } }), mockRes());

  const mine = mockRes();
  await listEnrollments(req({ user: { restaurantId, id: me, role: 'kitchen' } }), mine);
  assert.equal(mine.body.enrollments.length, 1);
  assert.equal(mine.body.enrollments[0].label, 'mine');

  const asOwner = mockRes();
  await listEnrollments(req({ user: { restaurantId, id: me, role: 'owner' } }), asOwner);
  assert.equal(asOwner.body.enrollments.length, 2, 'owner manages the whole roster');
});

test('a staff member can delete their own print but not someone else\'s', async () => {
  const me = new mongoose.Types.ObjectId().toString();
  const other = new mongoose.Types.ObjectId().toString();
  const created = mockRes();
  await addEnrollment(req({ user: { restaurantId, id: other }, body: { label: 'theirs', vector: vec(), dim: EMBED_DIM } }), created);

  const denied = mockRes();
  await deleteEnrollment(req({ user: { restaurantId, id: me, role: 'kitchen' }, params: { id: created.body.id } }), denied);
  assert.equal(denied.statusCode, 404, 'not yours = not found');

  const allowed = mockRes();
  await deleteEnrollment(req({ user: { restaurantId, id: other, role: 'kitchen' }, params: { id: created.body.id } }), allowed);
  assert.equal(allowed.statusCode, 200);
});
