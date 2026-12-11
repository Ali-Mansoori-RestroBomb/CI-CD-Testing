import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { selectTtsProvider } from '../tts.instance.js';

describe('selectTtsProvider', () => {
  it('defaults to sarvam so today behaviour is unchanged', () => {
    assert.equal(selectTtsProvider({ SARVAM_API_KEY: 'k' }).name, 'sarvam');
  });

  it('uses piper when VOICE_TTS_PROVIDER says so', () => {
    assert.equal(selectTtsProvider({ VOICE_TTS_PROVIDER: 'piper', PIPER_VOICE: '/v.onnx' }).name, 'piper');
  });

  it('is case-insensitive', () => {
    assert.equal(selectTtsProvider({ VOICE_TTS_PROVIDER: 'PIPER' }).name, 'piper');
  });

  it('rejects an unknown provider name loudly rather than falling back silently', () => {
    assert.throws(() => selectTtsProvider({ VOICE_TTS_PROVIDER: 'robot' }), /unknown TTS provider/i);
  });
});
