// server/src/controllers/__tests__/posVoiceGuest.controller.test.js
import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import MenuItem from '../../models/MenuItem.js';
import VoiceTurn from '../../models/VoiceTurn.js';
import VoiceMiss from '../../models/VoiceMiss.js';
import ChotuScopeAudit from '../../models/ChotuScopeAudit.js';
import { makePosVoiceGuestController } from '../posVoiceGuest.controller.js';
import { suggestForGuest } from '../../services/voice/guest/guestAnswer.js';

const RID = String(new mongoose.Types.ObjectId());
const GUEST_WORDS = 'aapke yahan pe spicy kya hai';

describe('F6 — guest endpoint', () => {
  let mem;
  before(async () => {
    mem = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mem.getUri());
    await MenuItem.create({ restaurantId: RID, name: 'Chicken 65', category: 'Starters', price: 200, spiceLevel: 'hot' });
  });
  after(async () => { await mongoose.disconnect(); await mem.stop(); });

  let restaurant, sttCalls, transcript, whispers, logs, sttFails;
  beforeEach(() => {
    restaurant = { flags: { posVoiceGuestAssist: true }, settings: { fastPos: {} } };
    sttCalls = 0; transcript = GUEST_WORDS; whispers = []; logs = []; sttFails = false;
  });

  const ctrl = (extra = {}) => makePosVoiceGuestController({
    getStt: () => ({ transcribe: async () => { sttCalls += 1; if (sttFails) throw new Error(`sarvam 500: ${GUEST_WORDS}`); return { transcript }; } }),
    loadRestaurant: async () => restaurant,
    suggest: (rid, kinds) => suggestForGuest(rid, kinds),
    whisper: async (w) => { whispers.push(w); return true; },
    log: { info: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')) },
    ...extra,
  });

  const call = async (c, { user = { restaurantId: RID, id: 'cap1', role: 'captain' }, body = Buffer.from('wav') } = {}) => {
    const req = { params: { restaurantId: RID }, user, body };
    let code = 200; let payload; let nextErr;
    const res = { status(x) { code = x; return this; }, json(p) { payload = p; return this; } };
    await c.postGuest(req, res, (e) => { nextErr = e; });
    if (nextErr) throw nextErr;
    return { code, body: payload };
  };

  it('flag off → 404 before any transcription', async () => {
    restaurant.flags.posVoiceGuestAssist = false;
    const { code } = await call(ctrl());
    assert.equal(code, 404);
    assert.equal(sttCalls, 0);
  });

  it('another restaurant\'s staff → 403', async () => {
    const { code } = await call(ctrl(), { user: { restaurantId: 'x', id: 'c' } });
    assert.equal(code, 403);
    assert.equal(sttCalls, 0);
  });

  it('voice disabled → 403, no STT', async () => {
    restaurant.settings.fastPos.voiceEnabled = false;
    assert.equal((await call(ctrl())).code, 403);
    assert.equal(sttCalls, 0);
  });

  it('no audio → 400', async () => {
    assert.equal((await call(ctrl(), { body: Buffer.alloc(0) })).code, 400);
  });

  it('a menu question whispers a suggestion to the captain who asked', async () => {
    const { code, body } = await call(ctrl());
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: true });
    assert.equal(whispers.length, 1);
    assert.deepEqual(whispers[0], {
      staffId: 'cap1', lineId: 'floor_guest_suggest', params: { topic: 'Spicy', names: ['Chicken 65'] }, priority: 'routine',
    });
  });

  it('table talk → no whisper', async () => {
    transcript = 'haan ji do minute';
    const { body } = await call(ctrl());
    assert.deepEqual(body, { suggested: false });
    assert.equal(whispers.length, 0);
  });

  it('a question with no matching dish → no whisper', async () => {
    transcript = 'jain kya hai';
    assert.deepEqual((await call(ctrl())).body, { suggested: false });
    assert.equal(whispers.length, 0);
  });

  it('STT failure → 200 { suggested: false }, never a 5xx', async () => {
    sttFails = true;
    const { code, body } = await call(ctrl());
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('restaurant load failure → 200 { suggested: false }, no STT', async () => {
    const { code, body } = await call(ctrl({ loadRestaurant: async () => { throw new Error('mongo down'); } }));
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
    assert.equal(sttCalls, 0);
  });

  it('no STT configured → 200 { suggested: false }', async () => {
    const { code, body } = await call(ctrl({ getStt: () => null }));
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('menu failure → 200 { suggested: false }', async () => {
    const { code, body } = await call(ctrl({ suggest: async () => { throw new Error('mongo down'); } }));
    assert.equal(code, 200);
    assert.deepEqual(body, { suggested: false });
  });

  it('stores nothing and never repeats the guest\'s words', async () => {
    const before = await Promise.all([VoiceTurn.countDocuments(), VoiceMiss.countDocuments(), ChotuScopeAudit.countDocuments()]);
    const printed = [];
    const orig = { log: console.log, info: console.info, warn: console.warn, error: console.error };
    for (const k of Object.keys(orig)) console[k] = (...a) => printed.push(a.join(' '));
    let body;
    try {
      ({ body } = await call(ctrl({ log: console })));
      sttFails = true;
      await call(ctrl({ log: console }));
    } finally {
      Object.assign(console, orig);
    }
    const after = await Promise.all([VoiceTurn.countDocuments(), VoiceMiss.countDocuments(), ChotuScopeAudit.countDocuments()]);
    assert.deepEqual(after, before);
    assert.equal(JSON.stringify(body).includes('spicy kya'), false);
    assert.equal(body.transcript, undefined);
    for (const line of [...printed, ...logs]) assert.equal(line.includes(GUEST_WORDS), false, `logged guest words: ${line}`);
  });
});
