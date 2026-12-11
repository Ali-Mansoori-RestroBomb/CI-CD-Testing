import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

/**
 * Two faults no service test could see. A cron called from server.js without an
 * import only throws where crons run: production, not `npm run dev`
 * (DISABLE_CRONS=1). And the goal controllers once spread req.body after the
 * URL's restaurantId, so a body could aim the write at another store.
 */
describe('B7.3 goals wiring', () => {
  test('every start*Cron server.js calls is imported', () => {
    const src = readFileSync(new URL('../../../../server.js', import.meta.url), 'utf8');
    const imports = [...src.matchAll(/^import\s*\{([^}]*)\}\s*from/gm)]
      .flatMap((m) => m[1].split(',').map((s) => s.trim().split(/\s+as\s+/).pop()));
    const body = src.replace(/^import[^\n]*\n/gm, '');
    const called = [...new Set([...body.matchAll(/\b(start\w*Cron)\(/g)].map((m) => m[1]))];
    assert.ok(called.includes('startChotuGoalProgressCron'));
    const missing = called.filter((name) => !imports.includes(name));
    assert.deepEqual(missing, []);
  });

  describe('a request body cannot choose the outlet', () => {
    let mongod; let ChotuGoal; let ctrl;
    const mine = new mongoose.Types.ObjectId();
    const theirs = new mongoose.Types.ObjectId();

    const call = async (fn, req) => {
      const out = { status: 200, body: null };
      const res = {
        status(code) { out.status = code; return this; },
        json(body) { out.body = body; return this; },
      };
      await fn(req, res, (err) => { throw err; });
      return out;
    };
    const goal = {
      type: 'revenue', title: 'Mine', target: 1000, startDay: '2026-11-01', endDay: '2026-11-30',
    };

    before(async () => {
      mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
      await mongoose.connect(mongod.getUri());
      ChotuGoal = (await import('../../../models/ChotuGoal.js')).default;
      ctrl = await import('../../../controllers/chotu.controller.js');
    });
    after(async () => {
      await mongoose.disconnect();
      await mongod.stop();
    });

    test('create ignores restaurantId and createdBy in the body', async () => {
      const out = await call(ctrl.createGoal, {
        params: { restaurantId: String(mine) },
        user: { id: String(mine) },
        body: { ...goal, restaurantId: String(theirs), createdBy: String(theirs) },
      });
      assert.equal(out.status, 201);
      const stored = await ChotuGoal.findById(out.body.goal.id).lean();
      assert.equal(String(stored.restaurantId), String(mine));
      assert.equal(String(stored.createdBy), String(mine));
      assert.equal(await ChotuGoal.countDocuments({ restaurantId: theirs }), 0);
    });

    test('update cannot reach another store through the body', async () => {
      const victim = await ChotuGoal.create({ ...goal, title: 'Theirs', restaurantId: theirs, createdBy: theirs });
      const own = await ChotuGoal.create({ ...goal, restaurantId: mine, createdBy: mine });
      const out = await call(ctrl.updateGoal, {
        params: { restaurantId: String(mine), id: String(own._id) },
        user: { id: String(mine) },
        body: { title: 'Changed', restaurantId: String(theirs), goalId: String(victim._id) },
      });
      assert.equal(out.status, 200);
      assert.equal((await ChotuGoal.findById(victim._id).lean()).title, 'Theirs');
      assert.equal((await ChotuGoal.findById(own._id).lean()).title, 'Changed');
    });

    test('a goal the nightly job cannot compute is refused', async () => {
      const req = (body) => ({ params: { restaurantId: String(mine) }, user: { id: String(mine) }, body });
      const noTarget = await call(ctrl.createGoal, req({ ...goal, target: null }));
      assert.equal(noTarget.status, 400);
      const noDay = await call(ctrl.createGoal, req({ ...goal, type: 'weak_period' }));
      assert.equal(noDay.status, 400);
      const ok = await call(ctrl.createGoal, req({ ...goal, type: 'weak_period', params: { weekday: 0 } }));
      assert.equal(ok.status, 201);
    });
  });
});
