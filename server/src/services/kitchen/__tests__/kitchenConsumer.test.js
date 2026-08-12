import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createKitchenConsumer } from '../kitchenConsumer.js';

const T0 = 1_000_000;

function harness({ chefs = ['c1', 'c2'], statuses = { c1: 'free', c2: 'busy' }, remainingSec = 600 } = {}) {
  const asked = [];
  const runner = { ask: async (p) => { asked.push(p); return p; } };
  const consumer = createKitchenConsumer({
    runner,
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

  it('the question id is stable per order+item so a re-punch cannot duplicate it', async () => {
    const h = harness();
    await h.consumer.onTicket({
      restaurantId: 'r1', orderId: 'o1', itemId: 'i1', stationName: 'Tandoor', headChefId: 'h1',
    });
    assert.equal(h.asked[0].id, 'o1:i1');
  });
});
