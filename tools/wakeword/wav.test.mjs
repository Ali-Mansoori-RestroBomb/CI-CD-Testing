import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav, decodeWav, centerWindow } from './wav.mjs';

test('encode→decode round-trips 16 kHz mono within 16-bit quantization', () => {
  const n = 16000;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = Math.sin(i / 20) * 0.5;
  const bytes = encodeWav(x, 16000);
  const { sampleRate, channels, samples } = decodeWav(bytes);
  assert.equal(sampleRate, 16000);
  assert.equal(channels, 1);
  assert.equal(samples.length, n);
  let maxErr = 0;
  for (let i = 0; i < n; i++) maxErr = Math.max(maxErr, Math.abs(samples[i] - x[i]));
  assert.ok(maxErr < 1 / 32000, `quantization error too large: ${maxErr}`);
});

test('centerWindow picks the loudest 1 s and pads shorter input', () => {
  const win = 16000;
  const x = new Float32Array(24000); // 1.5 s, energy burst in the middle second
  for (let i = 8000; i < 20000; i++) x[i] = 0.8;
  const w = centerWindow(x, win);
  assert.equal(w.length, win);
  const rms = Math.sqrt(w.reduce((s, v) => s + v * v, 0) / win);
  assert.ok(rms > 0.5, `expected the loud window, got rms ${rms}`);

  const short = new Float32Array(8000).fill(0.3);
  const padded = centerWindow(short, win);
  assert.equal(padded.length, win);
});
