/**
 * listShifts period filter — the "Day Close" report can be filtered by a preset
 * (today/yesterday/last_7/last_30/this_month) or a custom from/to, resolved into
 * the outlet's business-day window (same as the other reports).
 *
 * Run:
 *   cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod \
 *   node --test --test-timeout=60000 src/controllers/listShiftsPeriod.test.js
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem, ShiftReport, Restaurant, listShifts, rid;

const mockRes = () => ({ statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(d) { this.body = d; return this; } });
const mockReq = (query = {}) => ({ params: { restaurantId: String(rid) }, query, user: { id: 'u1', role: 'owner', restaurantId: String(rid) } });
const mk = (closedAt) => ShiftReport.create({ restaurantId: rid, status: 'closed', shiftDate: closedAt, openedAt: closedAt, closedAt });

describe('listShifts period filter', () => {
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    ShiftReport = (await import('../models/ShiftReport.js')).default;
    await import('../models/Order.js');
    await import('../models/Expense.js');
    ({ listShifts } = await import('./shift.controller.js'));
    const r = await Restaurant.create({
      name: 'Shift Cafe', slug: 'shift-' + Date.now(), orderType: 'dine_in',
      owner: { name: 'O', email: 'o' + Date.now() + '@x.com', phone: '0000000000', passwordHash: 'h' },
      plan: { tier: 'pro', isActive: true }, settings: { timezone: 'Asia/Kolkata' },
    });
    rid = r._id;
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });
  beforeEach(async () => { await ShiftReport.deleteMany({}); });

  it('no period → returns all closed shifts', async () => {
    await mk(new Date());
    await mk(new Date(Date.now() - 40 * 864e5));
    const res = mockRes();
    await listShifts(mockReq({}), res, (e) => { throw e; });
    assert.equal(res.body.reports.length, 2);
  });

  it('preset last_30 excludes a 40-day-old shift', async () => {
    await mk(new Date(Date.now() - 6 * 3600e3)); // today (6h ago)
    await mk(new Date(Date.now() - 40 * 864e5)); // 40 days ago
    const res = mockRes();
    await listShifts(mockReq({ preset: 'last_30' }), res, (e) => { throw e; });
    assert.equal(res.body.reports.length, 1, 'only the recent shift is within last 30 days');
  });

  it('preset today returns only today\'s close', async () => {
    await mk(new Date(Date.now() - 3 * 3600e3));  // today
    await mk(new Date(Date.now() - 30 * 3600e3)); // ~yesterday
    const res = mockRes();
    await listShifts(mockReq({ preset: 'today' }), res, (e) => { throw e; });
    assert.equal(res.body.reports.length, 1);
  });
});
