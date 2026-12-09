import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mem;

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri());
  // Register models
  await import('../models/Restaurant.js');
  await import('../models/Customer.js');
  await import('../models/LoyaltyTransaction.js');
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

beforeEach(async () => {
  for (const coll of Object.values(mongoose.connection.collections)) {
    await coll.deleteMany({});
  }
});

async function seedRestaurant({ loyaltyEnabled = true, earnPointsPer100 = 10, redeemValuePerPoint = 1, minRedeemPoints = 50, planTier = 'growth' } = {}) {
  const Restaurant = mongoose.model('Restaurant');
  return Restaurant.create({
    name: 'Test Restaurant',
    owner: { name: 'Owner', email: `owner${Date.now()}@test.com`, phone: '9999900000', passwordHash: 'hash' },
    segment: 'restro',
    plan: { tier: planTier, isActive: true },
    settings: {
      loyalty: {
        enabled: loyaltyEnabled,
        earnPointsPer100,
        redeemValuePerPoint,
        minRedeemPoints,
      },
    },
  });
}

async function seedCustomer(restaurantId, { loyaltyPoints = 0, phone = '9876543210', name = 'Test Customer' } = {}) {
  const Customer = mongoose.model('Customer');
  return Customer.create({ restaurantId, phone, name, loyaltyPoints });
}

describe('loyalty.service', () => {
  describe('creditLoyaltyPoints', () => {
    it('credits floor(amount/100 * rate) points and logs an earn txn', async () => {
      const { creditLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id);
      const orderId = new mongoose.Types.ObjectId();

      const credited = await creditLoyaltyPoints({ restaurant, customer, amount: 250, orderId });

      assert.equal(credited, 25, 'should return 25 points (floor(250/100*10))');

      const Customer = mongoose.model('Customer');
      const updated = await Customer.findById(customer._id);
      assert.equal(updated.loyaltyPoints, 25, 'customer balance should be 25');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 1, 'should create exactly one txn');
      assert.equal(txns[0].type, 'earn');
      assert.equal(txns[0].points, 25);
      assert.equal(txns[0].balanceAfter, 25);
    });

    it('is idempotent — same orderId returns null and does not double-credit', async () => {
      const { creditLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id);
      const orderId = new mongoose.Types.ObjectId();

      await creditLoyaltyPoints({ restaurant, customer, amount: 250, orderId });
      const second = await creditLoyaltyPoints({ restaurant, customer, amount: 250, orderId });

      assert.equal(second, null, 'second call should return null');

      const Customer = mongoose.model('Customer');
      const updated = await Customer.findById(customer._id);
      assert.equal(updated.loyaltyPoints, 25, 'balance should still be 25, not 50');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 1, 'should still be only one txn');
    });

    it('returns null when loyalty is disabled on the restaurant', async () => {
      const { creditLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant({ loyaltyEnabled: false });
      const customer = await seedCustomer(restaurant._id);

      const result = await creditLoyaltyPoints({ restaurant, customer, amount: 500, orderId: new mongoose.Types.ObjectId() });

      assert.equal(result, null, 'should return null when disabled');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 0, 'no txn should be created');
    });

    it('returns null when plan does not have loyaltyProgram feature', async () => {
      const { creditLoyaltyPoints } = await import('./loyalty.service.js');
      // starter tier does not have loyaltyProgram
      const restaurant = await seedRestaurant({ planTier: 'starter', loyaltyEnabled: true });
      const customer = await seedCustomer(restaurant._id);

      const result = await creditLoyaltyPoints({ restaurant, customer, amount: 500, orderId: new mongoose.Types.ObjectId() });

      assert.equal(result, null, 'should return null when plan feature missing');
    });
  });

  describe('previewRedeem', () => {
    it('returns { points, redeemAmount } for a valid redemption', async () => {
      const { previewRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 100 });

      const result = previewRedeem(restaurant, customer, 100);

      assert.deepEqual(result, { points: 100, redeemAmount: 100 });
    });

    it('throws status 400 when points below minimum', async () => {
      const { previewRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant({ minRedeemPoints: 50 });
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 100 });

      assert.throws(
        () => previewRedeem(restaurant, customer, 40),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 for below-min redemption'
      );
    });

    it('throws status 400 when customer has insufficient points', async () => {
      const { previewRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 30 });

      assert.throws(
        () => previewRedeem(restaurant, customer, 100),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 for insufficient points'
      );
    });

    it('caps effective points to what the bill can absorb (1000 pts on Rs 300 bill → 300 pts used)', async () => {
      const { previewRedeem, commitRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant({ redeemValuePerPoint: 1, minRedeemPoints: 50 });
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 1000 });
      const orderId = new mongoose.Types.ObjectId();

      // Request 1000 pts on a Rs 300 bill — should clamp to 300 pts (Rs 300 discount)
      const preview = previewRedeem(restaurant, customer, 1000, 300);

      assert.equal(preview.points, 300, 'clamped points should be 300 (max the Rs 300 bill can absorb)');
      assert.equal(preview.redeemAmount, 300, 'redeemAmount should be Rs 300');

      // Commit using the clamped preview — only 300 pts deducted, not 1000
      const newBalance = await commitRedeem({ restaurant, customer, points: preview.points, orderId });

      assert.equal(newBalance, 700, 'balance should be 700 (1000 - 300), not 0');

      const Customer = mongoose.model('Customer');
      const updated = await Customer.findById(customer._id);
      assert.equal(updated.loyaltyPoints, 700, 'only 300 pts should be deducted from 1000');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id }).lean();
      assert.equal(txns.length, 1, 'one redeem txn');
      assert.equal(txns[0].points, -300, 'txn should record -300, not -1000');
    });
  });

  describe('commitRedeem', () => {
    it('deducts points and creates a redeem txn with negative points', async () => {
      const { commitRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 100 });
      const orderId = new mongoose.Types.ObjectId();

      const newBalance = await commitRedeem({ restaurant, customer, points: 100, orderId });

      assert.equal(newBalance, 0, 'balance should be 0 after redeeming all points');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 1, 'should create one txn');
      assert.equal(txns[0].type, 'redeem');
      assert.equal(txns[0].points, -100);
      assert.equal(txns[0].balanceAfter, 0);
    });

    it('throws status 400 and leaves balance unchanged when loyalty is disabled', async () => {
      const { commitRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant({ loyaltyEnabled: false });
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 100 });

      await assert.rejects(
        () => commitRedeem({ restaurant, customer, points: 50, orderId: new mongoose.Types.ObjectId() }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 when loyalty disabled'
      );

      const Customer = mongoose.model('Customer');
      const fresh = await Customer.findById(customer._id);
      assert.equal(fresh.loyaltyPoints, 100, 'balance must be unchanged');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 0, 'no txn should be created');
    });

    it('throws status 400 and does not go negative when points exceed balance', async () => {
      const { commitRedeem } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 30 });

      await assert.rejects(
        () => commitRedeem({ restaurant, customer, points: 100, orderId: new mongoose.Types.ObjectId() }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 when points exceed balance'
      );

      const Customer = mongoose.model('Customer');
      const fresh = await Customer.findById(customer._id);
      assert.ok(fresh.loyaltyPoints >= 0, 'balance must not be negative');
      assert.equal(fresh.loyaltyPoints, 30, 'balance must be unchanged');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 0, 'no txn should be created');
    });
  });

  describe('adjustLoyaltyPoints', () => {
    it('adds points with a positive adjustment and logs an adjust txn', async () => {
      const { adjustLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 50 });

      const newBalance = await adjustLoyaltyPoints({
        restaurantId: restaurant._id,
        customer,
        points: 10,
        note: 'goodwill',
        performedBy: { name: 'Admin', role: 'owner' },
      });

      assert.equal(newBalance, 60, 'balance should be 60');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: customer._id });
      assert.equal(txns.length, 1);
      assert.equal(txns[0].type, 'adjust');
      assert.equal(txns[0].points, 10);
    });

    it('throws status 400 when negative adjustment would take balance below 0', async () => {
      const { adjustLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { loyaltyPoints: 5 });

      await assert.rejects(
        () => adjustLoyaltyPoints({
          restaurantId: restaurant._id,
          customer,
          points: -10,
          note: 'correction',
          performedBy: { name: 'Admin', role: 'owner' },
        }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 for below-zero adjustment'
      );
    });

    it('throws status 400 atomically — stale in-memory balance does not bypass the guard', async () => {
      const { adjustLoyaltyPoints } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      // Seed with 5 points but pass a stale customer object that claims 100 points.
      const dbCustomer = await seedCustomer(restaurant._id, { loyaltyPoints: 5 });
      const staleCustomer = { ...dbCustomer.toObject(), loyaltyPoints: 100 };

      await assert.rejects(
        () => adjustLoyaltyPoints({
          restaurantId: restaurant._id,
          customer: staleCustomer,
          points: -50,
          note: 'stale-bypass attempt',
          performedBy: { name: 'Admin', role: 'owner' },
        }),
        (err) => {
          assert.equal(err.status, 400);
          return true;
        },
        'should throw 400 even with stale in-memory balance suggesting enough points'
      );

      const Customer = mongoose.model('Customer');
      const fresh = await Customer.findById(dbCustomer._id);
      assert.ok(fresh.loyaltyPoints >= 0, 'balance must not be negative');
      assert.equal(fresh.loyaltyPoints, 5, 'balance must be unchanged');

      const LoyaltyTransaction = mongoose.model('LoyaltyTransaction');
      const txns = await LoyaltyTransaction.find({ customerId: dbCustomer._id });
      assert.equal(txns.length, 0, 'no txn should be created');
    });
  });

  describe('resolveCustomer', () => {
    it('finds existing customer by customerId', async () => {
      const { resolveCustomer } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();
      const customer = await seedCustomer(restaurant._id, { phone: '9876543211' });

      const found = await resolveCustomer(restaurant._id, { customerId: customer._id });

      assert.ok(found, 'should find customer');
      assert.equal(String(found._id), String(customer._id));
    });

    it('finds or creates customer by phone', async () => {
      const { resolveCustomer } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();

      const found = await resolveCustomer(restaurant._id, { phone: '+91 98765 12345', name: 'New Customer' });

      assert.ok(found, 'should upsert customer');
      assert.equal(found.phone, '919876512345', 'phone should be normalized (digits only)');

      // Call again — should return same doc
      const found2 = await resolveCustomer(restaurant._id, { phone: '919876512345' });
      assert.equal(String(found2._id), String(found._id), 'should return same customer on second call');
    });

    it('returns null when no phone and no customerId', async () => {
      const { resolveCustomer } = await import('./loyalty.service.js');
      const restaurant = await seedRestaurant();

      const result = await resolveCustomer(restaurant._id, {});
      assert.equal(result, null);
    });
  });
});
