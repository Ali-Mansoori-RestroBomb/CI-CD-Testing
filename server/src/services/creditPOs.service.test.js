import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { findCreditPOs } from './creditPOs.service.js';

const at = (day, h = 6) => new Date(`2026-09-${String(day).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`);

describe('creditPOs.service', () => {
  let mongod, Restaurant, Supplier, PurchaseOrder, PurchaseOrderV2, rid, supplierId;

  before(async () => {
    mongod = await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Supplier = (await import('../models/Supplier.js')).default;
    PurchaseOrder = (await import('../models/PurchaseOrder.js')).default;
    PurchaseOrderV2 = (await import('../models/v2/PurchaseOrder.js')).default;
  });

  after(async () => {
    await mongoose.disconnect();
    await mongod.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Supplier.deleteMany({}),
      PurchaseOrder.deleteMany({}),
      PurchaseOrderV2.deleteMany({}),
    ]);

    // Create a restaurant and supplier
    const r = await Restaurant.create({ name: 'Test Cafe', owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, segment: 'cafe' });
    rid = r._id;

    const s = await Supplier.create({ restaurantId: rid, name: 'Supplier A' });
    supplierId = s._id;
  });

  test('(a) legacy unpaid received PO in range is returned with supplierId.name populated', async () => {
    // Create a legacy unpaid received PO in range
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1000,
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 1);
    assert.equal(String(result[0].supplierId._id), String(supplierId));
    assert.equal(result[0].supplierId.name, 'Supplier A');
    assert.equal(result[0].totalAmount, 1000);
  });

  test('(b) v2 unpaid PO with receivedAt in range is returned', async () => {
    // Create a v2 unpaid PO in range
    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 2000,
      poNumber: 'PO-0001',
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 1);
    assert.equal(String(result[0].supplierId._id), String(supplierId));
    assert.equal(result[0].supplierId.name, 'Supplier A');
    assert.equal(result[0].totalAmount, 2000);
  });

  test('(c) legacy partial PO and v2 PO with legacyId pointing to it → returned once (v2 only)', async () => {
    // Create a legacy partial PO
    const legacyPO = await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'partial',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1500,
    });

    // Create a v2 PO with legacyId pointing to the legacy PO
    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'partial',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1500,
      legacyId: legacyPO._id,
      poNumber: 'PO-0001',
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    // Should return only the v2 PO, not the legacy one
    assert.equal(result.length, 1);
    assert.equal(result[0].totalAmount, 1500);
    // v2 POs have legacyId field
    assert.equal(String(result[0].legacyId), String(legacyPO._id));
  });

  test('(d) paid POs excluded; receivedAt outside range excluded; another outlet excluded', async () => {
    // Create test POs
    // In-range unpaid (should be included)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1000,
    });

    // In-range paid (should be excluded)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'paid',
      receivedAt: at(15),
      totalAmount: 2000,
    });

    // Out-of-range unpaid (should be excluded)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(5),
      totalAmount: 3000,
    });

    // Another outlet unpaid (should be excluded)
    const r2 = await Restaurant.create({ name: 'Other Cafe', owner: { name: 'O2', email: 'o2@x.c', phone: '2', passwordHash: 'h' }, segment: 'cafe' });
    await PurchaseOrder.create({
      restaurantId: r2._id,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 4000,
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 1);
    assert.equal(result[0].totalAmount, 1000);
  });

  test('(e) receivedOnly: true keeps legacy status "received" only and v2 status in {received, partial}', async () => {
    // Create legacy received (should be included with receivedOnly: true)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1000,
    });

    // Create legacy partial (should be excluded with receivedOnly: true)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'partial',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 2000,
    });

    // Create legacy draft (should be excluded with receivedOnly: true)
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'draft',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 3000,
    });

    // Create v2 received (should be included with receivedOnly: true)
    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 4000,
      poNumber: 'PO-0001',
    });

    // Create v2 partial (should be included with receivedOnly: true)
    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'partial',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 5000,
      poNumber: 'PO-0002',
    });

    // Create v2 draft (should be excluded with receivedOnly: true)
    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'draft',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 6000,
      poNumber: 'PO-0003',
    });

    // Test with receivedOnly: true
    const resultFiltered = await findCreditPOs(rid, { from: at(10), to: at(20), receivedOnly: true });
    assert.equal(resultFiltered.length, 3);
    const amounts = resultFiltered.map((p) => p.totalAmount).sort((a, b) => a - b);
    assert.deepEqual(amounts, [1000, 4000, 5000]);

    // Test without receivedOnly (should include legacy draft and partial)
    const resultAll = await findCreditPOs(rid, { from: at(10), to: at(20), receivedOnly: false });
    assert.equal(resultAll.length, 6);
    const allAmounts = resultAll.map((p) => p.totalAmount).sort((a, b) => a - b);
    assert.deepEqual(allAmounts, [1000, 2000, 3000, 4000, 5000, 6000]);
  });

  test('(f) toInclusive: true includes receivedAt === to; default excludes it', async () => {
    // Create a PO at exactly the boundary
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(20),
      totalAmount: 1000,
    });

    // Create a PO before the boundary
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 2000,
    });

    // Test without toInclusive (default, excludes boundary)
    const resultExclusive = await findCreditPOs(rid, { from: at(10), to: at(20), toInclusive: false });
    assert.equal(resultExclusive.length, 1);
    assert.equal(resultExclusive[0].totalAmount, 2000);

    // Test with toInclusive: true (includes boundary)
    const resultInclusive = await findCreditPOs(rid, { from: at(10), to: at(20), toInclusive: true });
    assert.equal(resultInclusive.length, 2);
    const amounts = resultInclusive.map((p) => p.totalAmount).sort((a, b) => a - b);
    assert.deepEqual(amounts, [1000, 2000]);
  });

  test('results are sorted by receivedAt ascending', async () => {
    // Create POs with different receivedAt dates
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(18),
      totalAmount: 1000,
    });

    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(10),
      totalAmount: 2000,
    });

    await PurchaseOrderV2.create({
      restaurantId: rid,
      supplierId,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 3000,
      poNumber: 'PO-0001',
    });

    const result = await findCreditPOs(rid, { from: at(5), to: at(25) });
    assert.equal(result.length, 3);
    // Check they are sorted by receivedAt ascending
    assert.equal(result[0].totalAmount, 2000);  // at(10)
    assert.equal(result[1].totalAmount, 3000);  // at(15)
    assert.equal(result[2].totalAmount, 1000);  // at(18)
  });

  test('returns empty array when no POs match the criteria', async () => {
    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 0);
    assert.deepEqual(result, []);
  });

  test('handles null supplierId gracefully', async () => {
    // Create a PO with no supplier
    await PurchaseOrder.create({
      restaurantId: rid,
      supplierId: null,
      status: 'received',
      paymentStatus: 'unpaid',
      receivedAt: at(15),
      totalAmount: 1000,
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 1);
    assert.equal(result[0].supplierId, null);
    assert.equal(result[0].totalAmount, 1000);
  });
  test('(I2) a legacy PO whose v2 twin was paid is not owed — neither is returned', async () => {
    const legacyPO = await PurchaseOrder.create({
      restaurantId: rid, supplierId, status: 'received', paymentStatus: 'unpaid', receivedAt: at(15), totalAmount: 1500,
    });
    await PurchaseOrderV2.create({
      restaurantId: rid, supplierId, status: 'received', paymentStatus: 'paid', receivedAt: at(15), totalAmount: 1500,
      legacyId: legacyPO._id, poNumber: 'PO-0001',
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 0);
  });

  test('(I2) a legacy PO whose v2 twin was cancelled is not returned', async () => {
    const legacyPO = await PurchaseOrder.create({
      restaurantId: rid, supplierId, status: 'partial', paymentStatus: 'unpaid', receivedAt: at(15), totalAmount: 1500,
    });
    await PurchaseOrderV2.create({
      restaurantId: rid, supplierId, status: 'cancelled', paymentStatus: 'unpaid', receivedAt: at(15), totalAmount: 1500,
      legacyId: legacyPO._id, poNumber: 'PO-0001',
    });

    const result = await findCreditPOs(rid, { from: at(10), to: at(20) });
    assert.equal(result.length, 0);
  });
});
