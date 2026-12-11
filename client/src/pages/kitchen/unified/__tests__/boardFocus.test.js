import { describe, it, expect } from 'vitest';
import { nextCardIndex } from '../boardFocus.js';

// 2 columns: 0 1 / 2 3 / 4
const R = [
  { x: 0, y: 0, w: 100, h: 100 }, { x: 110, y: 0, w: 100, h: 140 },
  { x: 0, y: 110, w: 100, h: 100 }, { x: 110, y: 150, w: 100, h: 100 },
  { x: 0, y: 220, w: 100, h: 100 },
];
describe('nextCardIndex', () => {
  it('right goes to the card beside', () => expect(nextCardIndex(R, 0, 'right')).toBe(1));
  it('left goes back', () => expect(nextCardIndex(R, 3, 'left')).toBe(2));
  it('right at the edge stays', () => expect(nextCardIndex(R, 1, 'right')).toBe(null));
  it('down goes to the card below in the same column', () => expect(nextCardIndex(R, 0, 'down')).toBe(2));
  it('down from the last row is null', () => expect(nextCardIndex(R, 4, 'down')).toBe(null));
});
