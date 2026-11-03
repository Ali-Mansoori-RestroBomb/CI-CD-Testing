import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommand, parseAddItem } from '../commandGrammar.js';

describe('matchCommand (Hinglish kitchen commands)', () => {
  const cases = [
    ['ho gaya', 'done'],
    ['hogaya', 'done'],
    ['ban gaya', 'done'],
    ['Ho Gaya!', 'done'],
    ['done', 'done'],
    ['ready', 'done'],
    ['next', 'next'],
    ['agla', 'next'],
    ['next karo', 'next'],
    ['ruko', 'hold'],
    ['hold', 'hold'],
    ['rok do', 'hold'],
    ['skip karo', 'skip'],
    ['chhod do', 'skip'],
    ['phir se bolo', 'repeat'],
    ['repeat', 'repeat'],
  ];
  for (const [text, intent] of cases) {
    it(`"${text}" -> ${intent}`, () => {
      assert.equal(matchCommand(text).intent, intent);
    });
  }

  it('returns null for unrecognized speech', () => {
    assert.equal(matchCommand('kya scene hai bhai').intent, null);
  });

  it('does NOT mark done under negation (safety)', () => {
    assert.equal(matchCommand('not ready').intent, null);
    assert.equal(matchCommand('ready nahi').intent, null);
    assert.equal(matchCommand('abhi nahi hua').intent, null);
  });
  it('does NOT match complete inside incomplete (word boundary)', () => {
    assert.equal(matchCommand('order incomplete hai').intent, null);
  });
  it('returns null for empty/garbage', () => {
    assert.equal(matchCommand('').intent, null);
    assert.equal(matchCommand(null).intent, null);
  });
});

test('kitchen intent matches under kitchen surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'kitchen' }).intent, 'done');
});

test('kitchen intent does NOT match under floor surface', () => {
  assert.equal(matchCommand('ho gaya', { surface: 'floor' }).intent, 'add_item');
});

test('floor fixed command matches under floor surface only', () => {
  assert.equal(matchCommand('total kitna hua', { surface: 'floor' }).intent, 'query_total');
  assert.equal(matchCommand('total kitna hua', { surface: 'kitchen' }).intent, null);
});

test('default surface is kitchen (back-compat with existing callers)', () => {
  assert.equal(matchCommand('ho gaya').intent, 'done');
});

test('parseAddItem extracts leading Hindi number word + item phrase', () => {
  assert.deepEqual(parseAddItem(['do', 'cappuccino']), { qty: 2, itemPhrase: 'cappuccino' });
});

test('parseAddItem defaults qty to 1 when no number word', () => {
  assert.deepEqual(parseAddItem(['veg', 'pizza']), { qty: 1, itemPhrase: 'veg pizza' });
});

test('parseAddItem handles digit quantities', () => {
  assert.deepEqual(parseAddItem(['3', 'samosa']), { qty: 3, itemPhrase: 'samosa' });
});

test('parseAddItem returns null on empty tokens', () => {
  assert.equal(parseAddItem([]), null);
});

test('parseAddItem reads a TRAILING quantity ("roti paanch" = 5 roti)', () => {
  assert.deepEqual(parseAddItem(['roti', 'paanch']), { qty: 5, itemPhrase: 'roti' });
});

test('parseAddItem strips a trailing imperative verb before the quantity', () => {
  assert.deepEqual(parseAddItem(['roti', 'paanch', 'karo']), { qty: 5, itemPhrase: 'roti' });
  assert.deepEqual(parseAddItem(['roti', 'teen', 'karo']), { qty: 3, itemPhrase: 'roti' });
});

test('parseAddItem treats trailing "do" as the verb "give", not the number 2', () => {
  // "chai do" = give chai (qty stays 1); menuIndex strips the filler "do" later.
  assert.deepEqual(parseAddItem(['chai', 'do']), { qty: 1, itemPhrase: 'chai do' });
});

test('parseAddItem keeps leading quantity working ("do chai" = 2 chai)', () => {
  assert.deepEqual(parseAddItem(['do', 'chai']), { qty: 2, itemPhrase: 'chai' });
});

test('parseAddItem: a lone number with no item is not a quantity', () => {
  // "paanch" alone has no dish — don't strip it to an empty phrase.
  assert.deepEqual(parseAddItem(['paanch']), { qty: 1, itemPhrase: 'paanch' });
});

test('punch homophone fires only as a WHOLE utterance, never buried', () => {
  // Bare "paanch karo" (misheard "punch karo") -> punch.
  assert.equal(matchCommand('paanch karo', { surface: 'floor' }).intent, 'punch');
  // But "roti paanch karo" is a real quantity, NOT a punch.
  const r = matchCommand('roti paanch karo', { surface: 'floor' });
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 5);
  assert.equal(r.itemPhrase, 'roti');
});

test('add_item is the floor fallback when no fixed command matches', () => {
  const r = matchCommand('do cappuccino', { surface: 'floor' });
  assert.equal(r.intent, 'add_item');
  assert.equal(r.qty, 2);
  assert.equal(r.itemPhrase, 'cappuccino');
});

test('add_item does NOT fire on kitchen surface', () => {
  assert.equal(matchCommand('do cappuccino', { surface: 'kitchen' }).intent, null);
});

test('bigram verb strip: "samosa chaar kar do" = 4 samosa', () => {
  const r = matchCommand('samosa chaar kar do', { surface: 'floor' });
  assert.equal(r.intent, 'add_item'); assert.equal(r.qty, 4); assert.equal(r.itemPhrase, 'samosa');
});

test('remove trailer: "<item> nikaal do / cancel karo" = remove_item, never add', () => {
  const r1 = matchCommand('paneer sizzler nikaal do', { surface: 'floor' });
  assert.equal(r1.intent, 'remove_item'); assert.equal(r1.itemPhrase, 'paneer sizzler');
  const r2 = matchCommand('cutting cancel karo', { surface: 'floor' });
  assert.equal(r2.intent, 'remove_item'); assert.equal(r2.itemPhrase, 'cutting');
});

test('category question: "<X> mein kya kya hai" = query_category; bare "kya kya hai" stays query_order', () => {
  const r = matchCommand('sizzler mein kya kya hai', { surface: 'floor' });
  assert.equal(r.intent, 'query_category'); assert.equal(r.itemPhrase, 'sizzler');
  assert.equal(matchCommand('kya kya hai', { surface: 'floor' }).intent, 'query_order');
});

test('leading fillers stripped: "haa 1 barbeque chicken add kar do"', () => {
  const r = matchCommand('haa 1 barbeque chicken add kar do', { surface: 'floor' });
  assert.equal(r.intent, 'add_item'); assert.equal(r.qty, 1); assert.equal(r.itemPhrase, 'barbeque chicken');
});

test('compound order segments: "2 cappuccino 1 americano 1 eggs benedict add kar do"', () => {
  const r = matchCommand('2 cappuccino 1 americano 1 eggs benedict add kar do', { surface: 'floor' });
  assert.equal(r.intent, 'add_multi');
  assert.deepEqual(r.items, [
    { qty: 2, itemPhrase: 'cappuccino' },
    { qty: 1, itemPhrase: 'americano' },
    { qty: 1, itemPhrase: 'eggs benedict' },
  ]);
});

test('"aur" separates segments: "do samosa aur ek chai"', () => {
  const r = matchCommand('do samosa aur ek chai', { surface: 'floor' });
  assert.equal(r.intent, 'add_multi');
  assert.deepEqual(r.items, [{ qty: 2, itemPhrase: 'samosa' }, { qty: 1, itemPhrase: 'chai' }]);
});

test('variant question: "<item> mein kya variant hai" = query_variants; bare "nikaal" removes', () => {
  const r = matchCommand('eggs benedict mein kya variant hai', { surface: 'floor' });
  assert.equal(r.intent, 'query_variants'); assert.equal(r.itemPhrase, 'eggs benedict');
  const r2 = matchCommand('pancakes nikaal', { surface: 'floor' });
  assert.equal(r2.intent, 'remove_item'); assert.equal(r2.itemPhrase, 'pancakes');
});

test('grid + order-control intents (open_table / modes / hold / customer)', () => {
  assert.deepEqual(matchCommand('chotu table 4 ka order le', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  // STT wake-word drift ("chotoo/chottu") strips as a leading filler too
  assert.deepEqual(matchCommand('chotoo table 4 ka order le', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  assert.equal(matchCommand('chottu do chai add karo', { surface: 'floor' }).intent, 'add_item');
  // STT says "Table Number Chaar" / "table no 4" — the no/number filler must not break it
  assert.deepEqual(matchCommand('Chotu Table Number Chaar', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  assert.deepEqual(matchCommand('table number chaar kholo', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  assert.deepEqual(matchCommand('table no 4 kholo', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  // "table 4 pe order lo" is just the open verb — no follow-up command
  assert.deepEqual(matchCommand('table no 4 pe order lo', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  // COMPOUND: open table AND order — the rest is carried as thenText
  assert.deepEqual(
    matchCommand('table number chaar pe do cappuccino add kar do', { surface: 'floor' }),
    { intent: 'open_table', table: 4, thenText: 'do cappuccino add kar do' },
  );
  assert.deepEqual(matchCommand('table chaar kholo', { surface: 'floor' }), { intent: 'open_table', table: 4 });
  assert.equal(matchCommand('takeaway kar do', { surface: 'floor' }).intent, 'mode_takeaway');
  assert.equal(matchCommand('dine in karo', { surface: 'floor' }).intent, 'mode_dinein');
  assert.equal(matchCommand('delivery kar do', { surface: 'floor' }).intent, 'mode_delivery');
  assert.equal(matchCommand('hold pe rakho', { surface: 'floor' }).intent, 'hold_order');
  const c = matchCommand('customer ka naam rahul number 98765 43210', { surface: 'floor' });
  assert.equal(c.intent, 'set_customer'); assert.equal(c.name, 'rahul'); assert.equal(c.phone, '9876543210');
  // guard: settle's "table close" must NOT become open_table; plain adds unaffected
  assert.equal(matchCommand('table close', { surface: 'floor' }).intent, 'settle');
  assert.equal(matchCommand('2 chai', { surface: 'floor' }).intent, 'add_item');
});

describe('settle with payment method (B.2)', () => {
  it('captures an explicit method before/around a settle keyword', () => {
    assert.deepEqual(matchCommand('cash se settle karo', { surface: 'floor' }), { intent: 'settle', method: 'cash' });
    assert.deepEqual(matchCommand('UPI se bill settle karo', { surface: 'floor' }), { intent: 'settle', method: 'upi' });
    assert.deepEqual(matchCommand('card pe bill de do', { surface: 'floor' }), { intent: 'settle', method: 'card' });
  });
  it('bare settle carries no method (client will ask)', () => {
    assert.equal(matchCommand('settle karo', { surface: 'floor' }).intent, 'settle');
    assert.equal(matchCommand('settle karo', { surface: 'floor' }).method, undefined);
    assert.equal(matchCommand('bill nikaalo', { surface: 'floor' }).intent, 'print');
  });
  it('a plain method word without a settle keyword is NOT a settle', () => {
    assert.notEqual(matchCommand('cash counter khol do', { surface: 'floor' }).intent, 'settle');
  });
});

describe('settle a specific table (B.2.2 — spot map)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('"settle table N" / "table N ka bill" / "table N settle karo" carry the table', () => {
    assert.deepEqual(floor('settle table no 4'), { intent: 'settle', table: 4 });
    assert.deepEqual(floor('table 4 ka bill de do'), { intent: 'settle', table: 4 });
    assert.deepEqual(floor('table number chaar settle karo'), { intent: 'settle', table: 4 });
  });
  it('method + table together', () => {
    assert.deepEqual(floor('cash se settle table 4'), { intent: 'settle', method: 'cash', table: 4 });
  });
  it('bare settle / "table N kholo" are unaffected', () => {
    assert.equal(floor('settle karo').intent, 'settle');
    assert.equal(floor('settle karo').table, undefined);
    assert.equal(floor('table number chaar kholo').intent, 'open_table');
  });
});

describe('cancel disambiguation (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('full-order cue → cancel_order', () => {
    assert.equal(floor('poora order cancel karo').intent, 'cancel_order');
    assert.equal(floor('saara order hata do').intent, 'cancel_order');
    assert.equal(floor('sab hata do').intent, 'cancel_order');
    assert.equal(floor('cart clear karo').intent, 'cancel_order');
  });
  it('item-named cancel → remove_item for that item (existing behaviour kept)', () => {
    const r = floor('cappuccino cancel karo');
    assert.equal(r.intent, 'remove_item');
    assert.equal(r.itemPhrase, 'cappuccino');
    assert.equal(r.target, undefined);
  });
  it('bare / this-item cancel → remove last-added line', () => {
    for (const t of ['cancel karo', 'hata do', 'ye cancel karo', 'last item hata do', 'aakhri item nikaal do']) {
      assert.deepEqual(floor(t), { intent: 'remove_item', target: 'last' }, t);
    }
  });
});

describe('apply offer (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('offer keyword → apply_offer with the name phrase (offer/discount noun stripped)', () => {
    assert.deepEqual(floor('flat 10 offer laga do'), { intent: 'apply_offer', itemPhrase: 'flat 10' });
    assert.deepEqual(floor('weekend offer lagao'), { intent: 'apply_offer', itemPhrase: 'weekend' });
    assert.deepEqual(floor('discount laga do'), { intent: 'apply_offer', itemPhrase: '' });
  });
  it('bare "apply karo" is an offer apply even without the word offer', () => {
    assert.deepEqual(floor('flat 10 apply karo'), { intent: 'apply_offer', itemPhrase: 'flat 10' });
  });
  it('does NOT hijack a plain punch ("order laga do" stays punch)', () => {
    assert.equal(floor('order laga do').intent, 'punch');
    assert.equal(floor('laga do').intent, 'punch');
  });
});

describe('add note (B.2)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('"<item> mein <instruction-with-cue>" → add_note on that item', () => {
    assert.deepEqual(floor('pizza mein pyaaz mat daalo'), { intent: 'add_note', itemPhrase: 'pizza', note: 'pyaaz mat daalo' });
    assert.deepEqual(floor('coffee mein kam sugar'), { intent: 'add_note', itemPhrase: 'coffee', note: 'kam sugar' });
  });
  it('bare "note <text>" → add_note on the last line (empty itemPhrase)', () => {
    assert.deepEqual(floor('note kam teekha'), { intent: 'add_note', itemPhrase: '', note: 'kam teekha' });
  });
  it('"<item> mein <thing>" with NO cue word is NOT a note (falls through to add)', () => {
    assert.notEqual(floor('chai mein adrak').intent, 'add_note');
  });
});

describe('set quantity (B.2.1)', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  it('"<item> ki quantity N (kar do)" → set_quantity', () => {
    assert.deepEqual(floor('cappuccino ki quantity ek kar do'), { intent: 'set_quantity', qty: 1, itemPhrase: 'cappuccino' });
    assert.deepEqual(floor('paneer sizzler quantity 3'), { intent: 'set_quantity', qty: 3, itemPhrase: 'paneer sizzler' });
  });
  it('number + "rakho" → set_quantity (item or last line)', () => {
    assert.deepEqual(floor('ek rakho'), { intent: 'set_quantity', qty: 1, itemPhrase: '' });
    assert.deepEqual(floor('ek hi rakho'), { intent: 'set_quantity', qty: 1, itemPhrase: '' });
    assert.deepEqual(floor('cappuccino do rakho'), { intent: 'set_quantity', qty: 2, itemPhrase: 'cappuccino' });
  });
  it('does NOT hijack the tested trailing-qty add or hold_order', () => {
    assert.equal(floor('samosa chaar kar do').intent, 'add_item'); // add 4, unchanged
    assert.equal(floor('hold pe rakho').intent, 'hold_order');     // no number → stays hold
  });
});



describe('F4 add-vs-punch collision regression (#178)', () => {
  const floor = (text) => matchCommand(text, { surface: 'floor' });

  it('adds paneer tikka before the trailing punch command', () => {
    assert.deepEqual(floor('paneer tikka punch kar do'), {
      intent: 'add_item',
      qty: 1,
      itemPhrase: 'paneer tikka',
    });
  });

  it('preserves table opening and the compound follow-up', () => {
    assert.deepEqual(
      floor('table number char pe paneer tikka punch kar do'),
      {
        intent: 'open_table',
        table: 4,
        thenText: 'paneer tikka punch kar do',
      },
    );
  });

  it('adds two manchurian before the trailing punch command', () => {
    assert.deepEqual(floor('do manchurian punch kar do'), {
      intent: 'add_item',
      qty: 2,
      itemPhrase: 'manchurian',
    });
  });

  it('treats "paneer tikka laga do" as an add', () => {
    assert.deepEqual(floor('paneer tikka laga do'), {
      intent: 'add_item',
      qty: 1,
      itemPhrase: 'paneer tikka',
    });
  });

  it('treats "char naan daal do" as four naan', () => {
    assert.deepEqual(floor('char naan daal do'), {
      intent: 'add_item',
      qty: 4,
      itemPhrase: 'naan',
    });
  });

  it('keeps the existing "paneer tikka add karo" behavior', () => {
    assert.deepEqual(floor('paneer tikka add karo'), {
      intent: 'add_item',
      qty: 1,
      itemPhrase: 'paneer tikka',
    });
  });

  it('keeps a standalone "punch kar do" as punch', () => {
    assert.equal(floor('punch kar do').intent, 'punch');
  });
});

describe('cancelling the whole order, said the short way', () => {
  const floor = (t) => matchCommand(t, { surface: 'floor' });
  for (const t of ['order cancel karo', 'order cancel kar do', 'order cancel', 'order hata do', 'ye order cancel karo']) {
    it(`"${t}" cancels the order`, () => {
      assert.equal(floor(t).intent, 'cancel_order');
      assert.equal(floor(t).table, undefined);
    });
  }
  for (const [t, table] of [
    ['table 4 ka order cancel karo', 4], ['table 4 pe order cancel kar do', 4], ['table 4 cancel karo', 4],
    ['table 4 pe poora order cancel karo', 4], ['table number char ka order hata do', 4], ['spot 7 ka order cancel karo', 7],
  ]) {
    it(`"${t}" names table ${table}`, () => {
      const r = floor(t);
      assert.equal(r.intent, 'cancel_order');
      assert.equal(r.table, table);
    });
  }
  it('a dish named is still a remove', () => {
    assert.equal(floor('paneer tikka cancel karo').intent, 'remove_item');
    assert.equal(floor('do naan cancel karo').intent, 'remove_item');
    assert.equal(floor('cancel karo').target, 'last');
  });
  it('a dish on a table is still that dish', () => {
    assert.equal(floor('table 4 pe naan cancel karo').intent, 'open_table');
  });
  it('opening a table is still opening it', () => {
    assert.equal(floor('table 4 ka order lo').intent, 'open_table');
    assert.equal(floor('table 4 kholo').intent, 'open_table');
  });
});
