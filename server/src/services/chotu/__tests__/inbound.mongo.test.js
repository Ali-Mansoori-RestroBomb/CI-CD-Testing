/**
 * B5.1 + B5.2 (#210, #211) — inbound end to end, against a real database.
 *
 * The parser's own table lives in replyParser.test.js. What is checked here is
 * everything AROUND the parse: who the number belongs to, which outlet's
 * business day a score lands on, what a stranger gets back (nothing), and that
 * a redelivered message cannot score twice.
 */
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, Staff, ChotuDay, ChotuPrefs, handleInbound, resolveSender, __resetSeen;

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../../../models/Restaurant.js')).default;
  Staff = (await import('../../../models/Staff.js')).default;
  ChotuDay = (await import('../../../models/ChotuDay.js')).default;
  ChotuPrefs = (await import('../../../models/ChotuPrefs.js')).default;
  ({ handleInbound, resolveSender, __resetSeen } = await import('../inbound.js'));
  await Promise.all([ChotuDay.createIndexes(), ChotuPrefs.createIndexes()]);
});
after(async () => { await mongoose.disconnect(); await mongoServer.stop(); });

const oid = () => new mongoose.Types.ObjectId();
const ist = (s) => new Date(`${s}:00+05:30`);
const OWNER_PHONE = '+91 98765 43210';
const OWNER_NORM = '919876543210';
const MGR_PHONE = '9111111111';          // as stored: an owner typed ten digits
const MGR_JID = '919111111111';          // as it arrives: a jid is international
const NIGHT = ist('2026-11-12T23:30');

let sent;
const deps = () => ({ send: async (a) => { sent.push(a); return { status: 'sent' }; }, log: () => {} });

let seq = 0;
async function store(over = {}) {
  const doc = {
    _id: oid(),
    name: `S${++seq}`,
    owner: { name: 'Swati', email: `o${seq}@x.test`, phone: OWNER_PHONE },
    flags: { chotuNotes: true },
    plan: { tier: 'growth', isActive: true },
    settings: { timezone: 'Asia/Kolkata' },
    ...over,
  };
  await Restaurant.collection.insertOne(doc);
  return doc;
}
async function manager(r, over = {}) {
  const doc = {
    _id: oid(), restaurantId: r._id, phone: MGR_PHONE, name: 'Mgr', role: 'manager',
    passwordHash: 'x', isActive: true, ...over,
  };
  await Staff.collection.insertOne(doc);
  return doc;
}
const dayOf = (r) => ChotuDay.findOne({ restaurantId: r._id }).lean();

beforeEach(async () => {
  sent = [];
  __resetSeen();
  await Promise.all([
    Restaurant.collection.deleteMany({}), Staff.collection.deleteMany({}),
    ChotuDay.collection.deleteMany({}), ChotuPrefs.collection.deleteMany({}),
  ]);
});

describe('resolveSender', () => {
  it('finds the owner however their phone was typed', async () => {
    const r = await store();
    const out = await resolveSender(OWNER_NORM, NIGHT);
    assert.deepEqual(out.map((t) => [String(t.restaurant._id), t.role]), [[String(r._id), 'owner']]);
    assert.equal(String(out[0].staffId), String(r._id), 'the owner IS the restaurant id');
  });

  it('finds a manager by their own phone', async () => {
    const r = await store();
    const m = await manager(r);
    const out = await resolveSender(MGR_JID, NIGHT);
    assert.deepEqual(out.map((t) => t.role), ['manager']);
    assert.equal(String(out[0].staffId), String(m._id));
  });

  it('a person who is both is heard once, as the owner', async () => {
    const r = await store();
    await manager(r, { phone: OWNER_PHONE });
    const out = await resolveSender(OWNER_NORM, NIGHT);
    assert.deepEqual(out.map((t) => t.role), ['owner']);
  });

  it('an owner of two outlets speaks for both', async () => {
    await store();
    await store();
    assert.equal((await resolveSender(OWNER_NORM, NIGHT)).length, 2);
  });

  it('an outlet without the flag is not theirs to answer for', async () => {
    await store({ flags: { chotuNotes: false } });
    assert.deepEqual(await resolveSender(OWNER_NORM, NIGHT), []);
  });

  it('a deactivated manager is nobody', async () => {
    const r = await store({ owner: { name: 'x', email: 'x@y.test', phone: '9000000000' } });
    await manager(r, { isActive: false });
    assert.deepEqual(await resolveSender(MGR_JID, NIGHT), []);
  });

  it('a stranger is nobody', async () => {
    await store();
    assert.deepEqual(await resolveSender('919000000001', NIGHT), []);
  });

  it('a ten-digit FOREIGN number is not silently made Indian', async () => {
    // +65 9123 4567 is ten digits in full, and `normalizePhone` would prepend
    // 91 to it — landing on the Indian mobile 65912-34567. An inbound number
    // is taken exactly as the jid carried it, so these stay two people.
    await store({ owner: { name: 'x', email: 'x@y.test', phone: '6591234567' } });
    assert.deepEqual(await resolveSender('6591234567', NIGHT), [], 'the Singapore sender is a stranger');
    assert.equal((await resolveSender('916591234567', NIGHT)).length, 1, 'the Indian owner still resolves');
  });

  it('a bare ten-digit owner phone still matches the international jid', async () => {
    await store({ owner: { name: 'x', email: 'x@y.test', phone: '9876543210' } });
    assert.equal((await resolveSender(OWNER_NORM, NIGHT)).length, 1);
  });
});

describe('handleInbound', () => {
  it('a 1-5 reply becomes the day\'s reply, and Chotu says so', async () => {
    const r = await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    assert.equal(out.outcome, 'scored');
    assert.equal(out.value, 4);
    const day = await dayOf(r);
    assert.equal(day.businessDay, '2026-11-12');
    assert.equal(day.replies.length, 1);
    assert.equal(day.replies[0].value, 4);
    assert.equal(day.replies[0].raw, '4');
    assert.equal(String(day.replies[0].staffId), String(r._id));
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, OWNER_NORM);
    assert.equal(sent[0].payload.text, 'Likh liya. Shukriya.');
  });

  it('the reply never waits for quiet hours or an opt-in — the person just typed it', async () => {
    await store();
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    assert.equal(sent[0].allowQuietHours, true);
    assert.equal(sent[0].requireOptIn, false);
  });

  it('a Hinglish word scores the same as the digit', async () => {
    const r = await store();
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: 'paanch', now: NIGHT }, deps());
    assert.equal((await dayOf(r)).replies[0].value, 5);
  });

  it('the score lands on the OUTLET\'s business day, not the server\'s date', async () => {
    // 00:30 IST on the 13th, in a store whose day starts at 05:00: still the 12th.
    const r = await store({ settings: { timezone: 'Asia/Kolkata', businessDayStart: '05:00' } });
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: '3', now: ist('2026-11-13T00:30') }, deps());
    assert.equal((await dayOf(r)).businessDay, '2026-11-12');
  });

  it('an owner of two outlets answers for both', async () => {
    const a = await store();
    const b = await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: '2', now: NIGHT }, deps());
    assert.equal(out.restaurantIds.length, 2);
    for (const r of [a, b]) assert.equal((await dayOf(r)).replies[0].value, 2);
    assert.equal(sent.length, 1, 'one person, one message');
  });

  it('a manager\'s reply is the manager\'s, not the owner\'s', async () => {
    const r = await store();
    const m = await manager(r);
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: '5', now: NIGHT }, deps());
    await handleInbound({ id: 'B', phone: MGR_JID, text: '2', now: NIGHT }, deps());
    const day = await dayOf(r);
    const by = new Map(day.replies.map((x) => [String(x.staffId), x.value]));
    assert.equal(by.get(String(r._id)), 5);
    assert.equal(by.get(String(m._id)), 2);
  });

  it('answering twice replaces the score rather than adding a second one', async () => {
    const r = await store();
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: '2', now: NIGHT }, deps());
    await handleInbound({ id: 'B', phone: OWNER_NORM, text: '5', now: NIGHT }, deps());
    const day = await dayOf(r);
    assert.equal(day.replies.length, 1);
    assert.equal(day.replies[0].value, 5);
  });

  it('"stop" turns WhatsApp off for that person and confirms it', async () => {
    const r = await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: 'band karo', now: NIGHT }, deps());
    assert.equal(out.outcome, 'stopped');
    const prefs = await ChotuPrefs.findOne({ restaurantId: r._id, staffId: r._id }).lean();
    assert.equal(prefs.whatsapp, false);
    assert.equal(prefs.volume, 'normal', 'stop is not less');
    assert.match(sent[0].payload.text, /nahi bhejunga/);
  });

  it('"kam" turns the volume down without turning it off', async () => {
    const r = await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: 'kam karo', now: NIGHT }, deps());
    assert.equal(out.outcome, 'quieter');
    const prefs = await ChotuPrefs.findOne({ restaurantId: r._id, staffId: r._id }).lean();
    assert.equal(prefs.volume, 'less');
    assert.equal(prefs.whatsapp, true);
  });

  it('anything else gets one help line and writes nothing', async () => {
    const r = await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: 'kal ka report bhejo', now: NIGHT }, deps());
    assert.equal(out.outcome, 'helped');
    assert.equal(await dayOf(r), null);
    assert.equal(sent.length, 1);
    assert.match(sent[0].payload.text, /1 se 5/);
  });

  it('after a stop, only another stop is answered — everything else lands in silence', async () => {
    const r = await store();
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: 'stop', now: NIGHT }, deps());
    sent = [];
    const scored = await handleInbound({ id: 'B', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    assert.equal(scored.outcome, 'scored');
    assert.equal((await dayOf(r)).replies[0].value, 4, 'the score is still recorded');
    assert.equal(sent.length, 0, 'but nothing is sent back');
    await handleInbound({ id: 'C', phone: OWNER_NORM, text: 'kuch bhi', now: NIGHT }, deps());
    assert.equal(sent.length, 0);
    await handleInbound({ id: 'D', phone: OWNER_NORM, text: 'stop', now: NIGHT }, deps());
    assert.equal(sent.length, 1, 'saying stop again is always confirmed');
  });

  it('a stranger gets no reply at all, and nothing is written', async () => {
    await store();
    const out = await handleInbound({ id: 'A', phone: '919000000001', text: '4', now: NIGHT }, deps());
    assert.equal(out.outcome, 'unknown_sender');
    assert.equal(sent.length, 0);
    assert.equal(await ChotuDay.countDocuments({}), 0);
  });

  it('a redelivered message is handled once', async () => {
    const r = await store();
    await handleInbound({ id: 'DUP', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    const again = await handleInbound({ id: 'DUP', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    assert.equal(again.outcome, 'duplicate');
    assert.equal(sent.length, 1);
    assert.equal((await dayOf(r)).replies.length, 1);
  });

  it('answers in the language the person reads', async () => {
    const r = await store();
    await ChotuPrefs.create({ restaurantId: r._id, staffId: r._id, lang: 'en' });
    await handleInbound({ id: 'A', phone: OWNER_NORM, text: '4', now: NIGHT }, deps());
    assert.equal(sent[0].payload.text, 'Noted. Thank you.');
  });

  it('a blocked send is reported, not pretended', async () => {
    await store();
    const out = await handleInbound({ id: 'A', phone: OWNER_NORM, text: '4', now: NIGHT }, {
      send: async () => ({ status: 'blocked', reason: 'not_connected' }), log: () => {},
    });
    assert.equal(out.outcome, 'scored');
    assert.equal(out.reply, null);
    assert.equal(out.sendStatus, 'blocked');
  });
});
