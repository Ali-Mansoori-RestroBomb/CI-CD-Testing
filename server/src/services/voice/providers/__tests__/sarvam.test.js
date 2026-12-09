import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSarvamProvider } from '../sarvam.js';

describe('createSarvamProvider', () => {
  it('posts to the STT endpoint with the key header and parses the transcript', async () => {
    let captured = null;
    const fakeFetch = async (url, opts) => {
      captured = { url, headers: opts.headers, method: opts.method, hasBody: !!opts.body };
      return { ok: true, json: async () => ({ transcript: 'ho gaya', language_code: 'hi-IN' }) };
    };
    const p = createSarvamProvider({ apiKey: 'test-key', fetchImpl: fakeFetch });
    const r = await p.transcribe(Buffer.from('fakewav'), { filename: 'cmd.wav' });
    assert.equal(captured.url, 'https://api.sarvam.ai/speech-to-text');
    assert.equal(captured.method, 'POST');
    assert.equal(captured.headers['api-subscription-key'], 'test-key');
    assert.equal(captured.hasBody, true);
    assert.equal(r.transcript, 'ho gaya');
    assert.equal(r.languageCode, 'hi-IN');
  });

  it('throws a clear error on a non-ok response', async () => {
    const fakeFetch = async () => ({ ok: false, status: 401, text: async () => 'unauthorized' });
    const p = createSarvamProvider({ apiKey: 'bad', fetchImpl: fakeFetch });
    await assert.rejects(() => p.transcribe(Buffer.from('x')), /Sarvam STT 401/);
  });

  it('refuses to construct without an api key', () => {
    assert.throws(() => createSarvamProvider({ apiKey: '' }), /SARVAM_API_KEY/);
  });
});
