import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TURN_ROUTE, parseTurnRequest, buildTurnResponse } from '../turnContract.js';

// Contract C1 — the device is dumb; the server decides everything.
// docs/superpowers/specs/2026-10-14-chotu-c1-device-contract.md
describe('TURN_ROUTE', () => {
  it('is the one place the turn path is written down', () => {
    assert.equal(TURN_ROUTE, '/:restaurantId/pos/voice/turn');
  });
});

describe('parseTurnRequest (C1 request shape)', () => {
  const audioReq = (over = {}) => ({
    is: (t) => t === 'audio/wav',
    headers: { 'x-chotu-device-id': 'dev-1' },
    body: Buffer.from([1, 2, 3]),
    ...over,
  });
  const jsonReq = (body) => ({ is: (t) => t === 'application/json', headers: {}, body });

  it('reads raw wav audio plus the device id header', () => {
    const out = parseTurnRequest(audioReq());
    assert.equal(out.deviceId, 'dev-1');
    assert.ok(Buffer.isBuffer(out.audio));
    assert.equal(out.transcript, null);
  });

  it('reads a json transcript turn (the web mirror, tests, and the P6 mock)', () => {
    const out = parseTurnRequest(jsonReq({ deviceId: 'dev-2', transcript: 'char naan' }));
    assert.equal(out.deviceId, 'dev-2');
    assert.equal(out.transcript, 'char naan');
    assert.equal(out.audio, null);
  });

  it('refuses audio with no device id — a turn is always attributable to one device', () => {
    assert.throws(() => parseTurnRequest(audioReq({ headers: {} })), { status: 400 });
  });

  it('refuses an empty audio body', () => {
    assert.throws(() => parseTurnRequest(audioReq({ body: Buffer.alloc(0) })), { status: 400 });
  });

  it('refuses a json turn carrying neither transcript nor audio', () => {
    assert.throws(() => parseTurnRequest(jsonReq({ deviceId: 'dev-2' })), { status: 400 });
  });

  // The whole point of C1. If the device may post an intent or a cart, the draft
  // has silently moved back into the client and the pocket case breaks again the
  // moment the screen locks.
  for (const key of ['action', 'intent', 'cart', 'items', 'draft']) {
    it(`refuses a device-decided "${key}" in the body`, () => {
      assert.throws(
        () => parseTurnRequest(jsonReq({ deviceId: 'd', transcript: 'x', [key]: 'anything' })),
        { status: 400, code: 'C1_DEVICE_DECIDED' },
      );
    });
  }

  it('refuses an unsupported content type', () => {
    assert.throws(() => parseTurnRequest({ is: () => false, headers: {}, body: {} }), { status: 415 });
  });

  // Turn idempotency (#172): the device mints the id so a retry over a flaky link
  // can be recognised and replayed instead of applied twice.
  it('reads a device-minted turn id from the header on an audio turn', () => {
    const out = parseTurnRequest(audioReq({ headers: { 'x-chotu-device-id': 'dev-1', 'x-chotu-turn-id': 'dev-1:42' } }));
    assert.equal(out.clientTurnId, 'dev-1:42');
  });

  it('reads a device-minted turn id from a json body', () => {
    const out = parseTurnRequest(jsonReq({ deviceId: 'd', transcript: 'char naan', turnId: 'abc-1' }));
    assert.equal(out.clientTurnId, 'abc-1');
  });

  it('leaves the turn id null when the device sends none — it stays optional', () => {
    assert.equal(parseTurnRequest(jsonReq({ deviceId: 'd', transcript: 'x' })).clientTurnId, null);
  });

  it('refuses a turn id that is not a short token', () => {
    for (const turnId of ['', 'a b', 'x'.repeat(65), 42]) {
      assert.throws(
        () => parseTurnRequest(jsonReq({ deviceId: 'd', transcript: 'x', turnId })),
        { status: 400, code: 'C1_BAD_TURN_ID' },
        `turnId ${JSON.stringify(turnId)}`,
      );
    }
  });
});

describe('buildTurnResponse (C1 response shape)', () => {
  const ok = { turnId: 't1', transcript: 'char naan', speak: [] };

  it('passes an empty speak list — a turn may have nothing to say', () => {
    const out = buildTurnResponse(ok);
    assert.deepEqual(out.speak, []);
    assert.equal(out.turnId, 't1');
    assert.equal(out.transcript, 'char naan');
  });

  it('keeps speak order — the device plays strictly in order, one line at a time', () => {
    const out = buildTurnResponse({
      ...ok,
      speak: [
        { mode: 'device', lineId: 'ack_ok' },
        { mode: 'tts', lineId: 'new_ticket', text: 'char naan banao', audio: 'YWJj' },
        { mode: 'device', lineId: 'ask_ack_start' },
      ],
    });
    assert.deepEqual(out.speak.map((s) => s.lineId), ['ack_ok', 'new_ticket', 'ask_ack_start']);
  });

  it('carries the draft as a read-only projection for a screen that is on', () => {
    const out = buildTurnResponse({ ...ok, draft: { tableNumber: 4, lines: [{ name: 'Naan', qty: 4 }] } });
    assert.equal(out.draft.tableNumber, 4);
  });

  it('refuses a response carrying an action — the server applies it, the device never does', () => {
    assert.throws(
      () => buildTurnResponse({ ...ok, action: { action: 'punch' } }),
      { code: 'C1_SERVER_DECIDES' },
    );
  });

  it('refuses a speak entry with an unknown mode', () => {
    assert.throws(
      () => buildTurnResponse({ ...ok, speak: [{ mode: 'beep', lineId: 'ack_ok' }] }),
      { code: 'C1_BAD_WHISPER' },
    );
  });

  it('refuses a speak entry with no lineId — every line is traceable to the registry', () => {
    assert.throws(
      () => buildTurnResponse({ ...ok, speak: [{ mode: 'tts', text: 'hello' }] }),
      { code: 'C1_BAD_WHISPER' },
    );
  });

  it('refuses a tts entry with nothing to say', () => {
    assert.throws(
      () => buildTurnResponse({ ...ok, speak: [{ mode: 'tts', lineId: 'new_ticket' }] }),
      { code: 'C1_BAD_WHISPER' },
    );
  });

  it('refuses speak that is not an array', () => {
    assert.throws(() => buildTurnResponse({ ...ok, speak: { mode: 'device' } }), { code: 'C1_BAD_WHISPER' });
  });

  it('requires a turnId so a reply can be tied to what was said', () => {
    assert.throws(() => buildTurnResponse({ transcript: 'x', speak: [] }), { code: 'C1_NO_TURN_ID' });
  });
});
