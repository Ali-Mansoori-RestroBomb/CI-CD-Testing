/**
 * Parity harness for GET /superadmin/dashboard.
 *
 * Written against the ORIGINAL loop-based getDashboard and kept green across the
 * $facet rewrite — every assertion here encodes behaviour the UI already depends
 * on, so a green run before and after is the proof the response is unchanged.
 *
 * It deliberately covers more than key presence, because the interesting parity
 * risks are values, not shape:
 *   - totalRestaurants is active + trials + suspended, NOT a plain document count
 *     (a store with plan.isActive false and no trialEndsAt lands in no bucket)
 *   - mrr divides yearly plans by 12; revenueBySegment does NOT
 *   - a missing customMonthlyPrice counts as 0
 *   - trial classification hinges on plan.isActive / plan.trialEndsAt / isSuspended
 *     together, where a missing field must behave like JS `undefined`
 *   - needsAttention is ordered (overdue, inactive, escalated, low health) and capped at 15
 *   - test stores are excluded from every count unless ?includeTestStores=true,
 *     including the order counts
 */
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const DAY = 24 * 60 * 60 * 1000;

describe('superadmin dashboard response shape', () => {
  let mongoServer, app, Restaurant, Order, Complaint, AuditLog, supertest;
  let seq = 0;
  let fx = {};

  const now = () => new Date();

  async function makeRestaurant(props = {}, createdAt = null) {
    seq += 1;
    const { name, ...rest } = props;
    const doc = await Restaurant.create({
      name: name || `R${seq}`,
      slug: `r-${seq}-${Date.now()}`,
      orderType: 'delivery',
      owner: {
        name: 'O',
        email: `o${seq}-${Date.now()}@x.com`,
        phone: '0000000000',
        passwordHash: 'h',
      },
      ...rest,
    });
    if (createdAt) {
      await Restaurant.collection.updateOne({ _id: doc._id }, { $set: { createdAt } });
    }
    return doc;
  }

  // Raw inserts: these collections are only read for _id / restaurantId / dates,
  // so bypassing schema validation keeps the fixture honest and small.
  let orderSeq = 0;
  const addOrder = (restaurantId, createdAt) => {
    orderSeq += 1;
    // orderNumber is uniquely indexed per restaurant — null would collide.
    return Order.collection.insertOne({
      restaurantId,
      orderNumber: `ORD-${String(orderSeq).padStart(4, '0')}`,
      createdAt,
      updatedAt: createdAt,
    });
  };

  const addComplaint = (restaurantId, category, createdAt) =>
    Complaint.collection.insertOne({
      restaurantId,
      orderId: new mongoose.Types.ObjectId(),
      category,
      status: 'escalated',
      createdAt,
      updatedAt: createdAt,
    });

  before(async () => {
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 120000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Complaint = (await import('../models/Complaint.js')).default;
    AuditLog = (await import('../models/AuditLog.js')).default;
    ({ default: supertest } = await import('supertest'));
    const { getDashboard } = await import('./superadminDashboard.controller.js');
    app = express();
    app.get(
      '/dashboard/:role',
      (req, res, next) => {
        req.user = { role: req.params.role };
        next();
      },
      getDashboard
    );
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Order.deleteMany({}),
      Complaint.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);

    const n = now();
    const todayStart = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    const yesterdayStart = new Date(todayStart.getTime() - DAY);
    const lastMonth = new Date(new Date(n.getFullYear(), n.getMonth(), 1).getTime() - 5 * DAY);

    // --- active ---
    fx.activeMonthly = await makeRestaurant({
      name: 'Active Monthly',
      segment: 'cafe',
      healthScore: 80,
      plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 3000 },
    });
    fx.activeYearly = await makeRestaurant({
      name: 'Active Yearly',
      segment: 'cafe',
      healthScore: 80,
      plan: { tier: 'pro', isActive: true, billingInterval: 'yearly', customMonthlyPrice: 12000 },
    });
    // No customMonthlyPrice and no segment → 0 revenue under segment "other".
    fx.activeNoPrice = await makeRestaurant({
      name: 'Active NoPrice',
      healthScore: 80,
      plan: { tier: 'starter', isActive: true, billingInterval: 'monthly' },
    });
    fx.overdue = await makeRestaurant({
      name: 'Overdue Co',
      segment: 'qsr',
      healthScore: 90,
      paymentStatus: 'overdue',
      plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 500 },
    });
    fx.lowHealth = await makeRestaurant({
      name: 'Low Health Co',
      segment: 'qsr',
      healthScore: 20,
      plan: { tier: 'starter', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 100 },
    });
    fx.oldActive = await makeRestaurant(
      {
        name: 'Old Active Co',
        segment: 'restro',
        healthScore: 70,
        plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 1000 },
      },
      lastMonth
    );

    // --- trials ---
    fx.trialSoon = await makeRestaurant({
      name: 'Trial Soon',
      segment: 'cafe',
      plan: { tier: 'starter', isActive: false, trialEndsAt: new Date(n.getTime() + 3 * DAY) },
    });
    fx.trialFar = await makeRestaurant({
      name: 'Trial Far',
      segment: 'cafe',
      plan: { tier: 'starter', isActive: false, trialEndsAt: new Date(n.getTime() + 30 * DAY) },
    });
    fx.trialExpired = await makeRestaurant({
      name: 'Trial Expired',
      segment: 'cafe',
      plan: { tier: 'starter', isActive: false, trialEndsAt: new Date(n.getTime() - 2 * DAY) },
    });

    // --- suspended (also low health — must NOT surface in needsAttention) ---
    fx.suspended = await makeRestaurant({
      name: 'Suspended Co',
      segment: 'qsr',
      isSuspended: true,
      healthScore: 10,
      plan: { tier: 'starter', isActive: true, customMonthlyPrice: 700 },
    });

    // --- limbo: inactive plan, no trialEndsAt, not suspended → in no bucket ---
    fx.limbo = await makeRestaurant({
      name: 'Limbo Co',
      segment: 'cafe',
      plan: { tier: 'starter', isActive: false },
    });

    // --- test store: excluded unless includeTestStores=true ---
    fx.testStore = await makeRestaurant({
      name: 'Test Store',
      segment: 'cafe',
      isTestStore: true,
      plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 99999 },
    });

    // Orders: five of six active stores have traded in the last 7 days, so
    // "Old Active Co" is the only inactive one.
    await addOrder(fx.activeMonthly._id, new Date(todayStart.getTime() + 1000));
    await addOrder(fx.activeMonthly._id, new Date(todayStart.getTime() + 2000));
    await addOrder(fx.activeYearly._id, new Date(yesterdayStart.getTime() + 1000));
    await addOrder(fx.activeNoPrice._id, new Date(n.getTime() - 2 * DAY));
    await addOrder(fx.overdue._id, new Date(n.getTime() - 2 * DAY));
    await addOrder(fx.lowHealth._id, new Date(n.getTime() - 2 * DAY));
    // Test-store order today — excluded from ordersToday unless test stores are included.
    await addOrder(fx.testStore._id, new Date(todayStart.getTime() + 3000));

    await addComplaint(fx.activeMonthly._id, 'food_quality', new Date(n.getTime() - 1000));
    await addComplaint(fx.suspended._id, 'service', new Date(n.getTime() - 2000));

    await AuditLog.collection.insertOne({
      adminId: new mongoose.Types.ObjectId(),
      adminName: 'Root Admin',
      role: 'root',
      action: 'restaurant.suspend',
      category: 'restaurant',
      targetLabel: 'Suspended Co',
      timestamp: n,
    });
  });

  // ---------------------------------------------------------------- shape ---

  test('root sees the full key set', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    for (const key of ['totalRestaurants', 'newThisMonth', 'activeTrials', 'expiringTrials',
      'needsAttention', 'recentActivity', 'mrr', 'pendingPayments', 'ordersToday',
      'ordersYesterday', 'revenueBySegment']) {
      assert.ok(key in res.body, `missing key: ${key}`);
    }
    assert.equal(Object.keys(res.body).length, 11);
  });

  test('sales sees no financial keys', async () => {
    const res = await supertest(app).get('/dashboard/sales').expect(200);
    assert.ok(!('mrr' in res.body));
    assert.ok(!('revenueBySegment' in res.body));
    assert.ok(!('pendingPayments' in res.body));
    assert.ok(!('ordersToday' in res.body));
    assert.ok(!('ordersYesterday' in res.body));
    assert.ok(Array.isArray(res.body.expiringTrials));
    assert.deepEqual(Object.keys(res.body).sort(), [
      'activeTrials', 'expiringTrials', 'needsAttention', 'newThisMonth',
      'recentActivity', 'totalRestaurants',
    ]);
  });

  test('support sees order counts but no MRR', async () => {
    const res = await supertest(app).get('/dashboard/support').expect(200);
    assert.ok('ordersToday' in res.body);
    assert.ok('ordersYesterday' in res.body);
    assert.ok(!('mrr' in res.body));
    assert.ok(!('pendingPayments' in res.body));
    assert.ok(!('revenueBySegment' in res.body));
    // expiringTrials is present for every role, but empty outside root/sales.
    assert.deepEqual(res.body.expiringTrials, []);
  });

  // --------------------------------------------------------------- counts ---

  test('totalRestaurants is active + trials + suspended, not a raw document count', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    // 6 active + 3 trials + 1 suspended. "Limbo Co" (inactive plan, no trialEndsAt,
    // not suspended) belongs to no bucket, and the test store is filtered out.
    assert.equal(res.body.totalRestaurants, 10);
    assert.equal(await Restaurant.countDocuments({}), 12);
  });

  test('includeTestStores=true folds the test store back in', async () => {
    const res = await supertest(app)
      .get('/dashboard/root?includeTestStores=true')
      .expect(200);
    assert.equal(res.body.totalRestaurants, 11);
    assert.equal(res.body.mrr, 5600 + 99999);
    assert.equal(res.body.ordersToday, 3);
  });

  test('newThisMonth counts from the first of the current month', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    // Every non-test fixture except "Old Active Co" was created this month —
    // including "Limbo Co", which totalRestaurants excludes.
    assert.equal(res.body.newThisMonth, 10);
  });

  test('activeTrials counts trials regardless of expiry', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.activeTrials, 3);
  });

  // ------------------------------------------------------------- finances ---

  test('mrr divides yearly plans by 12 and treats a missing price as 0', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    // 3000 monthly + 12000 yearly/12 + 0 (no price) + 500 + 100 + 1000
    assert.equal(res.body.mrr, 5600);
  });

  test('suspended stores contribute nothing to mrr', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.ok(!String(res.body.mrr).includes('700'));
    assert.equal(res.body.mrr, 5600);
  });

  test('revenueBySegment sums the raw monthly price and does not divide yearly', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    const bySeg = Object.fromEntries(res.body.revenueBySegment.map((r) => [r.segment, r.revenue]));
    assert.equal(bySeg.cafe, 15000); // 3000 + 12000 (yearly kept whole here)
    assert.equal(bySeg.qsr, 600); // 500 + 100; suspended 700 excluded
    assert.equal(bySeg.restro, 1000);
    assert.equal(bySeg.other, 0); // null segment
    assert.equal(res.body.revenueBySegment.length, 4);
    const revenues = res.body.revenueBySegment.map((r) => r.revenue);
    assert.deepEqual(revenues, [...revenues].sort((a, b) => b - a), 'sorted by revenue desc');
  });

  test('pendingPayments counts overdue stores', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.pendingPayments, 1);
  });

  // --------------------------------------------------------------- orders ---

  test('order counts exclude test stores and split today from yesterday', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.ordersToday, 2);
    assert.equal(res.body.ordersYesterday, 1);
  });

  // ------------------------------------------------------- expiringTrials ---

  test('expiringTrials returns { _id, name, daysLeft } for the next 7 days only', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.expiringTrials.length, 1);
    const t = res.body.expiringTrials[0];
    assert.deepEqual(Object.keys(t).sort(), ['_id', 'daysLeft', 'name']);
    assert.equal(t.name, 'Trial Soon');
    assert.equal(String(t._id), String(fx.trialSoon._id));
    assert.equal(t.daysLeft, 3);
  });

  test('sales gets the same expiringTrials payload as root', async () => {
    const [root, sales] = await Promise.all([
      supertest(app).get('/dashboard/root').expect(200),
      supertest(app).get('/dashboard/sales').expect(200),
    ]);
    assert.deepEqual(sales.body.expiringTrials, root.body.expiringTrials);
  });

  // -------------------------------------------------------- needsAttention ---

  test('needsAttention mixes overdue, inactive, escalated and low health in order', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    const types = res.body.needsAttention.map((a) => a.type);
    assert.deepEqual(types, [
      'overdue',
      'inactive',
      'escalated_complaint',
      'escalated_complaint',
      'low_health',
    ]);

    const [overdue, inactive, , , low] = res.body.needsAttention;
    assert.equal(overdue.name, 'Overdue Co');
    assert.equal(String(overdue._id), String(fx.overdue._id));
    assert.equal(inactive.name, 'Old Active Co');
    assert.equal(String(inactive._id), String(fx.oldActive._id));
    assert.equal(low.name, 'Low Health Co');
    assert.equal(low.healthScore, 20);

    const complaint = res.body.needsAttention[2];
    assert.ok('category' in complaint);
    assert.ok('complaintId' in complaint);
  });

  test('support gets needsAttention without the overdue entries', async () => {
    const res = await supertest(app).get('/dashboard/support').expect(200);
    const types = res.body.needsAttention.map((a) => a.type);
    assert.deepEqual(types, ['inactive', 'escalated_complaint', 'escalated_complaint', 'low_health']);
  });

  test('sales gets an empty needsAttention list', async () => {
    const res = await supertest(app).get('/dashboard/sales').expect(200);
    assert.deepEqual(res.body.needsAttention, []);
  });

  test('a suspended store with a low health score is not flagged', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    const ids = res.body.needsAttention
      .filter((a) => a.type === 'low_health')
      .map((a) => String(a._id));
    assert.ok(!ids.includes(String(fx.suspended._id)));
  });

  test('needsAttention is capped at 15', async () => {
    for (let i = 0; i < 20; i += 1) {
      await makeRestaurant({
        name: `Overdue Bulk ${String(i).padStart(2, '0')}`,
        segment: 'cafe',
        paymentStatus: 'overdue',
        plan: { tier: 'starter', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 1 },
      });
    }
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.needsAttention.length, 15);
    assert.ok(res.body.needsAttention.every((a) => a.type === 'overdue'));
    // Overdue is the first source, so it fills the cap on its own — and which 15 is
    // decided by an explicit name sort, not by collection traversal.
    assert.deepEqual(
      res.body.needsAttention.map((a) => a.name),
      Array.from({ length: 15 }, (_, i) => `Overdue Bulk ${String(i).padStart(2, '0')}`)
    );
    assert.equal(res.body.pendingPayments, 21);
  });

  /**
   * Cap-overflow composition for the sources whose candidate list is bounded in the
   * DB. Each fixture deliberately makes insertion order, _id order and name order all
   * different, so a test that passes can only be reading an explicit sort — a planner
   * or index change that flips the traversal changes membership, and fails here.
   */
  describe('needsAttention ordering under cap overflow', () => {
    const NAMES = Array.from({ length: 22 }, (_, i) => `Inact ${String(i + 1).padStart(2, '0')}`);
    const EXPECTED = NAMES.slice(0, 15);

    /**
     * Create `names` such that:
     *   - insertion (natural) order is odds-then-evens
     *   - ascending _id order is the REVERSE of name order
     *   - name order is neither
     */
    async function seedScrambled(names, props) {
      // Driver ObjectIds increase monotonically, so handing them out back-to-front
      // makes _id order the reverse of name order.
      const ids = names.map(() => new mongoose.Types.ObjectId());
      const idFor = new Map(names.map((n, i) => [n, ids[names.length - 1 - i]]));
      const insertOrder = [
        ...names.filter((_, i) => i % 2 === 1),
        ...names.filter((_, i) => i % 2 === 0),
      ];
      for (const name of insertOrder) {
        await makeRestaurant({ _id: idFor.get(name), name, ...props });
      }
      return idFor;
    }

    beforeEach(async () => {
      // These cases own the whole platform — the shared fixture's overdue store would
      // otherwise fill the cap before the source under test is reached.
      await Promise.all([
        Restaurant.deleteMany({}),
        Order.deleteMany({}),
        Complaint.deleteMany({}),
        AuditLog.deleteMany({}),
      ]);
    });

    test('inactive: the returned 15 are name-ordered, not traversal-ordered', async () => {
      await seedScrambled(NAMES, {
        segment: 'cafe',
        plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 10 },
      });
      // One active store that HAS traded — keeps $nin non-empty, which is what pushes
      // the planner onto an _id index scan rather than a collection scan.
      const traded = await makeRestaurant({
        name: 'Zzz Traded',
        segment: 'cafe',
        plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 10 },
      });
      await addOrder(traded._id, new Date(Date.now() - 2 * DAY));

      const res = await supertest(app).get('/dashboard/root').expect(200);
      assert.equal(res.body.needsAttention.length, 15);
      assert.ok(res.body.needsAttention.every((a) => a.type === 'inactive'));
      assert.deepEqual(res.body.needsAttention.map((a) => a.name), EXPECTED);
      assert.ok(
        !res.body.needsAttention.some((a) => a.name === 'Zzz Traded'),
        'a store that traded this week is not inactive'
      );
    });

    test('overdue: the returned 15 are name-ordered, not traversal-ordered', async () => {
      await seedScrambled(NAMES, {
        segment: 'cafe',
        paymentStatus: 'overdue',
        plan: { tier: 'growth', isActive: true, billingInterval: 'monthly', customMonthlyPrice: 10 },
      });
      const res = await supertest(app).get('/dashboard/root').expect(200);
      assert.equal(res.body.needsAttention.length, 15);
      assert.ok(res.body.needsAttention.every((a) => a.type === 'overdue'));
      assert.deepEqual(res.body.needsAttention.map((a) => a.name), EXPECTED);
    });

    test('low health: the returned 15 are name-ordered, not traversal-ordered', async () => {
      // Suspended so they cannot also register as "inactive", isolating the low-health source.
      await seedScrambled(NAMES, {
        segment: 'cafe',
        healthScore: 12,
        isSuspended: false,
        plan: { tier: 'growth', isActive: false },
      });
      const res = await supertest(app).get('/dashboard/support').expect(200);
      assert.equal(res.body.needsAttention.length, 15);
      assert.ok(res.body.needsAttention.every((a) => a.type === 'low_health'));
      assert.deepEqual(res.body.needsAttention.map((a) => a.name), EXPECTED);
    });
  });

  // -------------------------------------------------------- recentActivity ---

  test('recentActivity returns the audit trail', async () => {
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.recentActivity.length, 1);
    assert.equal(res.body.recentActivity[0].adminName, 'Root Admin');
    assert.equal(res.body.recentActivity[0].action, 'restaurant.suspend');
  });

  // ------------------------------------------------------------ empty DB ---

  test('an empty platform returns zeroed metrics, not nulls', async () => {
    await Promise.all([
      Restaurant.deleteMany({}),
      Order.deleteMany({}),
      Complaint.deleteMany({}),
      AuditLog.deleteMany({}),
    ]);
    const res = await supertest(app).get('/dashboard/root').expect(200);
    assert.equal(res.body.totalRestaurants, 0);
    assert.equal(res.body.newThisMonth, 0);
    assert.equal(res.body.activeTrials, 0);
    assert.equal(res.body.mrr, 0);
    assert.equal(res.body.pendingPayments, 0);
    assert.equal(res.body.ordersToday, 0);
    assert.equal(res.body.ordersYesterday, 0);
    assert.deepEqual(res.body.revenueBySegment, []);
    assert.deepEqual(res.body.expiringTrials, []);
    assert.deepEqual(res.body.needsAttention, []);
    assert.deepEqual(res.body.recentActivity, []);
  });
});
