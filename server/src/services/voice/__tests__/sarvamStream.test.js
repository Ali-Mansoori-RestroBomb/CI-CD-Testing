import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSarvamProvider } from '../providers/sarvam.js';

// Minimal fake WS: replays scripted server messages, records what was sent.
function makeFakeWs(scriptedMessages) {
  return class FakeWs {
    constructor() {
      this.sent = [];
      this.listeners = {};
      queueMicrotask(() => this.emit('open'));
      queueMicrotask(() => {
        for (const m of scriptedMessages) this.emit('message', Buffer.from(JSON.stringify(m)));
        this.emit('close');
      });
    }
    on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return this; }
    emit(ev, ...a) { (this.listeners[ev] || []).forEach((fn) => fn(...a)); }
    send(data) { this.sent.push(data); }
    close() { this.emit('close'); }
  };
}

test('transcribeStream yields partial then final transcripts from server frames', async () => {
  const FakeWs = makeFakeWs([
    { transcript: 'do', type: 'partial' },
    { transcript: 'do cappuccino', type: 'final' },
  ]);
  const provider = createSarvamProvider({ apiKey: 'test-key', WebSocketImpl: FakeWs });
  const out = [];
  for await (const chunk of provider.transcribeStream((async function* () { yield Buffer.from([0, 0]); })())) {
    out.push(chunk);
  }
  assert.equal(out.at(-1).transcript, 'do cappuccino');
  assert.equal(out.at(-1).isFinal, true);
});
