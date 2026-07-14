import { describe, it, expect } from 'vitest';
import { pcmToWav } from '../voice/pcmToWav.js';

describe('pcmToWav', () => {
  it('wraps float PCM in a RIFF/WAVE header of the right size', async () => {
    const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
    const blob = pcmToWav(samples, 16000);
    const buf = new Uint8Array(await blob.arrayBuffer());
    const tag = String.fromCharCode(...buf.slice(0, 4));
    const fmt = String.fromCharCode(...buf.slice(8, 12));
    expect(tag).toBe('RIFF');
    expect(fmt).toBe('WAVE');
    // 44-byte header + 2 bytes per sample
    expect(buf.length).toBe(44 + samples.length * 2);
  });
});
