import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeUtterance } from '../voiceRouter.js';

describe('router — spine kinds', () => {
  it('a break declaration routes as availability, not as a command', () => {
    const r = routeUtterance('break pe ja raha hoon', { surface: 'kitchen' });
    assert.equal(r.kind, 'availability');
    assert.equal(r.status, 'break');
  });

  it('coming back routes as free', () => {
    assert.equal(routeUtterance('wapas aa gaya', { surface: 'kitchen' }).status, 'free');
  });

  it('asking where a table\'s order is routes as an order-status query', () => {
    const r = routeUtterance('table 4 ka order kitna time lagega', { surface: 'floor' });
    assert.equal(r.kind, 'order_status');
    assert.equal(r.tableNumber, 4);
  });

  it('order TAKING is still a command, not a status query', () => {
    // One word apart, opposite meanings — this is the pair most likely to collide.
    const r = routeUtterance('table 4 ka order lena hai', { surface: 'floor' });
    assert.notEqual(r.kind, 'order_status');
  });

  it('ordinary kitchen speech is untouched', () => {
    assert.equal(routeUtterance('ho gaya', { surface: 'kitchen' }).kind, 'command');
    assert.equal(routeUtterance('', { surface: 'kitchen' }).kind, 'none');
  });
});
