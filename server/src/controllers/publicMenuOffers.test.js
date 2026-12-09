/**
 * publicMenuOffers — DB-backed integration test (mongodb-memory-server).
 *
 * Covers the offer half of getPublicMenu:
 *   - flags.offersOnMenu OFF  → payload byte-identical to today (combo +
 *     price_override still in activeOffers, no menuOffers key)
 *   - flags.offersOnMenu ON   → activeOffers narrows to the only two types the
 *     cart's Apply list can honour (percentage | fixed), and a display-shaped
 *     menuOffers[] carries everything the menu strip renders
 *   - combo savings are computed from the EFFECTIVE (post price-override) price,
 *     not the frozen offer.value — that is what resolveAutoCombos will actually
 *     take off the bill
 *   - an offer outside its dailyWindow is excluded regardless of the flag
 *
 * Run:
 *   cd server && node --test src/controllers/publicMenuOffers.test.js
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(d) { this.body = d; return this; },
  };
}
const mockReq = (restaurantId) => ({ params: { restaurantId: String(restaurantId) }, query: {}, body: {} });
const next = (err) => { throw err; };

/** Minutes-from-midnight IST right now — used to build a window that excludes "now". */
function istMinutesNow() {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour12: false, hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date());
  return Number(p.find((x) => x.type === 'hour').value) * 60 + Number(p.find((x) => x.type === 'minute').value);
}

describe('getPublicMenu — offers', () => {
  let mongoServer;
  let Restaurant, MenuItem, Offer, getPublicMenu;
  let seq = 0;

  const YEAR_AGO = new Date(Date.now() - 365 * 24 * 3600 * 1000);
  const YEAR_ON = new Date(Date.now() + 365 * 24 * 3600 * 1000);

  async function makeRestaurant(flags) {
    seq += 1;
    return Restaurant.create({
      name: `Offer Test Cafe ${seq}`,
      owner: { name: 'Owner', email: `offers-${seq}-${Date.now()}@test.com`, phone: '9000000001', passwordHash: 'hash' },
      plan: { tier: 'starter', isActive: true },
      ...(flags ? { flags } : {}),
    });
  }

  const makeItem = (restaurantId, name, price) =>
    MenuItem.create({ restaurantId, name, category: 'Food', price });

  before(async () => {
    process.env.JWT_SECRET = 'test-secret-at-least-32-chars-long-yes';
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongoServer.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Offer = (await import('../models/Offer.js')).default;
    ({ getPublicMenu } = await import('./public.controller.js'));
  });

  after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
  });

  it('leaves activeOffers untouched and omits menuOffers when the flag is off', async () => {
    const r = await makeRestaurant(undefined);
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await makeItem(r._id, 'Fries', 90);
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 1, name: 'Fries' }],
      comboPrice: 130, value: 30, startAt: YEAR_AGO, endAt: YEAR_ON,
    });
    await Offer.create({
      restaurantId: r._id, label: 'FLAT10', type: 'fixed', value: 10, code: 'FLAT10',
      startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const types = res.body.activeOffers.map((o) => o.type).sort();
    assert.deepEqual(types, ['combo', 'fixed'], 'flag off must not change activeOffers');
    assert.equal(res.body.menuOffers, undefined, 'menuOffers must not ship when the flag is off');
  });

  it('narrows activeOffers to applyable promo types when the flag is on', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await makeItem(r._id, 'Fries', 90);
    const toast = await makeItem(r._id, 'Toast', 70);
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 1, name: 'Fries' }],
      comboPrice: 130, value: 30, startAt: YEAR_AGO, endAt: YEAR_ON,
    });
    await Offer.create({
      restaurantId: r._id, label: 'Toast @49', type: 'price_override',
      priceOverrides: [{ itemId: toast._id, newPrice: 49 }], startAt: YEAR_AGO, endAt: YEAR_ON,
    });
    await Offer.create({
      restaurantId: r._id, label: '10% off', type: 'percentage', value: 10, code: 'TEN',
      startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.deepEqual(
      res.body.activeOffers.map((o) => o.type),
      ['percentage'],
      'only percentage/fixed may reach the cart Apply list'
    );
  });

  it('ships a combo as a menuOffer card with its resolved items', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await makeItem(r._id, 'Fries', 90);
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 2, name: 'Fries' }],
      comboPrice: 200, value: 50, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const card = res.body.menuOffers.find((o) => o.kind === 'combo');
    assert.ok(card, 'a combo must produce a combo card');
    assert.equal(card.label, 'Burger + Fries');
    assert.equal(card.price, 200, 'price is the comboPrice');
    assert.equal(card.wasPrice, 250, '70 + 90*2 = 250');
    assert.equal(card.savings, 50);
    assert.equal(card.available, true);
    assert.deepEqual(
      card.items.map((i) => ({ name: i.name, qty: i.qty })),
      [{ name: 'Burger', qty: 1 }, { name: 'Fries', qty: 2 }],
      'items carry name + qty so the strip can add them all'
    );
    assert.equal(String(card.items[0].menuItemId), String(burger._id));
  });

  it('prices a combo from the post-override price, not the frozen offer.value', async () => {
    // 9 Teas' real shape: a happy-hour dish sits inside a combo, so the stored
    // value (₹50, from list prices) overstates what the customer actually saves.
    const r = await makeRestaurant({ offersOnMenu: true });
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await makeItem(r._id, 'Fries', 90);
    await Offer.create({
      restaurantId: r._id, label: 'Burger @49', type: 'price_override',
      priceOverrides: [{ itemId: burger._id, newPrice: 49 }], startAt: YEAR_AGO, endAt: YEAR_ON,
    });
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 1, name: 'Fries' }],
      comboPrice: 110, value: 50, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const card = res.body.menuOffers.find((o) => o.kind === 'combo');
    assert.equal(card.wasPrice, 139, 'burger counts at its ₹49 override, not ₹70');
    assert.equal(card.savings, 29, 'real saving, not the stored value of 50');
  });

  it('ships one deal card per overridden dish', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    const toast = await makeItem(r._id, 'Toast', 70);
    const pasta = await makeItem(r._id, 'Pasta', 80);
    await Offer.create({
      restaurantId: r._id, label: 'Happy hour', type: 'price_override',
      priceOverrides: [{ itemId: toast._id, newPrice: 49 }, { itemId: pasta._id, newPrice: 49 }],
      startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const deals = res.body.menuOffers.filter((o) => o.kind === 'deal');
    assert.equal(deals.length, 2, 'a two-dish override is two cards, not one');
    const t = deals.find((d) => d.label === 'Toast');
    assert.equal(t.price, 49);
    assert.equal(t.wasPrice, 70);
    assert.equal(t.savings, 21);
    assert.equal(t.items.length, 1);
    assert.equal(String(t.items[0].menuItemId), String(toast._id));
  });

  it('ships a promo code as a code card carrying its code and minimum', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    await makeItem(r._id, 'Toast', 70);
    await Offer.create({
      restaurantId: r._id, label: '10% off', type: 'percentage', value: 10,
      code: 'TEN', minOrderAmount: 500, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const card = res.body.menuOffers.find((o) => o.kind === 'code');
    assert.ok(card, 'a percentage offer must produce a code card');
    assert.equal(card.code, 'TEN');
    assert.equal(card.minOrderAmount, 500);
    assert.equal(card.label, '10% off');
  });

  it('marks a combo unavailable when one of its dishes is out of stock', async () => {
    const r = await makeRestaurant({ offersOnMenu: true });
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await MenuItem.create({
      restaurantId: r._id, name: 'Fries', category: 'Food', price: 90, isAvailable: false,
    });
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 1, name: 'Fries' }],
      comboPrice: 130, value: 30, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    const card = res.body.menuOffers.find((o) => o.kind === 'combo');
    assert.equal(card.available, false, 'the strip must be able to disable this card');
  });

  it('quotes the same combo saving in the cart banner as on the menu strip', async () => {
    // getComboProgress feeds the cart's ComboProgressBanner. It priced combo items
    // at list price while the menu strip prices them at the override — so the same
    // combo advertised two different savings on adjacent screens, and neither was
    // what resolveAutoCombos would take off (it works from the cart line price).
    const r = await makeRestaurant({ offersOnMenu: true });
    const burger = await makeItem(r._id, 'Burger', 70);
    const fries = await makeItem(r._id, 'Fries', 90);
    await Offer.create({
      restaurantId: r._id, label: 'Burger @49', type: 'price_override',
      priceOverrides: [{ itemId: burger._id, newPrice: 49 }], startAt: YEAR_AGO, endAt: YEAR_ON,
    });
    await Offer.create({
      restaurantId: r._id, label: 'Burger + Fries', type: 'combo',
      comboItems: [{ itemId: burger._id, qty: 1, name: 'Burger' }, { itemId: fries._id, qty: 1, name: 'Fries' }],
      comboPrice: 110, value: 50, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const menuRes = mockRes();
    await getPublicMenu(mockReq(r._id), menuRes, next);
    const strip = menuRes.body.menuOffers.find((o) => o.kind === 'combo');

    const { getComboProgress } = await import('./public.controller.js');
    const cartRes = mockRes();
    await getComboProgress(
      { params: { restaurantId: String(r._id) }, query: { cartItemIds: `${burger._id},${fries._id}` } },
      cartRes,
      next
    );
    const banner = cartRes.body.combos[0];

    assert.equal(banner.savings, strip.savings, 'cart banner and menu strip must agree');
    assert.equal(banner.savings, 29, '49 + 90 - 110 — the override price, not the ₹70 list price');
  });

  it('excludes an offer outside its dailyWindow even with the flag off', async () => {
    const r = await makeRestaurant(undefined);
    await makeItem(r._id, 'Toast', 70);
    // A two-hour window that starts three hours from now (wrapping past midnight).
    const start = (istMinutesNow() + 180) % 1440;
    const end = (start + 120) % 1440;
    await Offer.create({
      restaurantId: r._id, label: 'Later Hour', type: 'percentage', value: 25, code: 'LATER',
      dailyWindow: { start, end }, startAt: YEAR_AGO, endAt: YEAR_ON,
    });

    const res = mockRes();
    await getPublicMenu(mockReq(r._id), res, next);

    assert.deepEqual(res.body.activeOffers, [], 'an out-of-window offer is not live');
  });
});
