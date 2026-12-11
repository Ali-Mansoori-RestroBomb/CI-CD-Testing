import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readyNoticeTargets, readyItems, readyNoticeWhisper } from './readyNotice.js';
import { renderLine } from '../lines.js';
import { createWhisperService } from '../whisper.service.js';

const live = [
  { staffId: 'cap1', role: 'captain' },
  { staffId: 'cap2', role: 'captain' },
  { staffId: 'chef1', role: 'kitchen' },
  { staffId: 'own1', role: 'owner' },
];

describe('readyNoticeTargets', () => {
  it('the captain who punched it is told — only them', () => {
    assert.deepEqual(readyNoticeTargets({ punchedBy: 'cap2', readyBy: 'chef1', live }), ['cap2']);
  });
  it('no punching captain on Chotu (a customer PWA order) → every floor person, never the kitchen', () => {
    assert.deepEqual(readyNoticeTargets({ punchedBy: null, readyBy: 'chef1', live }).sort(), ['cap1', 'cap2', 'own1']);
  });
  it('the punching captain is off Chotu → the floor instead', () => {
    assert.deepEqual(readyNoticeTargets({ punchedBy: 'gone', readyBy: 'chef1', live }).sort(), ['cap1', 'cap2', 'own1']);
  });
  it('a solo owner who punched it and said "ho gaya" hears nothing back', () => {
    const solo = [{ staffId: 'own1', role: 'owner' }];
    assert.deepEqual(readyNoticeTargets({ punchedBy: 'own1', readyBy: 'own1', live: solo }), []);
  });
  it('whoever marked it ready is never told, even as floor staff', () => {
    assert.equal(readyNoticeTargets({ punchedBy: null, readyBy: 'cap1', live }).includes('cap1'), false);
  });
});

describe('the ready notice line', () => {
  it('names the order and every dish', () => {
    const order = { tableNumber: 4, orderType: 'dine_in', items: [
      { name: 'Americano', quantity: 1 }, { name: 'Cappuccino', quantity: 1 }, { name: 'Cappuccino', quantity: 1 },
    ] };
    const r = renderLine('order_ready', { label: 'Table 4', items: readyItems(order) });
    assert.equal(r.text, 'Table 4 ka Americano aur 2 Cappuccino ready hai.');
  });
});

// K6: food at the pass must not wait behind chatter. The S0 spec makes the ready
// notice `urgent`; a `routine` whisper defers while the person is speaking.
describe('the ready notice priority', () => {
  const order = { tableNumber: 4, orderType: 'dine_in', items: [{ name: 'Americano', quantity: 1 }] };

  it('is urgent', () => {
    assert.equal(readyNoticeWhisper('cap1', order).priority, 'urgent');
  });

  it('is never deferred behind a routine line while the captain is talking', async () => {
    const sent = [];
    const io = { to: () => ({ emit: (_ev, payload) => sent.push(payload.lineId) }) };
    const whisperer = createWhisperService({ io, synthesize: async () => Buffer.from('a'), now: () => 1000 });
    whisperer.markSpeaking('cap1', 5000);

    const routine = await whisperer.whisper({ staffId: 'cap1', lineId: 'eta_answer', params: { itemName: 'Chai', minutes: 2 }, priority: 'routine' });
    const ready = await whisperer.whisper(readyNoticeWhisper('cap1', order));

    assert.equal(routine.deferred, true);
    assert.equal(ready.deferred, false);
    assert.deepEqual(sent, ['order_ready']);
  });
});
