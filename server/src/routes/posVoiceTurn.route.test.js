import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

/**
 * F3 (#172) end to end: the C1 turn route, the real app, the real
 * createManualOrder. The device in the field posts audio; a JSON transcript is
 * the same turn without the STT hop (C1), and needs no API key.
 *
 * "Locked phone" is the point of all of this, and here it means only one thing:
 * there is no client. Nothing below holds a cart, renders a screen or applies an
 * action — four bare POSTs, and the order exists.
 */
describe('POST /restaurants/:rid/pos/voice/turn', () => {
  let mongod, app, Restaurant, Order, Table, MenuItem, Session, VoiceDraft, VoiceTurn, signToken;
  let restaurant, token, paneer, naan;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.JWT_SECRET = 'x'.repeat(40);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    Order = (await import('../models/Order.js')).default;
    Table = (await import('../models/Table.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Session = (await import('../models/Session.js')).default;
    VoiceDraft = (await import('../models/VoiceDraft.js')).default;
    VoiceTurn = (await import('../models/VoiceTurn.js')).default;
    ({ signToken } = await import('../services/auth.service.js'));
    app = (await import('../app.js')).default;
    // Keyless on purpose: with no Sarvam key the speaker falls back to the bundled
    // clips, which is what this file asserts. It MUST be deleted after importing
    // app.js — src/app.js starts with `import 'dotenv/config'`, so importing it
    // reloads server/.env and puts the key back. Deleted before, this file passes
    // only on a machine whose .env happens to have no SARVAM_API_KEY.
    delete process.env.SARVAM_API_KEY;
    // Both unique indexes must exist before the first turn: VoiceTurn's is how a
    // retry is recognised, and Mongoose builds indexes asynchronously. Without
    // this the replay assertion below passes or fails on timing — it passed only
    // because a live TTS call was slow enough for the build to finish.
    await Promise.all([VoiceDraft.syncIndexes(), VoiceTurn.syncIndexes()]);
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([
      Restaurant.deleteMany({}), Order.deleteMany({}), Table.deleteMany({}),
      MenuItem.deleteMany({}), Session.deleteMany({}), VoiceDraft.deleteMany({}), VoiceTurn.deleteMany({}),
    ]);
    restaurant = await Restaurant.create({
      name: 'Sip Test', slug: 'sip-' + Date.now() + Math.random().toString(36).slice(2, 6),
      segment: 'cafe',
      owner: { name: 'O', email: `o${Math.random().toString(36).slice(2)}@x.com`, phone: '0', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true, featureOverrides: { posVoice: true } },
      flags: { posVoiceSpine: true, posVoiceServerDraft: true },
      settings: { printerType: 'none', kot: { enabled: false } },
    });
    await Table.create({ restaurantId: restaurant._id, tableNumber: 4, tableType: 'dine_in', isActive: true, qrToken: `q4-${Date.now()}` });
    paneer = await MenuItem.create({ restaurantId: restaurant._id, name: 'Paneer Tikka', price: 250, category: 'Starters', isAvailable: true });
    naan = await MenuItem.create({ restaurantId: restaurant._id, name: 'Naan', price: 40, category: 'Breads', isAvailable: true });

    const jwt = signToken({ id: String(restaurant._id), role: 'owner', restaurantId: String(restaurant._id), email: 'o@x.com' });
    await Session.create({
      userId: restaurant._id, userModel: 'Restaurant', restaurantId: restaurant._id,
      tokenHash: crypto.createHash('sha256').update(jwt).digest('hex'),
    });
    token = jwt;
  });

  const turn = (transcript, extra = {}) => request(app)
    .post(`/api/v1/restaurants/${restaurant._id}/pos/voice/turn`)
    .set('Authorization', `Bearer ${token}`)
    .send({ deviceId: 'captain-phone', transcript, ...extra });

  describe('#264 bug 1: the draft follows the signed-in person across devices', () => {
    const turnOn = (deviceId, transcript) => turn(transcript, { deviceId });
    const drafts = () => request(app)
      .get(`/api/v1/restaurants/${restaurant._id}/pos/voice/draft`)
      .set('Authorization', `Bearer ${token}`);

    test('started on the phone, visible and editable on the tablet, punched from either', async () => {
      await turnOn('phone', 'table number char chalu kar do');
      await turnOn('phone', 'paneer tikka');

      // Looking does not move it: only the second device speaking does.
      const seen = await drafts();
      assert.equal(seen.status, 200);
      assert.equal(seen.body.draft.tableNumber, 4);
      assert.deepEqual(seen.body.draft.lines.map((l) => l.name), ['Paneer Tikka']);
      const held = await VoiceDraft.findOne({ restaurantId: restaurant._id, active: true }).lean();
      assert.equal(held.deviceId, 'phone');

      const added = await turnOn('tablet', 'char naan');
      assert.equal(added.status, 200);
      assert.deepEqual(added.body.draft.lines.map((l) => [l.name, l.qty]), [['Paneer Tikka', 1], ['Naan', 4]]);

      const removed = await turnOn('phone', 'naan hata do');
      assert.deepEqual(removed.body.draft.lines.map((l) => [l.name, l.qty]), [['Paneer Tikka', 1], ['Naan', 3]]);

      // The phone took it back by speaking last, so the tablet may not punch it unseen.
      await turnOn('tablet', 'punch kar do');
      assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 0);

      const punched = await turnOn('phone', 'punch kar do');
      assert.equal(punched.status, 200);
      assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
      assert.equal((await drafts()).body.draft, null);
    });

    test('a shared login: another phone opening a different table starts its own order', async () => {
      await turnOn('phone-a', 'table number char chalu kar do');
      await turnOn('phone-a', 'paneer tikka');
      await Table.create({ restaurantId: restaurant._id, tableNumber: 7, tableType: 'dine_in', isActive: true, qrToken: `q7-${Date.now()}` });
      const res = await turnOn('phone-b', 'table number saat chalu kar do');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(res.body.draft.tableNumber, 7);
      assert.equal(await VoiceDraft.countDocuments({ restaurantId: restaurant._id, active: true }), 2);
      const a = await turnOn('phone-a', 'char naan');
      assert.equal(a.body.draft.tableNumber, 4, 'the first captain keeps their table');
    });

    test('one person\'s draft is not another person\'s', async () => {
      await turnOn('phone', 'table number char chalu kar do');
      await turnOn('phone', 'paneer tikka');
      await VoiceDraft.updateOne({ restaurantId: restaurant._id, active: true }, { $set: { staffId: 'someone-else' } });
      assert.equal((await drafts()).body.draft, null);
      const res = await turnOn('tablet', 'char naan');
      assert.equal(res.body.draft, undefined, 'a new device with no table open has nothing to add to');
    });

    test('with the flag off there is nothing to read', async () => {
      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceServerDraft': false } });
      const res = await drafts();
      assert.equal(res.status, 403);
      assert.equal(res.body.code, 'C1_FLAG_OFF');
    });
  });

  describe('a web mic hears everything, so only speech addressed to Chotu is applied', () => {
    const asleep = (transcript) => turn(transcript).set('x-chotu-listen', 'asleep');

    test('counter chatter touches nothing', async () => {
      await turn('table number char chalu kar do');
      const res = await asleep('do paneer tikka');
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.speak, []);
      const held = await VoiceDraft.findOne({ restaurantId: restaurant._id, active: true }).lean();
      assert.equal(held.lines.length, 0);
    });

    test('overheard speech is not kept', async () => {
      const res = await asleep('mere bhai ka phone number nau aath saat').set('x-chotu-turn-id', 'overheard-1');
      assert.equal(res.status, 200);
      assert.equal(res.body.transcript, 'mere bhai ka phone number nau aath saat', 'the live answer still has it');
      assert.equal(await VoiceTurn.countDocuments({ turnId: 'overheard-1' }), 0);
    });

    test('a bare "chotu" applies nothing and keeps the words for the client', async () => {
      const res = await asleep('Chotu');
      assert.deepEqual(res.body.speak, []);
      assert.equal(res.body.transcript, 'Chotu');
      assert.equal(await VoiceDraft.countDocuments({ restaurantId: restaurant._id }), 0);
    });

    test('"chotu <command>" is applied, without the wake word landing in the order', async () => {
      await asleep('suno chotu table number char chalu kar do');
      const res = await asleep('chotu do paneer tikka');
      assert.deepEqual(res.body.draft.lines.map((l) => [l.name, l.qty]), [['Paneer Tikka', 2]]);
    });

    test('a device that decided for itself is not second-guessed', async () => {
      await turn('table number char chalu kar do');
      const res = await turn('paneer tikka');
      assert.deepEqual(res.body.draft.lines.map((l) => l.name), ['Paneer Tikka']);
    });
  });

  test('#264 bug 3: a table that already has an order takes another by voice, in the same session', async () => {
    for (const t of ['table number char chalu kar do', 'paneer tikka', 'punch kar do']) {
      assert.equal((await turn(t)).status, 200, t);
    }
    for (const t of ['table number char chalu kar do', 'char naan', 'punch kar do']) {
      const res = await turn(t);
      assert.equal(res.status, 200, `${t}: ${JSON.stringify(res.body)}`);
    }
    const orders = await Order.find({ restaurantId: restaurant._id }).sort({ createdAt: 1 }).lean();
    assert.equal(orders.length, 2, 'the second round is its own order, and the first is not touched');
    assert.equal(String(orders[0].sessionId), String(orders[1].sessionId), 'both rounds are on one running table session');
    assert.equal(orders[0].items[0].name, 'Paneer Tikka');
    assert.equal(orders[1].items[0].name, 'Naan');
  });

  describe('the guest mic is told to stop outright, keyless as TTS-down is', () => {
    test('a cancel closes it, though the line goes out as a generic clip', async () => {
      await turn('table number char chalu kar do');
      await turn('paneer tikka');
      await turn('poora order cancel karo'); // Chotu asks first: there is food on it.
      const res = await turn('haan');
      assert.equal(res.status, 200);
      assert.ok(res.body.speak.every((w) => w.lineId !== 'draft_cancelled'), 'keyless: swapped for a bundled clip');
      assert.equal(res.body.guestWindowClosed, true);
    });

    test('a punch closes it', async () => {
      await turn('table number char chalu kar do');
      await turn('paneer tikka');
      assert.equal((await turn('punch kar do')).body.guestWindowClosed, true);
    });

    test('a table opened with no guest assist closes any earlier one', async () => {
      assert.equal((await turn('table number char chalu kar do')).body.guestWindowClosed, true);
    });

    test('a table opened with guest assist opens one instead', async () => {
      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceGuestAssist': true } });
      const res = await turn('table number char chalu kar do');
      assert.ok(res.body.guestWindow);
      assert.equal(res.body.guestWindowClosed, undefined);
    });

    test('one sentence that opens the table and punches it does not open a mic for a finished order', async () => {
      await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceGuestAssist': true } });
      await turn('table number char chalu kar do');
      await turn('paneer tikka');
      const res = await turn('table 4 pe punch kar do');
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1, 'it did punch');
      assert.equal(res.body.guestWindow, undefined);
      assert.equal(res.body.guestWindowClosed, true);
    });

    test('taking the order leaves it open', async () => {
      await turn('table number char chalu kar do');
      assert.equal((await turn('paneer tikka')).body.guestWindowClosed, undefined);
    });
  });

  test('done when: four spoken turns make one correct order, with one ack per line', async () => {
    const lines = [];
    for (const t of ['table number char chalu kar do', 'paneer tikka', 'char naan', 'punch kar do']) {
      const res = await turn(t);
      assert.equal(res.status, 200, `${t}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.speak.length, 1, `exactly one spoken ack for "${t}"`);
      assert.ok(res.body.speak[0].lineId, 'C1: lineId on every entry');
      // Keyless: Bulbul is unavailable, so each line falls back to a bundled
      // clip with the words attached — never silence.
      assert.equal(res.body.speak[0].mode, 'device');
      lines.push(res.body.speak[0].text);
    }
    assert.deepEqual(lines, [
      'Table 4 chalu, boliye.',
      'Paneer Tikka punch kar diya hai, aage bolo.',
      '4 Naan likh liya, aur bolo.',
      'Table 4 ka order punch ho gaya.',
    ]);

    const orders = await Order.find({ restaurantId: restaurant._id }).lean();
    assert.equal(orders.length, 1, 'one order');
    const [order] = orders;
    assert.equal(order.tableNumber, 4);
    assert.deepEqual(
      order.items.map((i) => [String(i.menuItemId), i.quantity]).sort(),
      [[String(naan._id), 4], [String(paneer._id), 1]].sort(),
    );
    assert.equal(order.subtotal, 250 + 4 * 40);

    const draft = await VoiceDraft.findOne({ restaurantId: restaurant._id }).lean();
    assert.equal(draft.status, 'punched');
    assert.equal(String(draft.orderId), String(order._id));
  });

  test('a retried punch with the same turn id is replayed, not punched again', async () => {
    await turn('table 4 chalu karo', { turnId: 't1' });
    await turn('paneer tikka', { turnId: 't2' });
    const first = await turn('punch kar do', { turnId: 't3' });
    const retry = await turn('punch kar do', { turnId: 't3' });
    assert.deepEqual(retry.body, first.body);
    assert.equal(await Order.countDocuments({ restaurantId: restaurant._id }), 1);
  });

  test('a store without the flag is refused with a code, and nothing is written', async () => {
    await Restaurant.updateOne({ _id: restaurant._id }, { $set: { 'flags.posVoiceServerDraft': false } });
    const res = await turn('table 4 chalu karo');
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'C1_FLAG_OFF');
    assert.equal(await VoiceDraft.countDocuments({}), 0);
  });

  test('a device that tries to send the cart is refused (C1)', async () => {
    const res = await turn('punch kar do', { items: [{ menuItemId: String(naan._id), quantity: 50 }] });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'C1_DEVICE_DECIDED');
  });

  test('an audio turn without an STT key is a coded 503, not a crash', async () => {
    const res = await request(app)
      .post(`/api/v1/restaurants/${restaurant._id}/pos/voice/turn`)
      .set('Authorization', `Bearer ${token}`)
      .set('Content-Type', 'audio/wav')
      .set('X-Chotu-Device-Id', 'captain-phone')
      .send(Buffer.from('RIFF....WAVE'));
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'C1_STT_UNAVAILABLE');
  });
});
