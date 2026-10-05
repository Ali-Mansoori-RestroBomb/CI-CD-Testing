import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod, ctrl, Bill, billDeps;
const RID = new mongoose.Types.ObjectId();
const puts = [];
before(async () => {
  mongod = await MongoMemoryServer.create({ binary: { systemBinary: process.env.MONGOMS_SYSTEM_BINARY || undefined } });
  await mongoose.connect(mongod.getUri(), { dbName: 'billFiles' });
  ctrl = await import('./bills.controller.js');
  Bill = (await import('../../models/v2/SupplierInvoice.js')).default;
  ({ billDeps } = await import('../../services/v2/billDeps.js'));
});
after(async () => { await mongoose.disconnect(); await mongod.stop(); });
beforeEach(async () => {
  puts.length = 0;
  billDeps.putObject = async ({ key, contentType }) => { puts.push({ key, contentType }); return `https://cdn.test/${key}`; };
  await Bill.deleteMany({});
});

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } });
const run = async (fn, { params = {}, file } = {}) => {
  const res = mockRes();
  await fn({ params: { restaurantId: String(RID), ...params }, body: {}, query: {}, file, user: { restaurantId: String(RID), id: 'u1', role: 'owner' } }, res, (e) => { throw e; });
  return res;
};
const jpeg = (txt = 'a') => ({ buffer: Buffer.from(txt), mimetype: 'image/jpeg', originalname: 'bill.jpg', size: txt.length });

test('stores a file under an unguessable per-restaurant key and records its hash', async () => {
  const bill = await Bill.create({ restaurantId: RID, source: 'upload' });
  const r = await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg() });
  assert.equal(r.statusCode, 201);
  assert.match(puts[0].key, new RegExp(`^supplier-bills/${RID}/[0-9a-f-]{36}\\.jpg$`));
  const f = r.body.bill.files[0];
  assert.deepEqual([f.contentType, f.bytes, f.name, f.sha256.length], ['image/jpeg', 1, 'bill.jpg', 64]);
  assert.equal(r.body.duplicateOf, null);
});

test('the same file on another live bill is flagged, not refused', async () => {
  const first = await Bill.create({ restaurantId: RID, invoiceNumber: 'Z-9', status: 'posted' });
  await run(ctrl.addBillFile, { params: { billId: String(first._id) }, file: jpeg('same') }).catch(() => {});
  // posted bills are not editable, so seed the hash directly:
  await Bill.updateOne({ _id: first._id }, { $push: { files: { url: 'u', key: 'k', contentType: 'image/jpeg', sha256: (await import('node:crypto')).createHash('sha256').update('same').digest('hex') } } });
  const second = await Bill.create({ restaurantId: RID });
  const r = await run(ctrl.addBillFile, { params: { billId: String(second._id) }, file: jpeg('same') });
  assert.deepEqual(r.body.duplicateOf, { id: String(first._id), invoiceNumber: 'Z-9', status: 'posted' });
});

test('limits: type, image size, count, editable status, missing file', async () => {
  const bill = await Bill.create({ restaurantId: RID });
  const id = String(bill._id);
  const bad = await run(ctrl.addBillFile, { params: { billId: id }, file: { ...jpeg(), mimetype: 'image/heic', originalname: 'x.heic' } });
  assert.deepEqual([bad.statusCode, bad.body.error], [400, 'Upload a JPEG, PNG, WebP or PDF file']);
  const big = await run(ctrl.addBillFile, { params: { billId: id }, file: { ...jpeg(), size: 6 * 1024 * 1024 } });
  assert.deepEqual([big.statusCode, big.body.error], [400, 'This photo is too large — retake it or upload a smaller one']);
  const none = await run(ctrl.addBillFile, { params: { billId: id } });
  assert.deepEqual([none.statusCode, none.body.error], [400, 'Add a photo or PDF of the bill first']);
  const pdf = await run(ctrl.addBillFile, { params: { billId: id }, file: { buffer: Buffer.from('%PDF'), mimetype: 'application/octet-stream', originalname: 'bill.PDF', size: 4 } });
  assert.equal(pdf.statusCode, 201);
  assert.equal(pdf.body.bill.files[0].contentType, 'application/pdf');
  for (let i = 0; i < 4; i += 1) await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg(`p${i}`) });
  const sixth = await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg('six') });
  assert.deepEqual([sixth.statusCode, sixth.body.error], [400, 'A bill can have at most 5 files']);
  await Bill.updateOne({ _id: bill._id }, { $set: { status: 'posted' } });
  const posted = await run(ctrl.addBillFile, { params: { billId: id }, file: jpeg('late') });
  assert.equal(posted.statusCode, 409);
});

test('storage not configured is a 503 with a readable message', async () => {
  billDeps.putObject = async () => { throw new Error('No object storage configured'); };
  const bill = await Bill.create({ restaurantId: RID });
  const r = await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg() });
  assert.deepEqual([r.statusCode, r.body.error], [503, 'Bill storage is not configured']);
});

test('remove a file by index', async () => {
  const bill = await Bill.create({ restaurantId: RID });
  await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg('one') });
  await run(ctrl.addBillFile, { params: { billId: String(bill._id) }, file: jpeg('two') });
  const r = await run(ctrl.removeBillFile, { params: { billId: String(bill._id), index: '0' } });
  assert.equal(r.body.bill.files.length, 1);
  assert.equal(r.body.bill.files[0].bytes, 3);
  const bad = await run(ctrl.removeBillFile, { params: { billId: String(bill._id), index: '7' } });
  assert.equal(bad.statusCode, 404);
});
