import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { verifyDynoHmac } from './dynoHmac.middleware.js';

const SECRET = 'test-dyno-secret';

function makeRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function signHex(secret, raw) {
  return crypto.createHmac('sha256', secret).update(raw).digest('hex');
}

function makeReq({ body, signature }) {
  const headers = {};
  if (signature !== undefined) headers['x-dyno-signature'] = signature;
  return {
    body,
    headers,
    get(name) {
      return this.headers[String(name).toLowerCase()];
    },
  };
}

describe('verifyDynoHmac', () => {
  beforeEach(() => {
    process.env.DYNO_WEBHOOK_SECRET = SECRET;
  });

  afterEach(() => {
    delete process.env.DYNO_WEBHOOK_SECRET;
  });

  it('calls next() and parses JSON into req.body on valid signature', () => {
    const payload = { orders: [{ vendor: 'swiggy', orderId: 'S1' }] };
    const raw = Buffer.from(JSON.stringify(payload), 'utf8');
    const sig = `sha256=${signHex(SECRET, raw)}`;
    const req = makeReq({ body: raw, signature: sig });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, true);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(req.body, payload);
  });

  it('returns 503 when DYNO_WEBHOOK_SECRET is not configured', () => {
    delete process.env.DYNO_WEBHOOK_SECRET;
    const raw = Buffer.from('{}', 'utf8');
    const req = makeReq({ body: raw, signature: `sha256=${signHex(SECRET, raw)}` });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 503);
  });

  it('returns 401 when X-Dyno-Signature header is missing', () => {
    const raw = Buffer.from('{}', 'utf8');
    const req = makeReq({ body: raw });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('returns 401 when header is malformed (missing sha256= prefix)', () => {
    const raw = Buffer.from('{}', 'utf8');
    const sigHex = signHex(SECRET, raw);
    const req = makeReq({ body: raw, signature: sigHex });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('returns 401 when signature is wrong (timing-safe)', () => {
    const raw = Buffer.from('{"orders":[]}', 'utf8');
    // Same hex length as a real sha256 hex digest (64 chars).
    const bogus = 'a'.repeat(64);
    const req = makeReq({ body: raw, signature: `sha256=${bogus}` });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('returns 400 when req.body is not a Buffer (raw body missing)', () => {
    const req = makeReq({ body: { orders: [] }, signature: `sha256=${signHex(SECRET, Buffer.from(''))}` });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
  });

  it('returns 400 on malformed JSON body even with a valid signature', () => {
    const raw = Buffer.from('{not-json', 'utf8');
    const sig = `sha256=${signHex(SECRET, raw)}`;
    const req = makeReq({ body: raw, signature: sig });
    const res = makeRes();
    let nextCalled = false;
    verifyDynoHmac(req, res, () => {
      nextCalled = true;
    });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 400);
  });
});
