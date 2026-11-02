import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createKitchenConsumer } from '../kitchenConsumer.js';

const T0 = 1_000_000;

function harness({
  chefs = ['c1', 'c2'],
  statuses = { c1: 'free', c2: 'busy' },
  remainingSec = 600,
  whisperer = null,
} = {}) {
  const asked = [];
  const runner = { ask: async (p) => { asked.push(p); return p; } };
  const consumer = createKitchenConsumer({
    runner,
    whisperer,
    findStationChefs: async () => chefs,
    findSessionStatus: async (id) => statuses[id] || 'away',
    predictRemainingSec: async () => remainingSec,
    now: () => T0,
  });
  return { consumer, asked };
}

describe('kitchen consumer', () => {
  it('asks the free chef on the station, not a busy one', async () => {
    const h = harness();
    await h.consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1',
    });
    assert.equal(h.asked.length, 1);
    assert.equal(h.asked[0].askedOf, 'c1');
    assert.equal(h.asked[0].escalateTo, 'h1');
  });

  it('schedules the first ask for when the dish should be ready, not immediately', async () => {
    const h = harness({ remainingSec: 600 });
    await h.consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1',
    });
    assert.equal(h.asked[0].firstAskAt, T0 + 600_000, 'nagging before the food could be done teaches them to ignore Chotu');
  });

  it('with nobody free it escalates to the head chef rather than asking a chef on break', async () => {
    const h = harness({ statuses: { c1: 'break', c2: 'away' } });
    await h.consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1',
    });
    assert.equal(h.asked[0].askedOf, 'h1');
  });

  it('skips the first free chef if they are away and takes the next', async () => {
    const h = harness({ chefs: ['c1', 'c2'], statuses: { c1: 'away', c2: 'free' } });
    assert.equal(await h.consumer.pickChef('r1', 'Tandoor'), 'c2');
  });

  it('one question per order+station, carrying the dishes and the spoken label', async () => {
    const h = harness();
    await h.consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', stationName: 'Tandoor', headChefId: 'h1',
      itemIds: ['i1', 'i2'], items: [{ name: 'Naan', qty: 2 }, { name: 'Tikka', qty: 1 }], label: 'Table 4',
    });
    assert.equal(h.asked[0].id, 'o1:Tandoor');
    assert.deepEqual(h.asked[0].about, {
      orderId: 'o1', stationName: 'Tandoor', itemIds: ['i1', 'i2'],
      items: [{ name: 'Naan', qty: 2 }, { name: 'Tikka', qty: 1 }], label: 'Table 4',
    });
  });
    // Issue #180: ticket announcements go to the selected chef.
  it('announces the ticket and start instruction to the assigned chef', async () => {
    const calls = [];
    const whisperer = {
      whisper: async (payload) => {
        calls.push(payload);
        return { deferred: false };
      },
    };

    const h = harness({ whisperer });
    await h.consumer.onTicket({
      restaurantId: 'r1',
      orderId: 'o1',
      stationName: 'Tandoor',
      itemIds: ['i1'],
      items: [{ name: 'Naan', qty: 2 }],
      label: 'Table 4',
      headChefId: 'h1',
    });

    assert.deepEqual(calls.map((call) => call.lineId), [
      'new_ticket',
      'ask_ack_start',
    ]);
    assert.ok(calls.every((call) => call.staffId === 'c1'));
    assert.equal(calls[0].params.label, 'Table 4');
    assert.deepEqual(calls[0].params.items, [
      { name: 'Naan', qty: 2 },
    ]);
  });

  it('continues opening the readiness question if announcement speech fails', async () => {
    const whisperer = {
      whisper: async () => {
        throw new Error('simulated speech failure');
      },
    };

    const h = harness({ whisperer });
    const originalError = console.error;
    console.error = () => {};

    try {
      await h.consumer.onTicket({
        restaurantId: 'r1',
        orderId: 'o1',
        stationName: 'Tandoor',
        itemIds: ['i1'],
        items: [{ name: 'Naan', qty: 1 }],
        label: 'Table 4',
        headChefId: 'h1',
      });
    } finally {
      console.error = originalError;
    }

    assert.equal(h.asked.length, 1);
    assert.equal(h.asked[0].id, 'o1:Tandoor');
  });
});

describe('escalation target', () => {
  it('never escalates a question back to the person who was asked', async () => {
    // Whispering "nobody answered" into the ear of the person who did not answer
    // is noise, not escalation. With no one else to tell, escalateTo is null and
    // the machine SURFACEs it on screen instead.
    const asked = [];
    const runner = { ask: async (p) => { asked.push(p); return p; } };
    const consumer = createKitchenConsumer({
      runner,
      findStationChefs: async () => ['c1'],
      findSessionStatus: async () => 'free',
      predictRemainingSec: async () => 600,
      now: () => T0,
    });
    await consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'c1',
    });
    assert.equal(asked[0].askedOf, 'c1');
    assert.equal(asked[0].escalateTo, null, 'no second human to tell');
  });

  it('escalates to the head chef when they are a different person', async () => {
    const asked = [];
    const runner = { ask: async (p) => { asked.push(p); return p; } };
    const consumer = createKitchenConsumer({
      runner,
      findStationChefs: async () => ['c1'],
      findSessionStatus: async () => 'free',
      predictRemainingSec: async () => 600,
      now: () => T0,
    });
    await consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'head1',
    });
    assert.equal(asked[0].escalateTo, 'head1');
  });
});
