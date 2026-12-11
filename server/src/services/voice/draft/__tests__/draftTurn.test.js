import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeDraftTurn } from '../draftTurn.js';
import { routeUtterance } from '../../voiceRouter.js';
import { makeFakeStore } from './fakeStore.js';

const MENU = [
  { _id: 'm1', name: 'Paneer Tikka', category: 'Starters' },
  { _id: 'm2', name: 'Naan', category: 'Breads' },
  { _id: 'm3', name: 'Dal Makhani', category: 'Mains' },
  { _id: 'm4', name: 'Omelette', category: 'Breakfast', priceVariants: [{ key: 'h', label: 'Half', price: 60 }, { key: 'f', label: 'Full', price: 120 }] },
  { _id: 'm5', name: 'Cold Coffee', category: 'Drinks', priceVariants: [{ key: 'ac', label: 'AC', price: 120 }, { key: 'non_ac', label: 'Non AC', price: 100 }] },
  { _id: 'm6', name: 'Gulab Jamun', category: 'Desserts', isAvailable: false },
];
const TABLES = { 4: { _id: 't4', tableNumber: 4, isAc: true }, 7: { _id: 't7', tableNumber: 7 } };

describe('draftTurn', () => {
  let store, punches, turn, punchResult;

  beforeEach(() => {
    store = makeFakeStore();
    punches = [];
    punchResult = null;
    let n = 0;
    turn = makeDraftTurn({
      store,
      loadMenu: async () => MENU,
      findTable: async (_rid, num) => TABLES[num] || null,
      punch: async ({ draft, ctx }) => {
        punches.push({ draft, ctx });
        return punchResult || { ok: true, orderId: 'o1', orderNumber: 'ORD-0001' };
      },
      newLineId: () => `L${++n}`,
    });
  });

  const say = async (text, { deviceId = 'dev-1', staffId = 's1', ctx = 'req' } = {}) =>
    turn.apply({ restaurantId: 'r1', deviceId, staffId, route: routeUtterance(text, { surface: 'floor' }), ctx });
  const ids = (out) => out.say.map((s) => s.lineId);

  // The issue's "done when", minus the locked phone (that is the route test's job).
  it('table → dish → dish → punch makes one correct order and acks every line', async () => {
    const t1 = await say('table number char chalu kar do');
    assert.deepEqual(ids(t1), ['draft_table_opened']);
    assert.equal(t1.say[0].params.tableNumber, 4);

    const t2 = await say('paneer tikka');
    assert.deepEqual(ids(t2), ['draft_line_added']);
    assert.deepEqual(t2.say[0].params.items, [{ name: 'Paneer Tikka', qty: 1 }]);

    const t3 = await say('char naan');
    assert.deepEqual(ids(t3), ['draft_line_added']);
    assert.deepEqual(t3.say[0].params.items, [{ name: 'Naan', qty: 4 }]);
    assert.notEqual(t3.say[0].params.tail, t2.say[0].params.tail, 'two acks in a row should not sound the same');

    const t4 = await say('punch kar do', { ctx: 'the-request' });
    assert.deepEqual(ids(t4), ['draft_punched']);
    assert.equal(punches.length, 1);
    assert.equal(punches[0].ctx, 'the-request');
    assert.equal(punches[0].draft.tableId, 't4');
    assert.deepEqual(
      punches[0].draft.lines.map((l) => [l.menuItemId, l.qty]),
      [['m1', 1], ['m2', 4]],
    );
    assert.equal(t4.draft, null, 'a punched draft is gone');
    assert.equal(store.drafts[0].status, 'punched');
    assert.equal(store.drafts[0].orderNumber, 'ORD-0001');
  });

  // Found live (F5): a dish that merges into an existing line leaves the line
  // count alone, so a tail keyed on it repeated — "ho gaya, aage?" twice running.
  it('moves the ack tail on even when a dish merges into an existing line', async () => {
    await say('table 4 chalu karo');
    const a = await say('char naan');
    const b = await say('char naan');
    const c = await say('paneer tikka');
    assert.deepEqual(b.say[0].params.items, [{ name: 'Naan', qty: 4 }]);
    const tails = [a, b, c].map((t) => t.say[0].params.tail);
    assert.deepEqual(tails, [0, 1, 2], 'first ack is product wording, then each one differs');
  });

  it('survives a restart: the next turn finds the draft in the store, not in memory', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    const out = await say('kya kya hai order mein');
    assert.deepEqual(ids(out), ['draft_readback']);
    assert.deepEqual(out.say[0].params, { tableNumber: 4, items: [{ name: 'Paneer Tikka', qty: 1 }] });
    assert.equal(out.draft.lines.length, 1);
  });

  it('keeps two people on two devices on their own drafts', async () => {
    await say('table 4 chalu karo', { deviceId: 'a', staffId: 's1' });
    const other = await say('paneer tikka', { deviceId: 'b', staffId: 's2' });
    assert.deepEqual(ids(other), ['draft_no_table']);
  });

  it('#264 bug 1: the same person carries on from another device', async () => {
    await say('table 4 chalu karo', { deviceId: 'a' });
    await say('paneer tikka', { deviceId: 'a' });
    const other = await say('do naan', { deviceId: 'b' });
    assert.deepEqual(ids(other), ['draft_table_moved', 'draft_line_added'], 'told which table it landed on');
    assert.deepEqual(other.draft.lines.map((l) => l.name), ['Paneer Tikka', 'Naan']);
    assert.equal(other.draft.tableNumber, 4);
  });

  it('reopening the same table on another device picks up that draft', async () => {
    await say('table 4 chalu karo', { deviceId: 'a' });
    await say('paneer tikka', { deviceId: 'a' });
    const other = await say('table 4 chalu karo', { deviceId: 'b' });
    assert.deepEqual(other.draft.lines.map((l) => l.name), ['Paneer Tikka']);
  });

  it('a shared login cannot punch or cancel another device\'s order', async () => {
    await say('table 4 chalu karo', { deviceId: 'a' });
    await say('paneer tikka', { deviceId: 'a' });
    assert.deepEqual(ids(await say('punch kar do', { deviceId: 'b' })), ['draft_no_table']);
    assert.equal(store.drafts[0].status, 'open');
    assert.equal(store.drafts[0].deviceId, 'a');
  });

  it('with several drafts open, a dish with no table goes nowhere', async () => {
    await say('table 4 chalu karo', { deviceId: 'a' });
    await say('table 7 chalu karo', { deviceId: 'b' });
    assert.deepEqual(ids(await say('do naan', { deviceId: 'c' })), ['draft_no_table']);
  });

  it('a shared login opening a different table starts its own order', async () => {
    await say('table 4 chalu karo', { deviceId: 'a' });
    await say('paneer tikka', { deviceId: 'a' });
    const other = await say('table 7 chalu karo', { deviceId: 'b' });
    assert.equal(other.draft.tableNumber, 7);
    assert.deepEqual(other.draft.lines, []);
    assert.equal((await say('do naan', { deviceId: 'a' })).draft.tableNumber, 4);
  });

  it('opens the table and takes the order in one sentence', async () => {
    const out = await say('table 4 pe do naan add kar do');
    assert.deepEqual(ids(out), ['draft_table_opened', 'draft_line_added']);
    assert.deepEqual(out.draft.lines.map((l) => [l.name, l.qty]), [['Naan', 2]]);
  });

  it('adds the same dish onto one line instead of two', async () => {
    await say('table 4 chalu karo');
    await say('do naan');
    const out = await say('do naan');
    assert.deepEqual(out.draft.lines.map((l) => [l.name, l.qty]), [['Naan', 4]]);
  });

  it('asks for a dish before a table is open, and adds nothing', async () => {
    const out = await say('paneer tikka');
    assert.deepEqual(ids(out), ['draft_no_table']);
    assert.equal(store.drafts.length, 0);
  });

  it('names an unknown table', async () => {
    const out = await say('table 9 chalu karo');
    assert.deepEqual(ids(out), ['draft_unknown_table']);
    assert.equal(out.say[0].params.tableNumber, 9);
  });

  it('refuses to drop an unpunched order when another table is opened', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    const out = await say('table 7 chalu karo');
    assert.deepEqual(ids(out), ['draft_pending_other_table']);
    assert.equal(out.say[0].params.tableNumber, 4);
    assert.equal(out.draft.tableNumber, 4);
  });

  it('replaces an empty draft when another table is opened', async () => {
    await say('table 4 chalu karo');
    const out = await say('table 7 chalu karo');
    assert.deepEqual(ids(out), ['draft_table_opened']);
    assert.equal(out.draft.tableNumber, 7);
    assert.equal(store.drafts.filter((d) => d.active).length, 1);
  });

  it('re-opening the same table keeps its lines', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    const out = await say('table 4 chalu karo');
    assert.deepEqual(ids(out), ['draft_table_opened']);
    assert.equal(out.draft.lines.length, 1);
  });

  it('removes a dish, or takes away the count said', async () => {
    await say('table 4 chalu karo');
    await say('char naan');
    await say('paneer tikka');
    let out = await say('do naan hata do');
    assert.deepEqual(ids(out), ['draft_qty_set']);
    assert.deepEqual(out.say[0].params, { name: 'Naan', qty: 2 });
    out = await say('paneer tikka hata do');
    assert.deepEqual(ids(out), ['draft_line_removed']);
    assert.deepEqual(out.draft.lines.map((l) => [l.name, l.qty]), [['Naan', 2]]);
  });

  it('says a dish is not in the order rather than removing something else', async () => {
    await say('table 4 chalu karo');
    await say('char naan');
    const out = await say('dal makhani hata do');
    assert.deepEqual(ids(out), ['draft_not_in_order']);
    assert.equal(out.say[0].params.name, 'Dal Makhani');
    assert.equal(out.draft.lines.length, 1);
  });

  it('sets a quantity on the dish named', async () => {
    await say('table 4 chalu karo');
    await say('char naan');
    const route = { kind: 'command', intent: 'set_quantity', itemPhrase: 'naan', qty: 6 };
    const out = await turn.apply({ restaurantId: 'r1', deviceId: 'dev-1', route });
    assert.deepEqual(ids(out), ['draft_qty_set']);
    assert.equal(out.draft.lines[0].qty, 6);
  });

  it('notes a dish', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    const out = await say('paneer tikka mein kam spicy');
    assert.deepEqual(ids(out), ['draft_note_added']);
    assert.equal(out.draft.lines[0].note, 'kam spicy');
  });

  it('asks Half or Full instead of guessing a size', async () => {
    await say('table 4 chalu karo');
    const out = await say('omelette');
    assert.deepEqual(ids(out), ['draft_which_variant']);
    assert.deepEqual(out.say[0].params, { name: 'Omelette', labels: ['Half', 'Full'] });
    assert.equal(out.draft.lines.length, 0);
    const again = await say('omelette half');
    assert.deepEqual(ids(again), ['draft_line_added']);
    assert.deepEqual(again.draft.lines.map((l) => [l.name, l.variantLabel]), [['Omelette', 'Half']]);
  });

  it('prices a legacy AC/non-AC dish from the table, as the punch does', async () => {
    await say('table 4 chalu karo');
    const out = await say('cold coffee');
    assert.equal(out.draft.lines[0].variantLabel, 'AC');
  });

  it('says an unavailable dish is out instead of acking food that never reaches the kitchen', async () => {
    await say('table 4 chalu karo');
    const out = await say('gulab jamun');
    assert.deepEqual(ids(out), ['draft_unavailable']);
    assert.equal(out.draft.lines.length, 0);
  });

  it('reports a dish it could not place as a miss for the learning loop', async () => {
    await say('table 4 chalu karo');
    const out = await say('zzqx flurb');
    assert.deepEqual(ids(out), ['ack_not_understood']);
    assert.equal(out.misses.length, 1);
  });

  it('punches nothing when the draft is empty', async () => {
    await say('table 4 chalu karo');
    const out = await say('punch kar do');
    assert.deepEqual(ids(out), ['draft_empty']);
    assert.equal(punches.length, 0);
  });

  it('a repeated punch after the order went through says so and punches nothing', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    await say('punch kar do');
    const out = await say('punch kar do');
    assert.deepEqual(ids(out), ['draft_already_punched']);
    assert.equal(punches.length, 1);
  });

  it('a punch that fails keeps every line so it can be fixed and punched again', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    punchResult = { ok: false, error: 'One or more items are not available' };
    const out = await say('punch kar do');
    assert.deepEqual(ids(out), ['draft_punch_failed']);
    assert.equal(out.draft.status, 'open');
    assert.equal(out.draft.lines.length, 1);
    punchResult = null;
    assert.deepEqual(ids(await say('punch kar do')), ['draft_punched']);
  });

  it('a punch that throws is treated as failed, not lost', async () => {
    await say('table 4 chalu karo');
    await say('paneer tikka');
    turn = makeDraftTurn({
      store, loadMenu: async () => MENU, findTable: async () => TABLES[4],
      punch: async () => { throw new Error('db down'); },
    });
    const out = await say('punch kar do');
    assert.deepEqual(ids(out), ['draft_punch_failed']);
    assert.equal(store.drafts[0].status, 'open');
  });

  describe('cancelling (a wrong cancel loses a real order)', () => {
    const withDish = async () => { await say('table 4 chalu karo'); await say('paneer tikka'); };

    it('asks first when there is food on it, then a yes cancels', async () => {
      await withDish();
      assert.deepEqual(ids(await say('order cancel karo')), ['draft_cancel_ask']);
      assert.equal(store.drafts[0].active, true);
      const out = await say('haan');
      assert.deepEqual(ids(out), ['draft_cancelled']);
      assert.equal(out.draft, null);
    });

    it('a no keeps it, with every dish', async () => {
      await withDish();
      await say('order cancel karo');
      assert.deepEqual(ids(await say('nahi')), ['draft_cancel_kept']);
      assert.equal(store.drafts[0].active, true);
      assert.equal(store.drafts[0].lines.length, 1);
    });

    it('saying it again answers the question', async () => {
      await withDish();
      await say('order cancel karo');
      assert.deepEqual(ids(await say('haan cancel kar do')), ['draft_cancelled']);
    });

    it('carrying on with the order drops the question, so a later yes cancels nothing', async () => {
      await withDish();
      await say('order cancel karo');
      assert.deepEqual(ids(await say('do naan')), ['draft_line_added']);
      await say('haan');
      assert.equal(store.drafts[0].active, true);
      assert.equal(store.drafts[0].lines.length, 2);
    });

    it('a yes long after the question cancels nothing', async () => {
      await withDish();
      await say('order cancel karo');
      store.drafts[0].cancelAskedAt = new Date(Date.now() - 60 * 1000);
      await say('haan');
      assert.equal(store.drafts[0].active, true);
    });

    it('an empty draft has nothing to ask about', async () => {
      await say('table 4 chalu karo');
      assert.deepEqual(ids(await say('order cancel karo')), ['draft_cancelled']);
    });

    it('naming another table cancels nothing', async () => {
      await withDish();
      const out = await say('table 7 ka order cancel karo');
      assert.deepEqual(ids(out), ['draft_cancel_other_table']);
      assert.deepEqual(out.say[0].params, { tableNumber: 7, heldTable: 4 });
      assert.equal(store.drafts[0].active, true);
    });

    it('naming the table this draft is on asks as usual', async () => {
      await withDish();
      assert.deepEqual(ids(await say('table 4 ka order cancel karo')), ['draft_cancel_ask']);
    });

    it('naming a table with no draft here says so', async () => {
      assert.deepEqual(ids(await say('table 4 ka order cancel karo')), ['draft_cancel_no_order']);
    });
  });

  it('says to use the screen for floor commands the draft does not cover', async () => {
    await say('table 4 chalu karo');
    const out = await turn.apply({ restaurantId: 'r1', deviceId: 'dev-1', route: { kind: 'command', intent: 'settle' } });
    assert.deepEqual(ids(out), ['draft_not_supported']);
  });

  it('does not understand what is not a command', async () => {
    const out = await turn.apply({ restaurantId: 'r1', deviceId: 'dev-1', route: { kind: 'unknown' } });
    assert.deepEqual(ids(out), ['ack_not_understood']);
  });
});
