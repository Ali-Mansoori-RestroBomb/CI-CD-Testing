import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { remainingSecFor } from './remaining.js';

describe('remainingSecFor', () => {
  it('uses the dish prep time when one is set', () => {
    assert.equal(remainingSecFor({ prepTimeMin: 8, queueAhead: 0 }), 8 * 60);
  });

  it('falls back to the platform default when the dish has none', () => {
    assert.equal(remainingSecFor({ prepTimeMin: null, queueAhead: 0 }), 600);
  });

  it('a busy queue pushes the first ask later', () => {
    // Asking a chef "ready?" on a dish that has not started because six orders
    // sit ahead of it is exactly how staff learn to ignore Chotu.
    const quiet = remainingSecFor({ prepTimeMin: 5, queueAhead: 0 });
    const rush = remainingSecFor({ prepTimeMin: 5, queueAhead: 6 });
    assert.ok(rush > quiet);
  });

  it('never asks sooner than a floor, however fast the dish', () => {
    // A 1-minute dish still needs the chef to have picked up the ticket.
    assert.ok(remainingSecFor({ prepTimeMin: 1, queueAhead: 0 }) >= 120);
  });

  it('is capped, so a mis-set prep time cannot silence Chotu for an hour', () => {
    assert.ok(remainingSecFor({ prepTimeMin: 600, queueAhead: 20 }) <= 30 * 60);
  });
});
