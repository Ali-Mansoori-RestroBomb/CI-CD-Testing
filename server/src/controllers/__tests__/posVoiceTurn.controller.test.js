import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makePosVoiceTurnController } from '../posVoiceTurn.controller.js';
import { makeDraftTurn } from '../../services/voice/draft/draftTurn.js';
import { makeSpeaker } from '../../services/voice/draft/speakLines.js';
import { makeFakeStore } from '../../services/voice/draft/__tests__/fakeStore.js';
import { makeScopeGate } from '../../services/chotu/voiceGate.js';
import { LINES } from '../../services/voice/lines.js';

/** What the earpiece actually says: the clips of a turn, in order, as one sentence. */
const heard = (speak) => speak.map((w) => w.text ?? LINES[w.lineId].text(w.params || {})).join(' ');

const MENU = [{ _id: 'm1', name: 'Paneer Tikka' }, { _id: 'm2', name: 'Naan' }];

/** The same turn-log contract as turnLog.js, in memory. */
function fakeTurnLog() {
  const rows = new Map();
  const key = (r, d, t) => `${r}|${d}|${t}`;
  return {
    rows,
    async begin(r, d, t) {
      const row = rows.get(key(r, d, t));
      if (!row) { rows.set(key(r, d, t), { status: 'pending' }); return { state: 'fresh' }; }
      return row.status === 'done' ? { state: 'replay', response: row.response } : { state: 'in_flight' };
    },
    async finish(r, d, t, response) { rows.set(key(r, d, t), { status: 'done', response }); },
    async drop(r, d, t) { rows.delete(key(r, d, t)); },
  };
}

describe('posVoiceTurn controller', () => {
  let restaurant, punches, misses, ctrl, turnLog, stt, gate;

  beforeEach(() => {
    restaurant = { flags: { posVoiceServerDraft: true }, settings: { fastPos: {} } };
    punches = 0;
    misses = [];
    turnLog = fakeTurnLog();
    stt = { transcribe: async () => ({ transcript: 'paneer tikka' }) };
    gate = null;
    build();
  });

  function build(extra = {}) {
    const store = makeFakeStore();
    const draftTurn = makeDraftTurn({
      store,
      loadMenu: async () => MENU,
      findTable: async (_r, n) => (n === 4 ? { _id: 't4', tableNumber: 4 } : null),
      punch: async () => { punches++; return { ok: true, orderId: 'o1', orderNumber: 'ORD-1' }; },
    });
    let n = 0;
    ctrl = makePosVoiceTurnController({
      getStt: () => stt,
      loadRestaurant: async () => restaurant,
      draftTurn,
      turnLog,
      speak: makeSpeaker({ synthesize: async (t) => `audio:${t}` }),
      scopeGate: gate,
      logMiss: async (rid, m) => { misses.push(m); },
      newTurnId: () => `srv-${++n}`,
      ...extra,
    });
  }

  const call = async ({ body, headers = {}, type = 'application/json', user = { restaurantId: 'r1', id: 's1', role: 'captain' } } = {}) => {
    const req = {
      params: { restaurantId: 'r1' }, user, body, headers,
      is: (t) => t === type,
    };
    let code = 200; let payload; let nextErr;
    const res = { status(c) { code = c; return this; }, json(p) { payload = p; return this; } };
    await ctrl.postTurn(req, res, (e) => { nextErr = e; });
    if (nextErr) throw nextErr;
    return { code, body: payload };
  };
  const json = (transcript, extra = {}) => call({ body: { deviceId: 'dev-1', transcript, ...extra } });

  it('runs the whole done-when sequence through the C1 response shape', async () => {
    const said = [];
    for (const t of ['table number char chalu kar do', 'paneer tikka', 'char naan', 'punch kar do']) {
      const { code, body } = await json(t);
      assert.equal(code, 200);
      assert.equal(body.transcript, t);
      assert.ok(body.turnId);
      // One ack per turn, and one live TTS clip in it: the rest of an ack is
      // bundled clips (F5, #173) — the count and the rotating tail.
      assert.equal(body.speak.filter((w) => w.mode === 'tts').length, 1, `one live clip for "${t}"`);
      assert.equal(body.action, undefined, 'the server applies; it never hands back an action');
      said.push(heard(body.speak));
    }
    assert.deepEqual(said, [
      'Table 4 chalu, boliye.',
      'Paneer Tikka punch kar diya hai, aage bolo.',
      'chaar Naan likh liya, aur bolo.',
      'Table 4 ka order punch ho gaya.',
    ]);
    assert.equal(punches, 1);
  });

  it('carries the draft for a screen that happens to be on', async () => {
    await json('table 4 chalu karo');
    const { body } = await json('char naan');
    assert.equal(body.draft.tableNumber, 4);
    assert.deepEqual(body.draft.lines.map((l) => [l.name, l.qty]), [['Naan', 4]]);
  });

  it('is off unless the store has the flag', async () => {
    restaurant.flags.posVoiceServerDraft = false;
    const { code, body } = await json('paneer tikka');
    assert.equal(code, 403);
    assert.equal(body.code, 'C1_FLAG_OFF');
  });

  it('respects the store turning voice off', async () => {
    restaurant.settings.fastPos.voiceEnabled = false;
    assert.equal((await json('paneer tikka')).body.code, 'C1_VOICE_DISABLED');
  });

  it('refuses another restaurant', async () => {
    const { code } = await call({ body: { deviceId: 'd', transcript: 'x' }, user: { restaurantId: 'r2' } });
    assert.equal(code, 403);
  });

  it('passes contract errors through with status and code', async () => {
    const { code, body } = await call({ body: { deviceId: 'd', transcript: 'x', cart: [] } });
    assert.equal(code, 400);
    assert.equal(body.code, 'C1_DEVICE_DECIDED');
  });

  describe('turn idempotency', () => {
    it('replays a retried turn instead of applying it twice', async () => {
      await json('table 4 chalu karo', { turnId: 'a1' });
      const first = await json('char naan', { turnId: 'a2' });
      const retry = await json('char naan', { turnId: 'a2' });
      assert.deepEqual(retry.body, first.body);
      assert.equal(retry.body.turnId, 'a2', 'the device-minted id is the turn id');
      const { body } = await json('kya kya hai order mein', { turnId: 'a3' });
      assert.equal(body.draft.lines[0].qty, 4, 'still 4 naan, not 8');
    });

    it('never punches twice for a retried punch', async () => {
      await json('table 4 chalu karo', { turnId: 'b1' });
      await json('paneer tikka', { turnId: 'b2' });
      await json('punch kar do', { turnId: 'b3' });
      const retry = await json('punch kar do', { turnId: 'b3' });
      assert.equal(punches, 1);
      assert.equal(retry.body.speak[0].lineId, 'draft_punched');
    });

    it('holds off a duplicate that arrives while the first is still running', async () => {
      await turnLog.begin('r1', 'dev-1', 'c1');
      const { code, body } = await json('paneer tikka', { turnId: 'c1' });
      assert.equal(code, 409);
      assert.equal(body.code, 'C1_TURN_IN_FLIGHT');
    });

    it('lets a turn that failed be retried fresh', async () => {
      build({ loadRestaurant: async () => restaurant, speak: async () => { throw new Error('boom'); } });
      await assert.rejects(json('table 4 chalu karo', { turnId: 'd1' }), /boom/);
      assert.equal(turnLog.rows.size, 0);
    });

    it('mints an id when the device sends none', async () => {
      const { body } = await json('table 4 chalu karo');
      assert.equal(body.turnId, 'srv-1');
      assert.equal(turnLog.rows.size, 0);
    });
  });

  describe('audio', () => {
    it('transcribes a wav turn and applies it', async () => {
      await json('table 4 chalu karo');
      const { body } = await call({ type: 'audio/wav', body: Buffer.from([1, 2]), headers: { 'x-chotu-device-id': 'dev-1' } });
      assert.equal(body.transcript, 'paneer tikka');
      assert.deepEqual(body.speak.map((w) => w.lineId), ['draft_item_name', 'floor_ack_tail_1']);
      assert.equal(body.speak[0].text, 'Paneer Tikka');
    });

    it('says it did not understand silence', async () => {
      stt = { transcribe: async () => ({ transcript: '  ' }) };
      const { body } = await call({ type: 'audio/wav', body: Buffer.from([1]), headers: { 'x-chotu-device-id': 'dev-1' } });
      assert.deepEqual(body.speak.map((s) => s.lineId), ['ack_not_understood']);
    });

    it('is a 503 with a code when no STT is configured', async () => {
      stt = null;
      const { code, body } = await call({ type: 'audio/wav', body: Buffer.from([1]), headers: { 'x-chotu-device-id': 'dev-1' } });
      assert.equal(code, 503);
      assert.equal(body.code, 'C1_STT_UNAVAILABLE');
    });
  });

  it('refuses out-of-scope speech without touching the draft (C9)', async () => {
    gate = { check: async () => ({ refusal: { speak: 'x', decision: { reason: 'role', redirectTo: 'manager' } } }) };
    build();
    const { body } = await json('table 4 chalu karo');
    assert.equal(body.speak[0].lineId, 'floor_scope_refusal');
    assert.equal(body.speak[0].text, 'Yeh main nahi bata sakta, manager se pooch lijiye.');
    assert.equal(body.draft, undefined);
  });

  // The synthetic punch skips /orders/manual's middleware, so this is the gate
  // that keeps a view-only staffer from punching by voice. The real scope.js.
  it('a staffer who may only view orders cannot open, add or punch by voice', async () => {
    const audits = [];
    gate = makeScopeGate({ loadRestaurant: async () => ({ plan: { tier: 'growth' }, flags: {} }), audit: async (r) => { audits.push(r); } });
    build();
    const viewer = { restaurantId: 'r1', id: 's9', role: 'captain', modulePerms: ['orders:view'] };
    for (const t of ['table 4 chalu karo', 'paneer tikka', 'punch kar do']) {
      const { body } = await call({ body: { deviceId: 'dev-9', transcript: t }, user: viewer });
      assert.equal(body.speak[0].lineId, 'floor_scope_refusal', t);
    }
    assert.equal(punches, 0);
    assert.equal(audits.length, 3);
  });

  it('hands a reply to a question Chotu asked to the dialog spine, not the draft', async () => {
    build({ dialogReply: async () => ({ questionId: 'q1' }) });
    const { body } = await json('ho gaya');
    assert.deepEqual(body.speak.map((s) => s.lineId), ['ack_ok']);
  });

  it('logs a dish it could not place, tagged with the surface', async () => {
    await json('table 4 chalu karo');
    await json('zzqx flurb');
    assert.equal(misses.length, 1);
    assert.equal(misses[0].surface, 'floor');
    assert.equal(misses[0].transcript, 'zzqx flurb');
  });

  it('F6: opening a table opens a guest window when the store has guest-assist', async () => {
    restaurant.flags.posVoiceGuestAssist = true;
    const { body } = await json('table 4 chalu karo');
    assert.deepEqual(body.guestWindow, { table: 4, maxSec: 300 });
    const next = await json('char naan');
    assert.equal(next.body.guestWindow, undefined);
  });

  it('F6: no guest window without the flag', async () => {
    const { body } = await json('table 4 chalu karo');
    assert.equal(body.guestWindow, undefined);
  });

  it('F6: no guest window when the table did not open', async () => {
    restaurant.flags.posVoiceGuestAssist = true;
    const { body } = await json('table 9 chalu karo'); // findTable knows only table 4
    assert.equal(body.guestWindow, undefined);
  });

  // ── #267 ──────────────────────────────────────────────────────────────────
  const tab = {
    forTable: async (_r, n, want) => `Table ${n} ${want}`,
    floor: async () => 'Abhi 2 table chal rahe hain',
  };

  it('#267 reads a named table\'s bill instead of asking for a table', async () => {
    build({ tableTab: tab, draftStore: { forStaff: async () => [] } });
    const { body } = await json('Tablet four ka total kitna hai');
    assert.equal(heard(body.speak), 'Table 4 total');
    assert.equal(body.transcript, 'Tablet four ka total kitna hai', 'the raw transcript goes back');
  });

  it('#267 with no order on the go, "total kitna hua" is the floor', async () => {
    build({ tableTab: tab, draftStore: { forStaff: async () => [] } });
    const { body } = await json('total kitna hua');
    assert.equal(heard(body.speak), 'Abhi 2 table chal rahe hain');
  });

  it('#267 with an order on the go, "total kitna hua" still reads that order', async () => {
    let floorAsked = false;
    build({ tableTab: { ...tab, floor: async () => { floorAsked = true; return 'x'; } }, draftStore: { forStaff: async () => [{ _id: 'd1' }] } });
    await json('total kitna hua');
    assert.equal(floorAsked, false);
  });
});
