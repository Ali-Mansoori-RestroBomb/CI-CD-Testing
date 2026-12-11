import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWhisperService } from '../whisper.service.js';

function fakeIo() {
  const sent = [];
  return { sent, to: (room) => ({ emit: (ev, payload) => sent.push({ room, ev, payload }) }) };
}
const synthesize = async () => 'BASE64AUDIO';

describe('whisper service', () => {
  it("emits a device-template line to that one person's room", async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: {} });
    assert.equal(io.sent.length, 1);
    assert.equal(io.sent[0].room, 'staff:s1');
    assert.equal(io.sent[0].ev, 'voice:whisper');
    assert.equal(io.sent[0].payload.mode, 'device');
  });

  it('a question carries its reply window so the phone listens without a wake word', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: {}, replyWindowSec: 90 });
    assert.equal(io.sent[0].payload.replyWindowSec, 90);
  });

  it('a plain notice opens no reply window', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'delay_notice', params: { itemName: 'Naan', minutes: 5 } });
    assert.equal(io.sent[0].payload.replyWindowSec, undefined);
  });

  it('a named ask falls back to the bundled clip when live TTS fails — never silence', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize: async () => { throw new Error('sarvam down'); }, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: { label: 'Table 4', items: [{ name: 'Naan', qty: 1 }] } });
    assert.equal(io.sent[0].payload.mode, 'device');
    assert.equal(io.sent[0].payload.lineId, 'ask_item_ready');
  });

  it('a named ask is spoken live with the dish names', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: { label: 'Token 3', items: [{ name: 'Naan', qty: 2 }] } });
    assert.equal(io.sent[0].payload.mode, 'tts');
    assert.equal(io.sent[0].payload.text, 'Token 3, 2 Naan ready hai?');
  });

  it('attaches synthesized audio for content-carrying lines', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    await w.whisper({ staffId: 's1', lineId: 'delay_notice', params: { itemName: 'Naan', minutes: 5 } });
    assert.equal(io.sent[0].payload.mode, 'tts');
    assert.equal(io.sent[0].payload.audio, 'BASE64AUDIO');
  });

  it('defers a routine line while that person is speaking', async () => {
    const io = fakeIo();
    let t = 0;
    const w = createWhisperService({ io, synthesize, now: () => t });
    w.markSpeaking('s1', 5_000);
    const r = await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: {}, priority: 'routine' });
    assert.equal(r.deferred, true);
    assert.equal(io.sent.length, 0, 'must not talk over them');

    t = 6_000;
    const flushed = await w.flushDeferred('s1');
    assert.equal(flushed, 1);
    assert.equal(io.sent.length, 1, 'deferred lines queue, they do not vanish');
  });

  it('an urgent line interrupts anyway', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    w.markSpeaking('s1', 5_000);
    await w.whisper({ staffId: 's1', lineId: 'order_ready', params: { itemName: 'Naan', tableNumber: 4 }, priority: 'urgent' });
    assert.equal(io.sent.length, 1);
  });

  it('flushing while still speaking keeps the queue intact', async () => {
    const io = fakeIo();
    const w = createWhisperService({ io, synthesize, now: () => 0 });
    w.markSpeaking('s1', 5_000);
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: {} });
    assert.equal(await w.flushDeferred('s1'), 0);
    assert.equal(io.sent.length, 0, 'still mid-sentence — hold the queue');
  });

  it('deferred lines are delivered in the order they were queued', async () => {
    const io = fakeIo();
    let t = 0;
    const w = createWhisperService({ io, synthesize, now: () => t });
    w.markSpeaking('s1', 5_000);
    await w.whisper({ staffId: 's1', lineId: 'ask_item_ready', params: {} });
    await w.whisper({ staffId: 's1', lineId: 'ack_ok', params: {} });
    t = 6_000;
    await w.flushDeferred('s1');
    assert.deepEqual(io.sent.map((s) => s.payload.lineId), ['ask_item_ready', 'ack_ok']);
  });
});
