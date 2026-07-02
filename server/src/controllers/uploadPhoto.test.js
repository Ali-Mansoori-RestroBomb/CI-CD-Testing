/**
 * uploadPhoto — validation + clear error messages.
 * Covers the reported issue: images silently failing. Now every rejection returns a
 * specific reason, the size cap is 8MB, and any image/* type is accepted.
 * (Accept-path writes to object storage / disk, so these tests exercise the rejection
 * branches, which return before any storage call.)
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { uploadPhoto } from './upload.controller.js';

function mockRes() {
  return {
    statusCode: 200,
    body: null,
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
  };
}
const run = async (body) => {
  const res = mockRes();
  await uploadPhoto({ body }, res, (e) => { if (e) throw e; });
  return res;
};

describe('uploadPhoto validation', () => {
  it('no image → 400 with a clear message', async () => {
    const res = await run({});
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /No image was received/i);
  });

  it('not a data URL → 400 with a clear message', async () => {
    const res = await run({ image: 'https://example.com/x.jpg' });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /could not read|not a valid image/i);
  });

  it('empty payload → 400 empty/corrupt', async () => {
    const res = await run({ image: 'data:image/png;base64,' });
    assert.equal(res.statusCode, 400);
    // Regex requires at least one base64 char, so this is caught as "could not read".
    assert.match(res.body.error, /could not read|empty|corrupt/i);
  });

  it('over 8MB → 400 stating the size and the 8 MB cap', async () => {
    const base64 = 'A'.repeat(12 * 1024 * 1024); // ~9MB decoded
    const res = await run({ image: `data:image/png;base64,${base64}` });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /too large/i);
    assert.match(res.body.error, /8 MB/);
  });

  it('non-image type (pdf) → 400 "not an image"', async () => {
    // "%PDF-" bytes → magic sniff fails, declared type is application/pdf.
    const res = await run({ image: 'data:application/pdf;base64,JVBERi0xLjcK' });
    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /not an image/i);
  });
});
