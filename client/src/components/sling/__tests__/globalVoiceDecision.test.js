import { test } from 'vitest';
import assert from 'node:assert/strict';
import { decideGlobalVoice, LINES, readyNoticeForViewer } from '../globalVoiceDecision.js';

// #265 Bug 5 — a chef on the app-wide mic.

test('kitchen: a bare number never navigates the kitchen screen into Fast POS', () => {
  const d = decideGlobalVoice({ role: 'kitchen', action: { action: 'none', reason: 'unrecognized' }, transcript: 'table 10' });
  assert.deepEqual(d, { type: 'none' });
});

test('kitchen: an order command is not answered with the captain line', () => {
  const d = decideGlobalVoice({ role: 'kitchen', action: { action: 'add_line', itemId: 'm1', qty: 1 } });
  assert.deepEqual(d, { type: 'none' });
});

test('kitchen: "ho gaya" with no ticket in hand points at the board', () => {
  const d = decideGlobalVoice({ role: 'kitchen', action: { action: 'none', reason: 'no_current_order' }, transcript: 'ho gaya' });
  assert.deepEqual(d, { type: 'speak', text: LINES.kitchenUseBoard });
});

test('kitchen: never opens a table, even when the server says to', () => {
  const d = decideGlobalVoice({ role: 'kitchen', action: { action: 'open_table', table: 4 } });
  assert.deepEqual(d, { type: 'none' });
});

test('kitchen: wake still acknowledges', () => {
  assert.deepEqual(decideGlobalVoice({ role: 'kitchen', action: { action: 'wake_only' } }), { type: 'speak', text: LINES.wake, earcon: true });
});

test('any role: words the server sent to be spoken are spoken', () => {
  for (const role of ['kitchen', 'captain', 'manager']) {
    assert.deepEqual(
      decideGlobalVoice({ role, kind: 'refused', speak: 'Yeh main nahi bata sakta.', action: { action: 'speak', text: 'Yeh main nahi bata sakta.' } }),
      { type: 'speak', text: 'Yeh main nahi bata sakta.' },
    );
  }
  assert.deepEqual(
    decideGlobalVoice({ role: 'captain', kind: 'order_status', speak: 'Table 4 ka order 5 minute mein.' }),
    { type: 'speak', text: 'Table 4 ka order 5 minute mein.' },
  );
});

test('question: opens Ask only where Ask exists', () => {
  assert.deepEqual(decideGlobalVoice({ role: 'manager', canAsk: true, kind: 'question', question: 'aaj ka sale' }), { type: 'ask', question: 'aaj ka sale' });
  assert.deepEqual(decideGlobalVoice({ role: 'kitchen', canAsk: false, kind: 'question', question: 'aaj ka sale' }), { type: 'speak', text: LINES.cannotAskHere });
});

// Floor behaviour is unchanged.
test('floor: open_table, open_counter, order-ish guidance and the number jump', () => {
  assert.deepEqual(decideGlobalVoice({ role: 'captain', action: { action: 'open_table', table: 4, then: { action: 'add_line' } } }), { type: 'open_table', table: 4, then: { action: 'add_line' } });
  assert.deepEqual(decideGlobalVoice({ role: 'captain', action: { action: 'open_counter' } }), { type: 'open_counter' });
  assert.deepEqual(decideGlobalVoice({ role: 'captain', action: { action: 'add_line' } }), { type: 'speak', text: LINES.openTableFirst });
  // #267: no "Ye Fast POS pe dikhta hai" redirect — ask which table.
  assert.deepEqual(decideGlobalVoice({ role: 'owner', action: { action: 'speak_total' } }), { type: 'speak', text: LINES.whichTable });
  assert.equal(decideGlobalVoice({ role: 'captain', action: { action: 'none' }, transcript: 'table 7' }).type, 'open_table');
});

// #265 Bug 4 — the ready notice on the web app.

const notice = { text: 'Table 10 ka Omelette ready hai.', punchedBy: 'cap1', readyBy: 'chef1' };

test('ready notice: the captain who punched it hears it', () => {
  assert.equal(readyNoticeForViewer(notice, { userId: 'cap1', role: 'captain' }), true);
});
test('ready notice: another captain does not', () => {
  assert.equal(readyNoticeForViewer(notice, { userId: 'cap2', role: 'captain' }), false);
});
test('ready notice: the kitchen never does, even the chef who did not mark it', () => {
  assert.equal(readyNoticeForViewer({ ...notice, punchedBy: null }, { userId: 'chef2', role: 'kitchen' }), false);
});
test('ready notice: nobody named (customer order) → every floor screen', () => {
  const n = { ...notice, punchedBy: null };
  for (const role of ['owner', 'manager', 'supervisor', 'captain', 'cashier']) {
    assert.equal(readyNoticeForViewer(n, { userId: 'x', role }), true, role);
  }
});
test('ready notice: whoever marked it ready is not told', () => {
  assert.equal(readyNoticeForViewer({ text: 't', punchedBy: 'own1', readyBy: 'own1' }, { userId: 'own1', role: 'owner' }), false);
});

test('floor: a question with a number in it never opens that table', () => {
  for (const reason of ['ask', 'out_of_scope']) {
    assert.deepEqual(
      decideGlobalVoice({ role: 'captain', action: { action: 'none', reason }, transcript: 'table 4 ka bill kitna hai' }),
      { type: 'none' },
    );
  }
});

test('floor: "order cancel karo" away from a table asks for the table first (#276)', () => {
  assert.deepEqual(decideGlobalVoice({ role: 'captain', action: { action: 'cancel_order' } }), { type: 'speak', text: LINES.openTableFirst });
});

test('#267 an unheard clip is asked again, not answered with a table nudge', () => {
  assert.deepEqual(
    decideGlobalVoice({ role: 'captain', action: { action: 'clarify', reason: 'not_heard', text: 'Phir se boliye.' } }),
    { type: 'speak', text: 'Phir se boliye.' },
  );
  assert.deepEqual(
    decideGlobalVoice({ role: 'captain', action: { action: 'clarify', reason: 'ambiguous_item' } }),
    { type: 'speak', text: LINES.openTableFirst },
  );
});

test('#267 a table read answered by the server is spoken off the POS', () => {
  assert.deepEqual(
    decideGlobalVoice({ role: 'manager', action: { action: 'speak', text: 'Table 4 ka bill ₹540 hai.', reason: 'table_read' } }),
    { type: 'speak', text: 'Table 4 ka bill ₹540 hai.' },
  );
});

test('not heard is said aloud to a chef too', () => {
  const action = { action: 'clarify', reason: 'not_heard', text: 'phir boliye' };
  assert.deepEqual(decideGlobalVoice({ role: 'kitchen', action }), { type: 'speak', text: 'phir boliye' });
});
