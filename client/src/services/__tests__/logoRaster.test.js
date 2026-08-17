// The 1-bit conversion feeding ESC/POS GS v 0.
//
// Bit order and row packing are the things worth pinning: get them wrong and the
// printer emits a mirrored/streaked logo, or — if the byte count is off — reads
// the rest of the receipt as pixel data and shreds every following bill.

import { describe, it, expect } from 'vitest';
import { ditherToPackedRows, bytesToBase64 } from '../logoRaster.js';

/** Build an RGBA ImageData-like object from a w*h array of 0-255 grey values. */
function grey(width, height, values, alpha = 255) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = values[i];
    data[i * 4 + 3] = alpha;
  }
  return { data, width, height };
}

describe('ditherToPackedRows', () => {
  it('packs 8 pixels per byte, MSB first', () => {
    // Leftmost pixel black, rest white => 0b10000000
    const img = grey(8, 1, [0, 255, 255, 255, 255, 255, 255, 255]);
    const { rows } = ditherToPackedRows(img);
    expect(rows[0] & 0x80).toBe(0x80);
  });

  it('produces exactly width/8 * height bytes', () => {
    const img = grey(16, 3, new Array(48).fill(255));
    const { rows } = ditherToPackedRows(img);
    expect(rows.length).toBe((16 / 8) * 3);
  });

  it('renders solid black as all bits set', () => {
    const img = grey(8, 2, new Array(16).fill(0));
    const { rows } = ditherToPackedRows(img);
    expect([...rows]).toEqual([0xff, 0xff]);
  });

  it('renders solid white as all bits clear', () => {
    const img = grey(8, 2, new Array(16).fill(255));
    const { rows } = ditherToPackedRows(img);
    expect([...rows]).toEqual([0x00, 0x00]);
  });

  it('composites transparency onto white, not black', () => {
    // A fully transparent logo must not print as a solid black slab.
    const img = grey(8, 1, new Array(8).fill(0), 0); // black pixels, alpha 0
    const { rows } = ditherToPackedRows(img);
    expect([...rows]).toEqual([0x00]);
  });

  it('dithers mid-grey into a mix of set and clear bits', () => {
    // A flat 50% grey should become roughly half dots — not all-black or all-white,
    // which is what a plain threshold would produce.
    const img = grey(64, 8, new Array(64 * 8).fill(128));
    const { rows } = ditherToPackedRows(img);
    let set = 0;
    for (const b of rows) set += b.toString(2).split('1').length - 1;
    const total = 64 * 8;
    expect(set).toBeGreaterThan(total * 0.2);
    expect(set).toBeLessThan(total * 0.8);
  });

  it('honours the threshold — a higher one burns more dots', () => {
    const values = new Array(64).fill(160);
    const low = ditherToPackedRows(grey(8, 8, values), 50);
    const high = ditherToPackedRows(grey(8, 8, values), 220);
    const count = (r) => [...r].reduce((n, b) => n + (b.toString(2).split('1').length - 1), 0);
    expect(count(high.rows)).toBeGreaterThan(count(low.rows));
  });
});

describe('bytesToBase64', () => {
  it('round-trips through atob', () => {
    const bytes = new Uint8Array([0x00, 0xff, 0x80, 0x7f, 0x01]);
    const decoded = atob(bytesToBase64(bytes));
    expect([...decoded].map((c) => c.charCodeAt(0))).toEqual([...bytes]);
  });

  it('matches what the server will decode for GS v 0', () => {
    const rows = new Uint8Array([0xaa, 0x55]);
    expect(bytesToBase64(rows)).toBe('qlU=');
  });
});
