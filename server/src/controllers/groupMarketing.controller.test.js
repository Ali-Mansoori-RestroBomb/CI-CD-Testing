// Aggregate reads are ONE $in query, not a fan-out. Fanning out cannot
// paginate — 50 rows from each of three branches merged is 150 rows to sort
// and slice, and page 2 of a merge is not the merge of page 2s. These tests
// pin the pagination and the tenant scope, which are the two things that
// would be wrong if somebody "simplified" this back into a fan-out.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

import RestaurantGroup from '../models/RestaurantGroup.js';
import Restaurant from '../models/Restaurant.js';
import MarketingReview from '../models/MarketingReview.js';
import CateringLead from '../models/CateringLead.js';
import { listChainReviews, listChainLeads } from './groupMarketing.controller.js';

let mongod;
before(async () => { mongod = await MongoMemoryServer.create(); await mongoose.connect(mongod.getUri()); });
after(async () => { await mongoose.disconnect(); await mongod.stop(); });

function mkRes() { return { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } }; }

let mine, theirs, andheri, bandra, foreign;

beforeEach(async () => {
  await Promise.all([
    RestaurantGroup.deleteMany({}), Restaurant.deleteMany({}),
    MarketingReview.deleteMany({}), CateringLead.deleteMany({}),
  ]);
  const mk = (name) => Restaurant.create({ name, owner: { name: 'o', email: `${name}@x.com`, phone: '1', passwordHash: 'h' } });
  andheri = await mk('Andheri');
  bandra = await mk('Bandra');
  foreign = await mk('Other chain branch');

  mine = await RestaurantGroup.create({
    name: 'My chain', owner: { name: 'O', email: 'o@x.com', phone: '1', passwordHash: 'h' },
    branches: [{ restaurantId: andheri._id, access: 'full' }, { restaurantId: bandra._id, access: 'view' }],
  });
  theirs = await RestaurantGroup.create({
    name: 'Their chain', owner: { name: 'T', email: 't@x.com', phone: '2', passwordHash: 'h' },
    branches: [{ restaurantId: foreign._id, access: 'full' }],
  });
});

const asOwner = (group, query = {}) => ({
  user: { id: String(group._id), role: 'group_owner', groupId: String(group._id) },
  query,
});

/** n reviews at a branch, newest last so ordering is checkable. */
const seedReviews = (rid, n, prefix) =>
  MarketingReview.insertMany(
    Array.from({ length: n }, (_, i) => {
      const createdAt = new Date(Date.UTC(2026, 0, 1 + i));
      // ymdIST is required on the model (normally stamped by the review
      // controller on write) — not exercised by anything asserted here, but
      // insertMany still validates, so the fixture has to supply it.
      return {
        restaurantId: rid, name: `${prefix}-${i}`, phone: `90000000${i}`,
        createdAt, ymdIST: createdAt.toISOString().slice(0, 10),
      };
    })
  );

describe('the chain review feed', () => {
  test('merges every branch of MY chain and nobody else\'s', async () => {
    await seedReviews(andheri._id, 2, 'A');
    await seedReviews(bandra._id, 2, 'B');
    await seedReviews(foreign._id, 5, 'X');

    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });

    const names = res.body.reviews.map((r) => r.name);
    assert.equal(names.length, 4, 'exactly my two branches');
    assert.equal(names.some((n) => n.startsWith('X')), false, "another chain's reviews leaked in");
  });

  test('view-only branches still READ — access only limits writes', async () => {
    // Bandra is view-only for this chain. A CMO must still see its reviews;
    // view-only means they cannot change that branch, not that it is invisible.
    await seedReviews(bandra._id, 3, 'B');
    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.reviews.length, 3);
  });

  test('every row says which branch it came from', async () => {
    await seedReviews(andheri._id, 1, 'A');
    const res = mkRes();
    await listChainReviews(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.reviews[0].branchName, 'Andheri');
  });

  test('PAGINATION is across the chain, not per branch', async () => {
    // The reason this is one $in query. With 6 reviews spread over two
    // branches, page 1 at limit 4 must be the 4 newest IN THE CHAIN — not 4
    // from each branch, and not the newest 4 of one branch.
    await seedReviews(andheri._id, 3, 'A');   // Jan 1,2,3
    await seedReviews(bandra._id, 3, 'B');    // Jan 1,2,3
    const p1 = mkRes();
    await listChainReviews(asOwner(mine, { limit: '4' }), p1, (e) => { throw e; });
    assert.equal(p1.body.reviews.length, 4);

    const p2 = mkRes();
    await listChainReviews(asOwner(mine, { limit: '4', skip: '4' }), p2, (e) => { throw e; });
    assert.equal(p2.body.reviews.length, 2, 'the remaining two, not another four');

    const seen = new Set([...p1.body.reviews, ...p2.body.reviews].map((r) => String(r._id)));
    assert.equal(seen.size, 6, 'no row appears on two pages and none is lost');
  });

  test('a chain with no branches returns empty, not everything', async () => {
    const empty = await RestaurantGroup.create({
      name: 'New chain', owner: { name: 'N', email: 'n@x.com', phone: '3', passwordHash: 'h' }, branches: [],
    });
    await seedReviews(andheri._id, 2, 'A');
    const res = mkRes();
    await listChainReviews(asOwner(empty), res, (e) => { throw e; });
    // An empty $in must not degrade into an unscoped query.
    assert.deepEqual(res.body.reviews, []);
  });
});

describe('the chain leads inbox', () => {
  test('is scoped the same way', async () => {
    await CateringLead.create({ restaurantId: andheri._id, name: 'Mine', phone: '1', people: 20 });
    await CateringLead.create({ restaurantId: foreign._id, name: 'Theirs', phone: '2', people: 30 });
    const res = mkRes();
    await listChainLeads(asOwner(mine), res, (e) => { throw e; });
    assert.equal(res.body.leads.length, 1);
    assert.equal(res.body.leads[0].name, 'Mine');
  });
});
