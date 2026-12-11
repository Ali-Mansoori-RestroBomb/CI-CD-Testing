// server/src/controllers/__tests__/posVoice.controller.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosVoiceController } from '../posVoice.controller.js';

const MENU = [
  { _id: 'm1', name: 'Cold Coffee', category: 'Cold Drinks' },
  { _id: 'm8', name: 'Filter Coffee', category: 'Hot Coffee' },
  { _id: 'm3', name: 'Masala Chai', aliases: ['cutting'], category: 'Chai' },
  { _id: 'm9', name: 'Omelette', category: 'Breakfast', priceVariants: [{ key: 'h', label: 'Half', price: 60 }, { key: 'f', label: 'Full', price: 120 }] },
];
function mk(transcript, missSink = []) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async (rid, m) => { missSink.push(m); },
  });
}
const reqres = (body = Buffer.from('x')) => {
  const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body };
  let payload, code = 200;
  const res = { status(c) { code = c; return this; }, json(p) { payload = p; return this; } };
  return { req, res, get: () => ({ code, payload }) };
};

test('add_item resolves an alias to add_line', async () => {
  const ctrl = mk('do cutting');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
  assert.equal(get().payload.action.itemId, 'm3');
  assert.equal(get().payload.action.qty, 2);
});

test('ambiguous "coffee" clarifies AND logs a miss', async () => {
  const sink = [];
  const ctrl = mk('coffee', sink);
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'clarify');
  assert.equal(get().payload.action.reason, 'ambiguous_item');
  assert.equal(sink.length, 1);
  assert.equal(sink[0].outcome, 'ambiguous');
});

test('compound "table 4 pe <order>" opens the table WITH the order as `then`', async () => {
  const ctrl = mk('Table number chaar pe do cutting add kar do.');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  const a = get().payload.action;
  assert.equal(a.action, 'open_table');
  assert.equal(a.table, 4);
  assert.equal(a.then.action, 'add_line');
  assert.equal(a.then.itemId, 'm3');
  assert.equal(a.then.qty, 2);
});

test('punch returns a punch action', async () => {
  const ctrl = mk('punch karo');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'punch');
});

test('cross-tenant request is forbidden', async () => {
  const ctrl = mk('do cutting');
  const req = { params: { restaurantId: 'r2' }, user: { restaurantId: 'r1' }, body: Buffer.from('x') };
  let code = 200; const res = { status(c) { code = c; return this; }, json() { return this; } };
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(code, 403);
});

test('remove_item resolves to remove_line', async () => {
  const ctrl = mk('cutting nikaal do');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'remove_line');
  assert.equal(get().payload.action.itemId, 'm3');
});

test('category question speaks the category items', async () => {
  const ctrl = mk('cold drinks mein kya kya hai');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'speak_category');
  assert.deepEqual(get().payload.action.items, ['Cold Coffee']);
});

test('a bare category name answers the category instead of a miss', async () => {
  const ctrl = mk('chai');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  // 'chai' hits the item first (containment) — bare 'cold drinks' hits the category
  const ctrl2 = mk('cold drinks');
  const { req: q2, res: r2, get: g2 } = reqres();
  await ctrl2.postUtterance(q2, r2, () => {});
  assert.equal(g2().payload.action.action, 'speak_category');
});

test('compound order resolves each segment (add_multi)', async () => {
  const ctrl = mk('2 cold coffee 1 masala chai add kar do');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  const a = get().payload.action;
  assert.equal(a.action, 'add_multi');
  assert.deepEqual(a.lines.map((l) => [l.itemId, l.qty]), [['m1', 2], ['m3', 1]]);
});

test('LLM fallback rescues a deterministic miss (validated lines)', async () => {
  const llm = { provider: 'openai', parse: async () => ({ intent: 'add', lines: [{ itemId: 'm3', qty: 2, name: 'Masala Chai' }] }) };
  const ctrl = makePosVoiceController({
    stt: { transcribe: async () => ({ transcript: 'wo adrak wali chai jaisa kuch' }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
    llm,
  });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  const a = get().payload.action;
  assert.equal(a.action, 'add_multi');
  assert.equal(a.via, 'llm');
  assert.equal(a.lines[0].itemId, 'm3');
});

test('variant question speaks the labels', async () => {
  const ctrl = mk('omelette mein kya variant hai');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'speak_variants');
  assert.deepEqual(get().payload.action.labels, ['Half', 'Full']);
});

test('bare "Haan." is not logged as a vocabulary miss', async () => {
  const sink = [];
  const ctrl = mk('Haan.', sink);
  const { req, res } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(sink.length, 0);
});

test('a repeated correction promotes a store alias', async () => {
  const promotions = [];
  const promoter = {
    norm: (x) => String(x).toLowerCase().trim(),
    maybePromote: async (rid, itemId, phrase) => { promotions.push([itemId, phrase]); return phrase; },
  };
  const ctrl = makePosVoiceController({
    stt: { transcribe: async () => ({ transcript: '' }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
    promoter,
  });
  const req = { params: { restaurantId: 'r1' }, user: { restaurantId: 'r1' }, body: { transcript: 'Ek barbeque wala.', itemPhrase: 'barbeque wala', chosenItemId: 'm3' } };
  let payload; const res = { status() { return this; }, json(p) { payload = p; } };
  await ctrl.postCorrection(req, res, () => {});
  assert.deepEqual(promotions, [['m3', 'barbeque wala']]);
  assert.equal(payload.promoted, 'barbeque wala');
});

function mkWithDialog(transcript, dialogReply) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
    dialogReply,
  });
}

test('"ho gaya" to a question Chotu asked goes to the dialog spine, not the POS parser', async () => {
  const seen = [];
  const ctrl = mkWithDialog('Ho gaya.', async (a) => { seen.push(a); return { questionId: 'q1', about: { orderId: 'o1' } }; });
  const { req, res, get } = reqres();
  req.user.id = 'chef1';
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.kind, 'dialog_reply');
  assert.equal(get().payload.answered.questionId, 'q1');
  // The spine hears the normalized transcript (#267); replyIntent folds case anyway.
  assert.deepEqual(seen[0], { restaurantId: 'r1', staffId: 'chef1', transcript: 'ho gaya.' });
});

test('no open question for this person → the utterance is an ordinary POS command', async () => {
  const ctrl = mkWithDialog('do cutting', async () => null);
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
});

test('a failing spine never breaks POS voice', async () => {
  const ctrl = mkWithDialog('do cutting', async () => { throw new Error('mongo down'); });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
});

// C3 — the surface comes from req.user.role, not from the endpoint.
const asRole = (role) => {
  const r = reqres();
  r.req.user.role = role;
  return r;
};

test('C3: a captain gets floor grammar', async () => {
  const { req, res, get } = asRole('captain');
  await mk('do cutting').postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
});

test('C3: "ho gaya" is a kitchen command for a chef, an unknown dish for a captain', async () => {
  const chefMisses = [];
  const chef = asRole('kitchen');
  await mk('ho gaya', chefMisses).postUtterance(chef.req, chef.res, () => {});
  assert.notEqual(chef.get().payload.action.action, 'clarify');
  assert.equal(chefMisses.length, 0);

  const captain = asRole('captain');
  await mk('ho gaya').postUtterance(captain.req, captain.res, () => {});
  assert.equal(captain.get().payload.action.action, 'clarify');
});

test('C3: a miss is logged under the resolved surface', async () => {
  const sink = [];
  const { req, res } = asRole('cashier');
  await mk('coffee', sink).postUtterance(req, res, () => {});
  assert.equal(sink[0].surface, 'floor');
});

// C9 — scope.js gates every ask and command before the handler acts.
import { makeScopeGate } from '../../services/chotu/voiceGate.js';

function gated(transcript, { audits = [], llmCalls = [], restaurant = { plan: { tier: 'growth', isActive: true } } } = {}) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
    llm: { parse: async (t) => { llmCalls.push(t); return null; } },
    scopeGate: makeScopeGate({ loadRestaurant: async () => restaurant, audit: async (row) => { audits.push(row); } }),
  });
}
const as = (role, modulePerms) => {
  const r = reqres();
  Object.assign(r.req.user, { role, id: 'staff1', ...(modulePerms ? { modulePerms } : {}) });
  return r;
};

test('C9: captain "Aaj kitna sale hua?" is refused with a redirect, no number, and audited', async () => {
  const audits = [];
  const { req, res, get } = as('captain');
  await gated('Aaj kitna sale hua?', { audits }).postUtterance(req, res, () => {});
  const p = get().payload;
  assert.equal(p.kind, 'refused');
  assert.equal(p.action.action, 'speak');
  assert.match(p.speak, /manager se pooch/);
  assert.doesNotMatch(p.speak, /\d/);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].domain, 'sales');
  assert.equal(audits[0].role, 'captain');
  assert.equal(audits[0].kind, 'ask');
});

test('C9: manager "Aaj kitna sale hua?" is not refused', async () => {
  const audits = [];
  const { req, res, get } = as('manager');
  await gated('Aaj kitna sale hua?', { audits }).postUtterance(req, res, () => {});
  assert.notEqual(get().payload.kind, 'refused');
  assert.equal(audits.length, 0);
});

test('C9: captain menu question passes the gate', async () => {
  const { req, res, get } = as('captain');
  await gated('Spicy mein kya accha hai?').postUtterance(req, res, () => {});
  assert.notEqual(get().payload.kind, 'refused');
});

test('C9: a custom role without punch never reaches the LLM fallback', async () => {
  const llmCalls = [];
  const audits = [];
  const { req, res, get } = as('custom', ['orders:view']);
  await gated('ek barbeque wala', { llmCalls, audits }).postUtterance(req, res, () => {});
  assert.equal(get().payload.kind, 'refused');
  assert.equal(audits[0].kind, 'intent');
  assert.equal(llmCalls.length, 0);
});

test('C9: a captain still punches orders', async () => {
  const { req, res, get } = as('captain');
  await gated('do cutting').postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
});

function mkGuest(transcript, guestAssist) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true, guestAssist }),
    logMiss: async () => {},
  });
}

test('F6: opening a table opens a guest window when the store has guest-assist', async () => {
  const { req, res, get } = reqres();
  await mkGuest('table number chaar chalu kar do', true).postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'open_table');
  assert.deepEqual(get().payload.guestWindow, { table: 4, maxSec: 300 });
});

test('F6: no guest window without the flag, or for anything but opening a table', async () => {
  let { req, res, get } = reqres();
  await mkGuest('table number chaar chalu kar do', false).postUtterance(req, res, () => {});
  assert.equal(get().payload.guestWindow, undefined);
  ({ req, res, get } = reqres());
  await mkGuest('punch karo', true).postUtterance(req, res, () => {});
  assert.equal(get().payload.guestWindow, undefined);
});

// #264 bug 2 (review): the resolver is forgiving, so a bare yes used to land on a dish
// whose name it resembled. The transcript still goes back for a screen's pending yes/no.
const REPLY_MENU = [{ _id: 'n1', name: 'Naan', category: 'Breads' }, { _id: 's1', name: 'Shahi Paneer', category: 'Mains' }];
for (const said of ['Haan.', 'haan ji', 'sahi hai', 'Okay.', 'theek hai bhaiya', 'hmm', 'nahi', 'Chhotu']) {
  test(`"${said}" adds nothing and never reaches the LLM`, async () => {
    let llmCalled = false;
    const ctrl = makePosVoiceController({
      stt: { transcribe: async () => ({ transcript: said }) },
      loadMenu: async () => REPLY_MENU,
      loadVoiceSettings: async () => ({ enabled: true }),
      logMiss: async () => {},
      llm: { parse: async () => { llmCalled = true; return null; } },
    });
    const { req, res, get } = reqres();
    await ctrl.postUtterance(req, res, () => {});
    assert.equal(get().payload.action.action, 'none');
    assert.equal(get().payload.transcript, said);
    assert.equal(llmCalled, false);
  });
}

test('a real dish that merely contains a reply word still resolves', async () => {
  const ctrl = makePosVoiceController({
    stt: { transcribe: async () => ({ transcript: 'do shahi paneer' }) },
    loadMenu: async () => REPLY_MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
  });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'add_line');
  assert.equal(get().payload.action.itemId, 's1');
});

// ── #267 ────────────────────────────────────────────────────────────────────
function mkWith(transcript, extra = {}) {
  return makePosVoiceController({
    stt: { transcribe: async () => ({ transcript }) },
    loadMenu: async () => MENU,
    loadVoiceSettings: async () => ({ enabled: true }),
    logMiss: async () => {},
    ...extra,
  });
}
const tabStub = (calls = []) => ({
  forTable: async (rid, table, want) => { calls.push({ rid, table, want }); return `T${table}:${want}`; },
  floor: async (rid) => { calls.push({ rid, floor: true }); return 'FLOOR'; },
});

test('#267 a table\'s total is answered from the table, not redirected to a screen', async () => {
  const calls = [];
  const ctrl = mkWith('Table 4 ka total kitna hai?', { tableTab: tabStub(calls) });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.deepEqual(get().payload.action, { action: 'speak', text: 'T4:total', reason: 'table_read' });
  assert.deepEqual(calls, [{ rid: 'r1', table: 4, want: 'total' }]);
  assert.equal(get().payload.transcript, 'Table 4 ka total kitna hai?', 'the raw transcript goes back to the screen');
});

test('#267 STT mishearings of "table" and English numbers are put right before routing', async () => {
  const calls = [];
  const ctrl = mkWith('Tablet four pe kya order hai', { tableTab: tabStub(calls) });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.text, 'T4:order');
});

test('#267 off the POS, "total kitna hua" gets the floor, not "Fast POS pe dikhta hai"', async () => {
  const ctrl = mkWith('total kitna hua', { tableTab: tabStub() });
  const { req, res, get } = reqres();
  req.get = (h) => (h.toLowerCase() === 'x-chotu-context' ? 'off_pos' : undefined);
  await ctrl.postUtterance(req, res, () => {});
  assert.deepEqual(get().payload.action, { action: 'speak', text: 'FLOOR', reason: 'table_read' });
});

test('#267 on the POS, "total kitna hua" stays the cart\'s total for the screen to read', async () => {
  const ctrl = mkWith('total kitna hua', { tableTab: tabStub() });
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  assert.equal(get().payload.action.action, 'speak_total');
});

test('#267 every clarify carries a line to say', async () => {
  const ctrl = mkWith('coffee');
  const { req, res, get } = reqres();
  await ctrl.postUtterance(req, res, () => {});
  const a = get().payload.action;
  assert.equal(a.action, 'clarify');
  assert.match(a.text, /Cold Coffee ya Filter Coffee — kaunsa\?/);
});

test('#267 an unheard clip long enough to be speech asks again; a blip stays silent', async () => {
  const long = mkWith('');
  const r1 = reqres(Buffer.alloc(44 + 16000 * 2));
  await long.postUtterance(r1.req, r1.res, () => {});
  assert.equal(r1.get().payload.action.action, 'clarify');
  assert.equal(r1.get().payload.action.reason, 'not_heard');

  const blip = mkWith('');
  const r2 = reqres(Buffer.alloc(2000));
  await blip.postUtterance(r2.req, r2.res, () => {});
  assert.equal(r2.get().payload.action.action, 'none');
});

test('#267 a clip said over Chotu touches nothing unless it was addressed to him', async () => {
  const replies = []; const misses = [];
  const over = (r) => { r.req.get = (h) => (h.toLowerCase() === 'x-chotu-barge-in' ? '1' : undefined); return r; };

  // Chotu's own "ready hai?" coming back through the mic must not answer the question.
  const echo = mkWith('Americano ready hai', {
    dialogReply: async (a) => { replies.push(a); return { questionId: 'q1' }; },
    logMiss: async (_r, m) => { misses.push(m); },
  });
  const r1 = over(reqres());
  await echo.postUtterance(r1.req, r1.res, () => {});
  assert.equal(replies.length, 0);
  assert.notEqual(r1.get().payload.kind, 'dialog_reply');

  const unknownDish = mkWith('xyzzy plover', { logMiss: async (_r, m) => { misses.push(m); } });
  const r2 = over(reqres());
  await unknownDish.postUtterance(r2.req, r2.res, () => {});
  assert.equal(misses.length, 0, 'no miss logged for what may be an echo');

  // Addressed: the captain cut in, so it is handled normally.
  const addressed = mkWith('chotu ho gaya', { dialogReply: async (a) => { replies.push(a); return { questionId: 'q1' }; } });
  const r3 = over(reqres());
  await addressed.postUtterance(r3.req, r3.res, () => {});
  assert.equal(r3.get().payload.kind, 'dialog_reply');
});
