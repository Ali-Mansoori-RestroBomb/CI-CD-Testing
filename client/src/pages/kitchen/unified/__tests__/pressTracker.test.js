import { describe, it, expect, vi } from 'vitest';
import { createPressTracker } from '../pressTracker.js';

describe('pressTracker', () => {
  it('a press and release on the same identity is a tap, even if the element was replaced', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 110, 104, 300)).toBe(true);
  });
  it('release on a different identity is not a tap and counts as lost', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:1', 100, 160, 200)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('drift beyond the slop is not a tap and counts as lost', () => {
    const t = createPressTracker({ slopPx: 30 });
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 140, 100, 200)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('a finger that slides further but lifts on the same button is still a tap', () => {
    const t = createPressTracker();
    t.down('o1:0', 10, 10);
    expect(t.up('o1:0', 150, 12, 100, { inside: true })).toBe(true);
    expect(t.lostCount()).toBe(0);
  });

  it('sliding off the button past the slop is still not a tap, so a finger can back out', () => {
    const t = createPressTracker();
    t.down('o1:0', 10, 10);
    expect(t.up('o1:0', 150, 300, 100, { inside: false })).toBe(false);
    expect(t.lostCount()).toBe(1);
  });

  it('drift within the slop on a long press is still a tap (no time limit)', () => {
    const t = createPressTracker();
    t.down('o1:0', 100, 100, 0);
    expect(t.up('o1:0', 120, 115, 5000)).toBe(true);
  });
  it('one press fires once even with the trailing click', () => {
    const t = createPressTracker();
    t.down('o1:0', 0, 0, 0);
    expect(t.up('o1:0', 0, 0, 100)).toBe(true);
    expect(t.click('o1:0', 1, 120)).toBe(false);
  });
  it('a synthetic trailing click with detail 0 right after a pointer tap is de-duped', () => {
    const t = createPressTracker();
    t.down('o1:0', 0, 0, 0); t.up('o1:0', 0, 0, 100);
    expect(t.click('o1:0', 0, 150)).toBe(false);
  });
  it('a keyboard click (detail 0) with no recent pointer tap fires', () => {
    const t = createPressTracker();
    expect(t.click('o1:0', 0, 50)).toBe(true);
    t.down('o1:0', 0, 0, 0); t.up('o1:0', 0, 0, 100);
    expect(t.click('o1:1', 0, 150)).toBe(true); // another row
    expect(t.click('o1:0', 0, 900)).toBe(true); // past the window
  });
  it('moved reports its reason', () => {
    const onLost = vi.fn();
    const t = createPressTracker({ onLost });
    t.down('a', 0, 0, 0);
    t.up('b', 0, 0, 10);
    expect(onLost).toHaveBeenCalledWith('moved');
  });
  it('a mouse click with no pointer press before it still fires', () => {
    const t = createPressTracker();
    expect(t.click('o1:0', 1, 1000)).toBe(true);
  });
  it('a press that never got its pointerup is lost as replaced when a new press starts', () => {
    const onLost = vi.fn();
    const t = createPressTracker({ onLost });
    t.down('a', 0, 0, 0);
    t.down('b', 5, 5, 10);
    expect(t.lostCount()).toBe(1);
    expect(onLost).toHaveBeenCalledWith('replaced');
    expect(t.up('b', 5, 5, 50)).toBe(true);
  });
  it('a mouse click after the dedupe window on a tapped row fires (stale entries pruned)', () => {
    const t = createPressTracker();
    t.down('o1:0', 0, 0, 0);
    expect(t.up('o1:0', 0, 0, 0)).toBe(true);
    t.down('o1:1', 0, 0, 701);
    expect(t.up('o1:1', 0, 0, 701)).toBe(true);
    expect(t.click('o1:0', 1, 701)).toBe(true);
  });
  it('pointercancel counts as lost and calls onLost; a later up is not a tap', () => {
    const onLost = vi.fn();
    const t = createPressTracker({ onLost });
    t.down('o1:0', 0, 0, 0);
    t.cancel('o1:0', 50);
    expect(onLost).toHaveBeenCalledWith('cancel');
    expect(t.up('o1:0', 0, 0, 80)).toBe(false);
    expect(t.lostCount()).toBe(1);
  });
  it('resetLost zeroes the counter', () => {
    const t = createPressTracker();
    t.down('a', 0, 0, 0); t.cancel('a', 1);
    t.resetLost();
    expect(t.lostCount()).toBe(0);
  });
});
