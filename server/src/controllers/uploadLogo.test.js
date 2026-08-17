// POST /restaurants/me/logo — stores the owner's logo plus the print-ready
// 1-bit derivatives generated in the browser.
//
// Validation matters more than usual here: the escpos payload is fed straight to
// a thermal printer, and a raster whose byte count disagrees with its declared
// width/height makes the printer read the rest of the receipt as pixel data.
// Reject at the door rather than shred bills in a shop.

import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongoServer, Restaurant, uploadLogo, restaurantId;

/** 16x2 bitmap => 2 bytes/row * 2 rows = 4 bytes. */
const GOOD_RASTER = Buffer.from([0xff, 0x00, 0xff, 0x00]).toString('base64');
const PNG_DATA_URL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}

before(async () => {
  mongoServer = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
  await mongoose.connect(mongoServer.getUri());
  Restaurant = (await import('../models/Restaurant.js')).default;
  ({ uploadLogo } = await import('./restaurant.controller.js'));
});

after(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

beforeEach(async () => {
  await Restaurant.deleteMany({});
  const r = await Restaurant.create({
    name: 'Sip & Kush',
    owner: { name: 'O', email: `o${Date.now()}@x.com`, phone: '9999999999', passwordHash: 'x' },
  });
  restaurantId = r._id.toString();
});

describe('uploadLogo', () => {
  test('saves dataUrl + escpos raster and its dimensions', async () => {
    const req = {
      user: { restaurantId },
      body: { dataUrl: PNG_DATA_URL, escpos: GOOD_RASTER, width: 16, height: 2 },
    };
    const res = mockRes();
    await uploadLogo(req, res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    const fresh = await Restaurant.findById(restaurantId).lean();
    assert.equal(fresh.logoPrint.escpos, GOOD_RASTER);
    assert.equal(fresh.logoPrint.width, 16);
    assert.equal(fresh.logoPrint.height, 2);
    assert.equal(fresh.logoPrint.dataUrl, PNG_DATA_URL);
  });

  test('rejects a raster whose length disagrees with width x height', async () => {
    // 16x2 needs 4 bytes; supply 3. Left unchecked this desynchronises the printer.
    const req = {
      user: { restaurantId },
      body: { dataUrl: PNG_DATA_URL, escpos: Buffer.from([1, 2, 3]).toString('base64'), width: 16, height: 2 },
    };
    const res = mockRes();
    await uploadLogo(req, res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
    const fresh = await Restaurant.findById(restaurantId).lean();
    assert.ok(!fresh.logoPrint?.escpos, 'must not persist a malformed raster');
  });

  test('rejects a width that is not a multiple of 8', async () => {
    const req = {
      user: { restaurantId },
      body: { dataUrl: PNG_DATA_URL, escpos: GOOD_RASTER, width: 15, height: 2 },
    };
    const res = mockRes();
    await uploadLogo(req, res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('rejects a non-image data URL', async () => {
    const req = {
      user: { restaurantId },
      body: { dataUrl: 'data:text/html,<script>alert(1)</script>', escpos: GOOD_RASTER, width: 16, height: 2 },
    };
    const res = mockRes();
    await uploadLogo(req, res, (e) => { throw e; });
    assert.equal(res.statusCode, 400);
  });

  test('clears the logo when sent an empty payload', async () => {
    await Restaurant.updateOne(
      { _id: restaurantId },
      { $set: { logo: 'https://x/y.png', logoPrint: { dataUrl: PNG_DATA_URL, escpos: GOOD_RASTER, width: 16, height: 2 } } }
    );
    const res = mockRes();
    await uploadLogo({ user: { restaurantId }, body: { dataUrl: null } }, res, (e) => { throw e; });

    assert.equal(res.statusCode, 200);
    const fresh = await Restaurant.findById(restaurantId).lean();
    assert.ok(!fresh.logoPrint?.escpos, 'escpos raster should be cleared');
    assert.ok(!fresh.logo, 'logo url should be cleared');
  });
});
