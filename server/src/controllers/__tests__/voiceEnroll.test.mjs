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
const req = (over = {}) => ({ user: { restaurantId }, params: {}, body: {}, ...over });
const vec = (d = EMBED_DIM, fill = 0.1) => Array.from({ length: d }, () => fill);

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  await Restaurant.deleteMany({});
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
