// ESC/POS raster image (GS v 0) — used to print the restaurant logo at the top
// of a thermal bill.
//
// The bitmap itself is produced in the BROWSER (canvas → 1-bit) and stored on
// Restaurant.logoPrint, so the server only has to frame already-packed rows in
// the right command. These tests pin the framing, because a wrong xL/xH byte
// prints a garbage streak across the paper rather than failing loudly.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { bufRaster } from './printer.service.js';

/** 16x2 all-black bitmap: 2 bytes per row, 2 rows. */
const W = 16, H = 2;
const ROWS = Buffer.from([0xff, 0xff, 0xff, 0xff]);

describe('bufRaster — GS v 0', () => {
  test('emits the GS v 0 header with correct width-in-bytes and height', () => {
    const out = bufRaster(ROWS, W, H);
    // GS  v   0   m   xL   xH   yL   yH
    assert.deepEqual(
      [...out.subarray(0, 8)],
      [0x1d, 0x76, 0x30, 0x00, W / 8, 0x00, H, 0x00],
      'header must be GS v 0 m=0 with xL = width/8'
    );
  });

  test('appends the raster rows verbatim after the header', () => {
    const out = bufRaster(ROWS, W, H);
    assert.deepEqual([...out.subarray(8)], [...ROWS], 'pixel rows must follow the 8-byte header unchanged');
  });

  test('total length is header + exactly (width/8 * height) bytes', () => {
    const out = bufRaster(ROWS, W, H);
    assert.equal(out.length, 8 + (W / 8) * H);
  });

  test('encodes widths above 255 dots across xL/xH (a real 58mm logo is 384)', () => {
    const w = 384, h = 1;                    // 384/8 = 48 bytes per row
    const rows = Buffer.alloc((w / 8) * h, 0x00);
    const out = bufRaster(rows, w, h);
    assert.deepEqual([...out.subarray(4, 6)], [48, 0], 'xL/xH must be little-endian width-in-bytes');
  });

  test('encodes heights above 255 dots across yL/yH', () => {
    const w = 8, h = 300;
    const rows = Buffer.alloc((w / 8) * h, 0x00);
    const out = bufRaster(rows, w, h);
    assert.deepEqual([...out.subarray(6, 8)], [300 & 0xff, 300 >> 8], 'yL/yH must be little-endian height');
  });

  test('returns empty for missing or malformed input rather than emitting a broken command', () => {
    // A half-written command would make the printer eat following bytes as pixels,
    // corrupting the rest of the receipt. Better to print no logo at all.
    assert.equal(bufRaster(null, W, H).length, 0);
    assert.equal(bufRaster(ROWS, 0, H).length, 0);
    assert.equal(bufRaster(ROWS, W, 0).length, 0);
    assert.equal(bufRaster(Buffer.from([0xff]), W, H).length, 0, 'row buffer shorter than width/8*height');
    assert.equal(bufRaster(ROWS, 15, H).length, 0, 'width not a multiple of 8');
  });
});
