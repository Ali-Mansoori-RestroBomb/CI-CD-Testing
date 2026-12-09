import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLatencyRecorder } from '../metrics/voiceLatency.js';

test('summarize computes per-transport p50 latency from end-of-speech', () => {
  const rec = createLatencyRecorder();
  // three batch utterances: 600, 800, 1000 ms total latency
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 600, audioSeconds: 2 });
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 800, audioSeconds: 2 });
  rec.record({ transport: 'batch', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 1000, audioSeconds: 2 });
  const s = rec.summarize();
  assert.equal(s.byTransport.batch.count, 3);
  assert.equal(s.byTransport.batch.p50, 800);
});

test('estimated rupees per utterance uses the STT rate and audio seconds', () => {
  const rec = createLatencyRecorder({ sttRatePerHour: 30 });
  rec.record({ transport: 'stream', surface: 'floor', endOfSpeechMs: 0, feedbackMs: 300, audioSeconds: 3600 });
  // 3600s = 1 hour → ₹30
  assert.equal(rec.summarize().byTransport.stream.estRupeesPerUtterance, 30);
});

test('rows accumulate what was recorded', () => {
  const rec = createLatencyRecorder();
  rec.record({ transport: 'batch', surface: 'kitchen', endOfSpeechMs: 0, feedbackMs: 500, audioSeconds: 1 });
  assert.equal(rec.rows.length, 1);
  assert.equal(rec.rows[0].totalMs, 500);
});
