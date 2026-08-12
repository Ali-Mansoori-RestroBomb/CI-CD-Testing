import { describe, it, expect } from 'vitest';
import { verifyOwner } from '../speakerEmbed.js';

const me = 'staff1';
const other = 'staff2';
/** Unit vectors on the circle, so cosine(v(a), v(b)) is easy to reason about. */
const v = (x) => [x, Math.sqrt(1 - x * x)];

describe('verifyOwner', () => {
  it("only considers this staff member's own enrollments", () => {
    const enrollments = [
      { staffId: other, label: 'Other', vector: v(1), channel: 'sco16k' },
      { staffId: me, label: 'Mine', vector: v(0), channel: 'sco16k' },
    ];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(false); // the perfect match belongs to someone else
  });

  it('accepts the owner on a matching channel', () => {
    const enrollments = [{ staffId: me, label: 'Mine', vector: v(1), channel: 'sco16k' }];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
    expect(r.matchedChannel).toBe('sco16k');
  });

  it('rejects the owner when the score is below threshold', () => {
    const enrollments = [{ staffId: me, label: 'Mine', vector: v(0), channel: 'sco16k' }];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(false);
  });

  it('prefers a same-channel print over a different-channel one', () => {
    const enrollments = [
      { staffId: me, label: 'phone', vector: v(1), channel: 'mic16k' },
      { staffId: me, label: 'headset', vector: v(0.95), channel: 'sco16k' },
    ];
    const r = verifyOwner(v(0.95), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.matchedChannel).toBe('sco16k');
  });

  it('falls back to any of their prints when none match the channel', () => {
    const enrollments = [{ staffId: me, label: 'phone', vector: v(1), channel: 'mic16k' }];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
    expect(r.matchedChannel).toBe('mic16k');
  });

  it('with no enrollment for this person it does not block (L1 still applies)', () => {
    const r = verifyOwner(v(1), [], { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
    expect(r.matchedChannel).toBe(null);
  });

  it('ignores enrollments with an empty vector rather than scoring them as 0', () => {
    const enrollments = [
      { staffId: me, label: 'broken', vector: [], channel: 'sco16k' },
      { staffId: me, label: 'good', vector: v(1), channel: 'sco16k' },
    ];
    const r = verifyOwner(v(1), enrollments, { staffId: me, channel: 'sco16k', threshold: 0.7 });
    expect(r.ok).toBe(true);
  });
});
