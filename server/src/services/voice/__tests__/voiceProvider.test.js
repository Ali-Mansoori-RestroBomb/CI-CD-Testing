import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockVoiceProvider } from '../voiceProvider.js';

describe('createMockVoiceProvider', () => {
  it('records synthesized text and echoes it back', async () => {
    const p = createMockVoiceProvider();
    const r = await p.synthesize('Next — 1 Americano banao, table 4');
    assert.equal(r.text, 'Next — 1 Americano banao, table 4');
    assert.equal(p.spoken.length, 1);
    assert.equal(p.spoken[0], 'Next — 1 Americano banao, table 4');
  });

  it('yields scripted transcripts from transcribeStream', async () => {
    const p = createMockVoiceProvider({ scriptedTranscripts: ['ho gaya', 'next'] });
    const out = [];
    for await (const chunk of p.transcribeStream()) out.push(chunk.transcript);
    assert.deepEqual(out, ['ho gaya', 'next']);
  });
});
