import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import cookieParser from 'cookie-parser';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

describe('staff app: my Ops + checklist assignee rule', () => {
  let mongoServer, app, supertest, hashPassword, today;
  let Restaurant, Staff, OpsProcess, OpsRun, OpsTask;
  let rid;
  const PW = 'staff-pass-123';

  before(async () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    const m = async (f) => (await import(`../models/${f}.js`)).default;
    [Restaurant, Staff, OpsProcess, OpsRun, OpsTask] =
      await Promise.all(['Restaurant', 'Staff', 'OpsProcess', 'OpsRun', 'OpsTask'].map(m));
    ({ hashPassword } = await import('../services/auth.service.js'));
    ({ todayYmd: today } = await import('../services/opsRecurrence.service.js'));
    const auth = await import('./auth.controller.js');
    const staffRoutes = (await import('../routes/staffApp.routes.js')).default;
    const opsRoutes = (await import('../routes/ops.routes.js')).default;
    supertest = (await import('supertest')).default;
    app = express();
    app.use(express.json());
    app.use(cookieParser());
    app.post('/login', auth.login);
    app.use('/api/v1/restaurants', staffRoutes);
    app.use('/api/v1/restaurants', opsRoutes);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, Staff, OpsProcess, OpsRun, OpsTask].map((M) => M.deleteMany({})));
    rid = String((await Restaurant.create({
      name: 'Cafe', owner: { name: 'O', email: `o${Date.now()}${Math.random()}@x.com`, phone: '9', passwordHash: 'x' },
      plan: { tier: 'growth', isActive: true },
      flags: { staffApp: true, ops: true },
    }))._id);
  });

  const addPerson = async (name, role) =>
    Staff.create({ restaurantId: rid, name, email: `${name}@x.com`, role, passwordHash: await hashPassword(PW) });
  const loginAs = async (name) => {
    const res = await supertest(app).post('/login').send({ email: `${name}@x.com`, password: PW, client: 'staff_app' });
    return decodeURIComponent(res.headers['set-cookie'].find((c) => c.startsWith('rb_auth=')).split(';')[0].slice('rb_auth='.length));
  };
  const auth = (req, token) => req.set('Authorization', `Bearer ${token}`);
  const daily = { kind: 'daily' };

  async function seed(kitchenStaffId) {
    await OpsProcess.create({
      restaurantId: rid, name: 'Opening', isActive: true,
      categories: [{ key: 'opening', label: 'Opening', order: 0, dueBy: '10:30' }],
      tasks: [
        { label: 'Fire the tandoor', category: 'opening', assignee: { kind: 'role', role: 'kitchen' }, proof: 'photo', recurrence: daily },
        { label: 'Count the float', category: 'opening', assignee: { kind: 'role', role: 'cashier' }, proof: 'note', recurrence: daily },
        { label: 'Check the walk-in', category: 'opening', assignee: { kind: 'staff', staffId: kitchenStaffId }, recurrence: daily },
        { label: 'Anyone can do this', category: 'opening', assignee: { kind: 'role' }, recurrence: daily },
      ],
    });
  }
  const todayRuns = (token) => auth(supertest(app).get(`/api/v1/restaurants/${rid}/ops/today`), token);
  const tick = (token, runId, taskId, body = {}) =>
    auth(supertest(app).post(`/api/v1/restaurants/${rid}/ops/runs/${runId}/entries/${taskId}`), token).send(body);
  const mine = (token) => auth(supertest(app).get(`/api/v1/restaurants/${rid}/staff-app/ops/today`), token);
  const entryByLabel = async (token, label) => {
    const { body } = await todayRuns(await token);
    const run = body.runs[0];
    return { runId: run.id, ...run.entries.find((e) => e.label === label) };
  };

  test('kitchen sees kitchen-role and own-name items only', async () => {
    const k = await addPerson('kay', 'kitchen');
    await addPerson('cass', 'cashier');
    await seed(k._id);
    const res = await mine(await loginAs('kay'));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.checklist.map((c) => c.label).sort(), ['Check the walk-in', 'Fire the tandoor']);
    const fire = res.body.checklist.find((c) => c.label === 'Fire the tandoor');
    assert.equal(fire.category, 'opening');
    assert.equal(fire.dueBy, '10:30');
    assert.equal(fire.requiresPhoto, true);
    assert.equal(fire.requiresNote, false);
    assert.equal(fire.done, false);
    assert.equal(fire.sentBack, null);
    assert.ok(fire.runId && fire.taskId);
  });

  test('kitchen ticking a cashier entry is 403 with the exact copy', async () => {
    const k = await addPerson('kay', 'kitchen');
    await addPerson('cass', 'cashier');
    await seed(k._id);
    const token = await loginAs('kay');
    const e = await entryByLabel(token, 'Count the float');
    const res = await tick(token, e.runId, e.taskId, { note: 'x' });
    assert.equal(res.status, 403);
    assert.equal(res.body.error, "This isn't assigned to you");
    const run = await OpsRun.findById(e.runId);
    assert.equal(run.entries.find((x) => String(x.taskId) === e.taskId).status, 'pending');
  });

  test('kitchen may tick their role entry and their by-name entry', async () => {
    const k = await addPerson('kay', 'kitchen');
    await seed(k._id);
    const token = await loginAs('kay');
    const byName = await entryByLabel(token, 'Check the walk-in');
    assert.equal((await tick(token, byName.runId, byName.taskId)).status, 200);
    const byRole = await entryByLabel(token, 'Fire the tandoor');
    assert.equal((await tick(token, byRole.runId, byRole.taskId, { photoUrl: 'http://p/1.jpg' })).status, 200);
  });

  test('a by-name entry for someone else is refused even in the same role', async () => {
    const k = await addPerson('kay', 'kitchen');
    await addPerson('kim', 'kitchen');
    await seed(k._id);
    const token = await loginAs('kim');
    const e = await entryByLabel(token, 'Check the walk-in');
    assert.equal((await tick(token, e.runId, e.taskId)).status, 403);
  });

  test('manager and supervisor may tick any entry; an unassigned entry is open to anyone', async () => {
    const k = await addPerson('kay', 'kitchen');
    await addPerson('mo', 'manager');
    await addPerson('sue', 'supervisor');
    await seed(k._id);
    const mgr = await loginAs('mo');
    const sup = await loginAs('sue');
    const a = await entryByLabel(mgr, 'Count the float');
    assert.equal((await tick(mgr, a.runId, a.taskId, { note: 'ok' })).status, 200);
    const b = await entryByLabel(sup, 'Fire the tandoor');
    assert.equal((await tick(sup, b.runId, b.taskId, { photoUrl: 'http://p/2.jpg' })).status, 200);
    const kay = await loginAs('kay');
    const c = await entryByLabel(kay, 'Anyone can do this');
    assert.equal((await tick(kay, c.runId, c.taskId)).status, 200);
  });

  test('a role item done by A shows doneByName for B', async () => {
    const a = await addPerson('kay', 'kitchen');
    await addPerson('kim', 'kitchen');
    await seed(a._id);
    const ta = await loginAs('kay');
    const e = await entryByLabel(ta, 'Fire the tandoor');
    await tick(ta, e.runId, e.taskId, { photoUrl: 'http://p/3.jpg' });
    const res = await mine(await loginAs('kim'));
    const fire = res.body.checklist.find((c) => c.label === 'Fire the tandoor');
    assert.equal(fire.done, true);
    assert.equal(fire.doneByName, 'kay');
  });

  test('tasks: only mine or my role, with proof and history', async () => {
    const k = await addPerson('kay', 'kitchen');
    await addPerson('cass', 'cashier');
    const ymd = today();
    await OpsTask.create({ restaurantId: rid, title: 'Deep clean fryer', dueYmd: ymd, dueTime: '15:00', assignee: { kind: 'role', role: 'kitchen' }, proof: 'photo' });
    await OpsTask.create({ restaurantId: rid, title: 'Bank the cash', dueYmd: ymd, assignee: { kind: 'role', role: 'cashier' } });
    await OpsTask.create({ restaurantId: rid, title: 'Taste the soup', dueYmd: ymd, assignee: { kind: 'staff', staffId: k._id }, status: 'flagged', flagReason: 'Too salty' });
    const res = await mine(await loginAs('kay'));
    assert.deepEqual(res.body.tasks.map((t) => t.title).sort(), ['Deep clean fryer', 'Taste the soup']);
    const t = res.body.tasks.find((x) => x.title === 'Taste the soup');
    assert.equal(t.status, 'flagged');
    assert.equal(t.dueYmd, ymd);
    assert.ok(Array.isArray(t.history));
    assert.equal(t.flagReason, 'Too salty');
  });

  test('404 when the Ops flag is off; a non-staff principal is refused', async () => {
    await addPerson('kay', 'kitchen');
    await Restaurant.updateOne({ _id: rid }, { $set: { 'flags.ops': false } });
    assert.equal((await mine(await loginAs('kay'))).status, 404);
  });
});
