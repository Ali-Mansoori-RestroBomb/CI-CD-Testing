process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(40);

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import jwt from 'jsonwebtoken';
import { MongoMemoryServer } from 'mongodb-memory-server';

const token = (role = 'root', permissions = []) =>
  jwt.sign({ id: '000000000000000000000001', role, permissions }, process.env.JWT_SECRET);

describe('menu extraction routes', () => {
  let mongoServer, app, request, Restaurant, MenuExtraction, MenuItem, deps, rid;

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    // authenticate() re-reads Admin.isActive for admin tokens, so the token's admin must exist.
    await (await import('../models/Admin.js')).default.create({ _id: '000000000000000000000001', username: 'fixture', email: 'fixture@rb.com', displayName: 'Fixture', passwordHash: 'h', role: 'support' });
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuExtraction = (await import('../models/MenuExtraction.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    ({ deps } = await import('../services/menuExtraction/deps.js'));
    const { default: supertest } = await import('supertest');
    const superadminRouter = (await import('../routes/superadmin.routes.js')).default;
    app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/superadmin', superadminRouter);
    request = () => supertest(app);
  });
  after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

  beforeEach(async () => {
    process.env.MENU_EXTRACTION_ENABLED = 'true';
    await Promise.all([Restaurant.deleteMany({}), MenuExtraction.deleteMany({}), MenuItem.deleteMany({})]);
    const r = await Restaurant.create({
      name: 'Kebabji', slug: `keb-${Date.now()}`, orderType: 'delivery',
      owner: { name: 'O', email: `k${Date.now()}@x.com`, phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'starter', isActive: true },
    });
    rid = String(r._id);
    deps.putObject = async ({ key }) => `https://cdn.test/${key}`;
    deps.fetchBytes = async () => Buffer.from('refetched');
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [],
      items: [{ ref: 'i1', category_name: 'Starters', name: 'Tikka', price: 280, is_veg: true, confidence: 0.9, variants: [], warnings: [] }],
      usage: { cost_usd: 0.002, tokens_in: 1, tokens_out: 1 } });
  });

  const base = () => `/superadmin/restaurants/${rid}/menu-extractions`;
  const auth = (t = token()) => ({ Authorization: `Bearer ${t}` });
  async function waitForStatus(id, status) {
    for (let i = 0; i < 100; i++) {
      const job = await MenuExtraction.findById(id).lean();
      if (job?.status === status) return job;
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error(`job never reached ${status}`);
  }
  const upload = (req, files) => files.reduce((r, [buf, name]) => r.attach('files', buf, name), req);

  test('flag off → 404 on every route', async () => {
    process.env.MENU_EXTRACTION_ENABLED = 'false';
    const res = await request().get(base()).set(auth());
    assert.equal(res.status, 404);
  });

  test('admin without restaurants permission → 403', async () => {
    const res = await request().get(base()).set(auth(token('support', ['dashboard'])));
    assert.equal(res.status, 403);
  });

  test('upload → 202, runs extraction, GET shows annotated rows', async () => {
    await MenuItem.create({ restaurantId: rid, name: 'tikka', category: 'STARTERS', price: 250 });
    const res = await upload(request().post(base()).set(auth()),
      [[Buffer.from('jpeg-bytes'), 'p1.jpg']]);
    assert.equal(res.status, 202);
    await waitForStatus(res.body.id, 'review');
    const got = await request().get(`${base()}/${res.body.id}`).set(auth());
    assert.equal(got.status, 200);
    assert.equal(got.body.job.files[0].status, 'done');
    assert.equal(got.body.job.files[0].url.startsWith('https://cdn.test/menu-extractions/'), true);
    assert.equal(got.body.rows.length, 1);
    assert.equal(got.body.rows[0].match, 'update');
    assert.equal(got.body.rows[0].category, 'STARTERS');
  });

  test('identical files in one upload are extracted once', async () => {
    let calls = 0;
    const real = deps.extract;
    deps.extract = async (b) => { calls++; return real(b); };
    const res = await upload(request().post(base()).set(auth()),
      [[Buffer.from('same'), 'a.jpg'], [Buffer.from('same'), 'b.jpg']]);
    assert.equal(res.body.skippedDuplicates, 1);
    await waitForStatus(res.body.id, 'review');
    assert.equal(calls, 1);
  });

  test('HEIC as octet-stream accepted; gif refused', async () => {
    const ok = await request().post(base()).set(auth())
      .attach('files', Buffer.from('heic'), { filename: 'IMG_1.HEIC', contentType: 'application/octet-stream' });
    assert.equal(ok.status, 202);
    await waitForStatus(ok.body.id, 'review');
    const bad = await request().post(base()).set(auth())
      .attach('files', Buffer.from('gif'), { filename: 'x.gif', contentType: 'image/gif' });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.code, 'INVALID_FILE_TYPE');
  });

  test('no files → 400 NO_FILES; storage missing → 503', async () => {
    const none = await request().post(base()).set(auth());
    assert.equal(none.status, 400);
    deps.putObject = async () => { throw new Error('No object storage configured'); };
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    assert.equal(res.status, 503);
  });

  test('retry re-runs a failed file from storage', async () => {
    deps.extract = async () => ({ ok: false, error_code: 'rate_limited' });
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    deps.extract = async (b) => {
      assert.equal(b.data_b64, Buffer.from('refetched').toString('base64'));
      return { ok: true, page_quality: { legible: true, issues: [] }, categories: [], items: [], usage: { cost_usd: 0 } };
    };
    const retry = await request().post(`${base()}/${res.body.id}/files/0/retry`).set(auth());
    assert.equal(retry.status, 202);
    const job = await waitForStatus(res.body.id, 'review');
    assert.equal(job.files[0].status, 'done');
    assert.equal(job.files[0].attempts, 2);
  });

  test('retry of a done file → 409', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    const retry = await request().post(`${base()}/${res.body.id}/files/0/retry`).set(auth());
    assert.equal(retry.status, 409);
  });

  test('draft PATCH is returned by GET instead of fresh rows', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    const { body } = await request().get(`${base()}/${res.body.id}`).set(auth());
    const edited = body.rows.map((r) => ({ ...r, name: 'Paneer Tikka' }));
    const patch = await request().patch(`${base()}/${res.body.id}/draft`).set(auth()).send({ rows: edited });
    assert.equal(patch.status, 200);
    const again = await request().get(`${base()}/${res.body.id}`).set(auth());
    assert.equal(again.body.rows[0].name, 'Paneer Tikka');
  });

  test('another restaurant cannot read the job', async () => {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    const other = new mongoose.Types.ObjectId();
    const got = await request().get(`/superadmin/restaurants/${other}/menu-extractions/${res.body.id}`).set(auth());
    assert.equal(got.status, 404);
  });

  async function readyJob() {
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    await waitForStatus(res.body.id, 'review');
    return res.body.id;
  }

  test('commit while extracting → 409', async () => {
    deps.extract = () => new Promise(() => {}); // never resolves
    const res = await upload(request().post(base()).set(auth()), [[Buffer.from('x'), 'p.jpg']]);
    const c = await request().post(`${base()}/${res.body.id}/commit`).set(auth()).send({});
    assert.equal(c.status, 409);
    assert.match(c.body.error, /still running/i);
  });

  test('commit creates items stamped photo, records ConnectImport', async () => {
    const id = await readyJob();
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal(c.status, 200);
    assert.deepEqual({ created: c.body.created, updated: c.body.updated, skipped: c.body.skipped }, { created: 1, updated: 0, skipped: 0 });
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Tikka' }).lean();
    assert.equal(item.dataOrigin.kind, 'photo');
    const ConnectImport = (await import('../models/ConnectImport.js')).default;
    const ci = await ConnectImport.findById(item.dataOrigin.importId).lean();
    assert.equal(ci.posSource, 'photo');
    assert.equal(ci.counts.menuItemsIngested, 1);
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'committed');
  });

  test('double commit writes once', async () => {
    const id = await readyJob();
    const [a, b] = await Promise.all([
      request().post(`${base()}/${id}/commit`).set(auth()).send({}),
      request().post(`${base()}/${id}/commit`).set(auth()).send({}),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 1);
  });

  test('unknown veg or missing price on an included row blocks commit', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const rows = body.rows.map((r) => ({ ...r, isVeg: null }));
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows });
    assert.equal(c.status, 400);
    assert.deepEqual(c.body.blockers, { noPrice: 0, vegUnknown: 1, duplicate: 0 });
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'review');
  });

  test('excluded rows are skipped', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: body.rows.map((r) => ({ ...r, include: false })) });
    assert.equal(c.status, 200);
    assert.equal(c.body.skipped, 1);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
  });

  test('undo deletes created items and restores updated ones', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Tikka', category: 'Starters', price: 250 });
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [], items: [
      { ref: 'a', category_name: 'Starters', name: 'Tikka', price: 280, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
      { ref: 'b', category_name: 'Breads', name: 'Naan', price: 40, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
    ], usage: { cost_usd: 0 } });
    const id = await readyJob();
    await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 280);

    const u = await request().post(`${base()}/${id}/undo`).set(auth());
    assert.equal(u.status, 200);
    assert.deepEqual(u.body, { deleted: 1, restored: 1 });
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid, name: 'Naan' }), 0);
    assert.equal((await MenuItem.findById(existing._id).lean()).price, 250);
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'undone');
  });

  test('undo refused once an order references a created item', async () => {
    const id = await readyJob();
    await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    const item = await MenuItem.findOne({ restaurantId: rid, name: 'Tikka' }).lean();
    const Order = (await import('../models/Order.js')).default;
    await Order.collection.insertOne({ restaurantId: new mongoose.Types.ObjectId(rid), items: [{ menuItemId: item._id }] });
    const u = await request().post(`${base()}/${id}/undo`).set(auth());
    assert.equal(u.status, 409);
    assert.equal(await MenuItem.countDocuments({ _id: item._id }), 1);
  });

  test('commit that fails midway discards created items and a retry creates them fresh', async () => {
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [], items: [
      { ref: 'a', category_name: 'Starters', name: 'Tikka', price: 280, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
      { ref: 'b', category_name: 'Breads', name: 'Naan', price: 40, is_veg: true, confidence: 0.9, variants: [], warnings: [] },
    ], usage: { cost_usd: 0 } });
    const id = await readyJob();
    const realCreate = MenuItem.create;
    let calls = 0;
    MenuItem.create = async function (...a) {
      if (++calls === 2) throw new Error('boom');
      return realCreate.apply(this, a);
    };
    let c;
    try { c = await request().post(`${base()}/${id}/commit`).set(auth()).send({}); } finally { MenuItem.create = realCreate; }
    assert.equal(c.status, 500);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
    const job = await MenuExtraction.findById(id).lean();
    assert.equal(job.status, 'review');
    assert.equal(job.commit?.connectImportId, undefined);
    const ConnectImport = (await import('../models/ConnectImport.js')).default;
    const cis = await ConnectImport.find({ restaurantId: rid, posSource: 'photo' }).lean();
    assert.deepEqual(cis.map((x) => x.status), ['failed']);

    const retry = await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal(retry.status, 200);
    assert.deepEqual({ created: retry.body.created, updated: retry.body.updated }, { created: 2, updated: 0 });
  });

  const extractItems = (items) => {
    deps.extract = async () => ({ ok: true, page_quality: { legible: true, issues: [] }, categories: [],
      items: items.map((it, i) => ({ ref: `r${i}`, category_name: 'Starters', is_veg: true, confidence: 0.9, variants: [], warnings: [], ...it })),
      usage: { cost_usd: 0 } });
  };

  test('photo update changes only price/veg/description — every other live setting survives', async () => {
    const existing = await MenuItem.create({
      restaurantId: rid, name: 'Tikka', category: 'Starters', price: 250, isVeg: false, description: 'Smoky',
      isJain: true, isVegan: true, spiceLevel: 'hot', prepTime: 25, sortOrder: 7, courseOrder: 1,
      stockTrackingEnabled: true, dailyStock: 30, stockRemaining: 12, isChefSpecial: true, isTodaysSpecial: true,
      isManualBestseller: true, isLimitedTime: true, stationName: 'Tandoor', imageUrl: 'https://img/x.jpg',
      ingredients: 'paneer', allergens: ['dairy'], tasteProfile: 'smoky',
    });
    extractItems([{ name: 'Tikka', price: 280, description: null, is_veg: true }]);
    const id = await readyJob();
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    assert.equal(c.status, 200);
    assert.equal(c.body.updated, 1);
    const after = await MenuItem.findById(existing._id).lean();
    assert.equal(after.price, 280);
    assert.equal(after.isVeg, true);
    const kept = ['description', 'isJain', 'isVegan', 'spiceLevel', 'prepTime', 'sortOrder', 'courseOrder',
      'stockTrackingEnabled', 'dailyStock', 'stockRemaining', 'isChefSpecial', 'isTodaysSpecial', 'isManualBestseller',
      'isLimitedTime', 'stationName', 'imageUrl', 'ingredients', 'allergens', 'tasteProfile'];
    const before = existing.toObject();
    for (const k of kept) assert.deepEqual(after[k], before[k], k);
    const job = await MenuExtraction.findById(id).lean();
    assert.deepEqual(Object.keys(job.commit.updatedSnapshots[0].before).sort(), ['isVeg', 'price']);

    const u = await request().post(`${base()}/${id}/undo`).set(auth());
    assert.equal(u.status, 200);
    const restored = await MenuItem.findById(existing._id).lean();
    assert.equal(restored.price, 250);
    assert.equal(restored.isVeg, false);
    for (const k of kept) assert.deepEqual(restored[k], before[k], k);
  });

  test('plain-priced photo row never touches an existing item\'s size prices; the row is warned', async () => {
    const variants = [{ key: 'half', label: 'Half', price: 150 }, { key: 'full', label: 'Full', price: 280 }];
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Dal', category: 'Starters', price: 150,
      priceVariants: variants, variantType: 'portion', isVeg: false });
    extractItems([{ name: 'Dal', price: 200, is_veg: true, description: 'Slow cooked' }]);
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    assert.ok(body.rows[0].warnings.includes('existing_variants_kept'));
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: body.rows });
    assert.equal(c.status, 200);
    const after = await MenuItem.findById(existing._id).lean();
    assert.equal(after.price, 150);
    assert.deepEqual(after.priceVariants.map(({ key, label, price }) => ({ key, label, price })), variants);
    assert.equal(after.variantType, 'portion');
    assert.equal(after.isVeg, true);
    assert.equal(after.description, 'Slow cooked');

    await request().post(`${base()}/${id}/undo`).set(auth());
    const restored = await MenuItem.findById(existing._id).lean();
    assert.equal(restored.isVeg, false);
    assert.equal(restored.description, null);
    assert.equal(restored.price, 150);
    assert.equal(restored.priceVariants.length, 2);
  });

  test('photo row with variants on a plain existing item writes variants with price = first variant', async () => {
    const existing = await MenuItem.create({ restaurantId: rid, name: 'Dal', category: 'Starters', price: 120, prepTime: 40 });
    extractItems([{ name: 'Dal', price: null, variants: [{ key: 'half', label: 'Half', price: 160 }, { key: 'full', label: 'Full', price: 300 }] }]);
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: body.rows.map((r) => ({ ...r, include: true })) });
    assert.equal(c.status, 200);
    const after = await MenuItem.findById(existing._id).lean();
    assert.equal(after.price, 160);
    assert.deepEqual(after.priceVariants.map((v) => v.price), [160, 300]);
    assert.equal(after.variantType, 'portion');
    assert.equal(after.prepTime, 40);
  });

  test('₹0, empty, null-variant and unlabelled-variant rows are noPrice blockers', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const r0 = body.rows[0];
    const v = (over = {}) => ({ key: 'half', label: 'Half', price: 100, ...over });
    const bad = [
      { ...r0, price: 0 },
      { ...r0, price: '' },
      { ...r0, price: null, variants: [v({ price: null })] },
      { ...r0, price: null, variants: [v(), v({ key: 'full', price: null })] },
      { ...r0, price: null, variants: [v({ label: undefined }), v({ key: 'full', label: 'Full' })] },
    ];
    for (const row of bad) {
      const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: [row] });
      assert.equal(c.status, 400, JSON.stringify(row));
      assert.equal(c.body.blockers.noPrice, 1);
    }
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
  });

  test('a variant with no key or label never becomes the string "undefined"', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const row = { ...body.rows[0], price: 100, variants: [{ price: 100 }, { key: 'full', label: 'Full', price: 200 }] };
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows: [row] });
    assert.equal(c.status, 200);
    assert.equal(c.body.errors.length, 1);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid, 'priceVariants.key': 'undefined' }), 0);
    assert.equal(await MenuItem.countDocuments({ restaurantId: rid }), 0);
  });

  test('commit body: rows not an array, oversized, or with a non-object element → 400', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    for (const rows of ['nope', { a: 1 }, Array.from({ length: 2001 }, () => body.rows[0]), [body.rows[0], null], [body.rows[0], 'x'], [[1]]]) {
      const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows });
      assert.equal(c.status, 400);
      assert.equal(typeof c.body.error, 'string');
    }
    assert.equal((await MenuExtraction.findById(id).lean()).status, 'review');
  });

  test('two included rows for the same dish → 400 duplicate blocker', async () => {
    const id = await readyJob();
    const { body } = await request().get(`${base()}/${id}`).set(auth());
    const rows = [body.rows[0], { ...body.rows[0], rowId: 'x', name: ' TIKKA ', price: 300 }];
    const c = await request().post(`${base()}/${id}/commit`).set(auth()).send({ rows });
    assert.equal(c.status, 400);
    assert.deepEqual(c.body.blockers, { noPrice: 0, vegUnknown: 0, duplicate: 1 });
  });

  test('undo restores snapshots in reverse commit order', async () => {
    const item = await MenuItem.create({ restaurantId: rid, name: 'Tikka', category: 'Starters', price: 300 });
    const ConnectImport = (await import('../models/ConnectImport.js')).default;
    const ci = await ConnectImport.create({ restaurantId: rid, posSource: 'photo', status: 'completed' });
    const job = await MenuExtraction.create({ restaurantId: rid, status: 'committed', files: [], commit: {
      connectImportId: ci._id, created: 0, updated: 2, skipped: 0, committedAt: new Date(),
      updatedSnapshots: [{ menuItemId: item._id, before: { price: 100 } }, { menuItemId: item._id, before: { price: 200 } }],
    } });
    const u = await request().post(`${base()}/${job._id}/undo`).set(auth());
    assert.equal(u.status, 200);
    assert.equal((await MenuItem.findById(item._id).lean()).price, 100);
  });

  test('audit rows keep the controller details under details.after', async () => {
    const AuditLog = (await import('../models/AuditLog.js')).default;
    await AuditLog.deleteMany({});
    const id = await readyJob();
    await request().post(`${base()}/${id}/commit`).set(auth()).send({});
    await request().post(`${base()}/${id}/undo`).set(auth());
    const logs = await AuditLog.find({}).lean();
    const by = Object.fromEntries(logs.map((l) => [l.action, l.details]));
    assert.equal(String(by['menu_extraction.upload'].after.jobId), id);
    assert.equal(by['menu_extraction.upload'].after.files, 1);
    assert.deepEqual({ ...by['menu_extraction.commit'].after, jobId: String(by['menu_extraction.commit'].after.jobId) },
      { jobId: id, created: 1, updated: 0, skipped: 0, errors: 0 });
    assert.equal(by['menu_extraction.undo'].after.deleted, 1);
  });
});
