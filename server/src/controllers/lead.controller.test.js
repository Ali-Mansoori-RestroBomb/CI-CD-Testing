/**
 * lead.controller.test.js
 *
 * F5: listLeads' default sort was { stageEnteredAt: -1, createdAt: -1 }, which is
 * not unique — stageEnteredAt defaults to Date.now, so a bulk import (or several
 * leads moved into a pipeline stage in the same request burst) creates many exact
 * ties on both fields. Skip-based paging over a non-unique sort can both repeat
 * and *silently skip* documents between pages; the client's seenIds guard papers
 * over repeats, but a skipped lead never appears on the Kanban and nothing
 * reports it. Appending `_id: -1` makes the ordering total.
 */
import { describe, test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import supertestP from 'supertest';

describe('lead.controller listLeads — tied stageEnteredAt paging', () => {
  let mongoServer, app, Lead;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());

    Lead = (await import('../models/Lead.js')).default;
    const { listLeads } = await import('./lead.controller.js');

    app = express();
    app.use(express.json());
    app.get('/leads', listLeads);
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    for (const coll of Object.values(mongoose.connection.collections)) {
      await coll.deleteMany({});
    }
  });

  test('every lead in a tied-stageEnteredAt batch is returned exactly once across pages', async () => {
    // Raw driver insert (bypasses the Mongoose timestamps plugin) so every doc
    // gets the exact same stageEnteredAt AND createdAt — the worst case for a
    // non-unique sort, e.g. a CSV bulk import landing in one instant.
    const tiedAt = new Date('2026-01-01T00:00:00.000Z');
    const count = 25;
    const docs = Array.from({ length: count }).map((_, i) => ({
      name: `Bulk Lead ${i}`,
      restaurantName: `Bulk Cafe ${i}`,
      pipelineStatus: 'new',
      source: 'manual',
      stageEnteredAt: tiedAt,
      createdAt: tiedAt,
      updatedAt: tiedAt,
    }));
    await Lead.collection.insertMany(docs);

    const limit = 10;
    const seen = new Set();
    let page = 1;
    let total = null;
    let safety = 0;

    while (true) {
      const res = await supertestP(app).get('/leads').query({ page, limit });
      assert.equal(res.status, 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
      if (total == null) total = res.body.total;
      assert.equal(total, count, `total should reflect all ${count} seeded leads`);

      for (const lead of res.body.items) {
        assert.ok(!seen.has(lead._id), `lead ${lead._id} was returned more than once (page ${page}) — non-unique sort repeated a row`);
        seen.add(lead._id);
      }

      if (page * limit >= total || res.body.items.length === 0) break;
      page += 1;
      assert.ok(++safety < 20, 'paging did not terminate — check the loop bound');
    }

    assert.equal(seen.size, count, `expected all ${count} tied leads to be returned exactly once across pages, got ${seen.size} — a skip means a lead silently vanished from the Kanban`);
  });
});
