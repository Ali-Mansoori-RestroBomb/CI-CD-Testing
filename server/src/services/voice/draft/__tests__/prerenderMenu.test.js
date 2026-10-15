import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeMenuPrerender, menuPhrases } from '../prerenderMenu.js';
import { makeTtsCache } from '../../ttsCache.js';
import { makeSpeaker } from '../speakLines.js';
import { makeDraftTurn } from '../draftTurn.js';
import { makeFakeStore } from './fakeStore.js';
import { routeUtterance } from '../../voiceRouter.js';

const MENU = [
  { _id: 'm1', name: 'Paneer Tikka', priceVariants: [] },
  { _id: 'm2', name: 'Dal Makhani', priceVariants: [{ key: 'half', label: 'Half' }, { key: 'full', label: 'Full' }] },
  { _id: 'm3', name: 'Naan' },
];

describe('menuPhrases', () => {
  it('is every name the ack can say: each dish, and each dish with each size', () => {
    assert.deepEqual(menuPhrases(MENU), ['Paneer Tikka', 'Dal Makhani', 'Dal Makhani Half', 'Dal Makhani Full', 'Naan']);
  });

  it('skips nameless rows and duplicates', () => {
    assert.deepEqual(menuPhrases([{ name: 'Naan' }, { name: 'Naan' }, {}, null]), ['Naan']);
  });
});

describe('makeMenuPrerender', () => {
  const quiet = () => {};

  it('warms every phrase and reports what it did', async () => {
    const warmed = [];
    const pre = makeMenuPrerender({
      loadMenu: async () => MENU, isEnabled: async () => true, log: quiet,
      warm: async (t) => { warmed.push(t); return t === 'Naan' ? 'stored' : 'rendered'; },
    });
    const stats = await pre.menu('r1');
    assert.equal(stats.total, 5);
    assert.equal(stats.rendered, 4);
    assert.equal(stats.stored, 1);
    assert.deepEqual(warmed.sort(), menuPhrases(MENU).sort());
  });

  it('does nothing for a store not on the server draft', async () => {
    let loaded = false;
    const pre = makeMenuPrerender({
      loadMenu: async () => { loaded = true; return MENU; }, isEnabled: async () => false, log: quiet,
      warm: async () => assert.fail('must not render'),
    });
    assert.equal((await pre.menu('r1')).skipped, true);
    assert.equal(loaded, false);
  });

  it('stops at the first "off" — with no TTS key nothing else will render either', async () => {
    let calls = 0;
    const pre = makeMenuPrerender({
      loadMenu: async () => MENU, isEnabled: async () => true, log: quiet, concurrency: 1,
      warm: async () => { calls++; return 'off'; },
    });
    await pre.menu('r1');
    assert.equal(calls, 1);
  });

  it('counts a failed dish and carries on — pre-render is never load-bearing', async () => {
    const pre = makeMenuPrerender({
      loadMenu: async () => MENU, isEnabled: async () => true, log: quiet,
      warm: async (t) => { if (t === 'Naan') throw new Error('429'); return 'rendered'; },
    });
    const stats = await pre.menu('r1');
    assert.equal(stats.failed, 1);
    assert.equal(stats.rendered, 4);
  });

  it('never has more than `concurrency` TTS calls in flight', async () => {
    let live = 0; let peak = 0;
    const many = Array.from({ length: 20 }, (_, i) => ({ name: `Dish ${i}` }));
    const pre = makeMenuPrerender({
      loadMenu: async () => many, isEnabled: async () => true, log: quiet, concurrency: 3,
      warm: async () => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 2)); live--; return 'rendered'; },
    });
    await pre.menu('r1');
    assert.equal(peak, 3);
  });

  it('renders just the dishes it is handed (a dish added or renamed)', async () => {
    const warmed = [];
    const pre = makeMenuPrerender({
      loadMenu: async () => assert.fail('not the whole menu'), isEnabled: async () => true, log: quiet,
      warm: async (t) => { warmed.push(t); return 'rendered'; },
    });
    await pre.dishes('r1', [{ name: 'Masala Chai' }]);
    assert.deepEqual(warmed, ['Masala Chai']);
  });
});

// The #173 done-when, server half: "first use of a dish is instant". After the
// pre-render, the first ack for every dish on the menu is served without a
// single TTS call on the turn.
describe('first use of a dish, after the pre-render', () => {
  it('needs no TTS call on the turn — for a plain dish, a counted dish, or a sized dish', async () => {
    const calls = [];
    const tts = { voiceId: 'v', async synthesize(t) { calls.push(t); return { audio: Buffer.from(t) }; } };
    const cache = makeTtsCache({ getTts: () => tts });
    await makeMenuPrerender({ loadMenu: async () => MENU, isEnabled: async () => true, warm: cache.warm, log: () => {} }).menu('r1');
    calls.length = 0;

    const draftTurn = makeDraftTurn({
      store: makeFakeStore(),
      loadMenu: async () => MENU,
      findTable: async (_r, n) => ({ _id: `t${n}`, tableNumber: n }),
      punch: async () => ({ ok: true }),
    });
    const speak = makeSpeaker({ synthesize: cache.synthesize });
    const turn = async (text) => {
      const out = await draftTurn.apply({ restaurantId: 'r1', deviceId: 'd1', staffId: 's1', surface: 'floor', route: routeUtterance(text, { surface: 'floor' }), ctx: {} });
      return speak(out.say);
    };

    await turn('table 4 chalu karo');
    calls.length = 0; // the table line is a sentence, not a dish — not what #173 is about
    for (const said of ['paneer tikka', 'char naan', 'dal makhani half']) {
      const out = await turn(said);
      assert.ok(out.some((w) => w.lineId === 'draft_item_name'), `"${said}" was acked as clips: ${JSON.stringify(out.map((w) => w.lineId))}`);
    }
    assert.deepEqual(calls, [], 'every dish name came from the pre-rendered cache');
  });
});
