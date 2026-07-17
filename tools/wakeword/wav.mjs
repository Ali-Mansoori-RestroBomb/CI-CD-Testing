// 16-bit PCM mono WAV codec + energy-centered windowing. Shared by the browser
// recorder (served as an ES module) and its node tests. No dependencies.

export function encodeWav(float32, sampleRate) {
  const n = float32.length;
  const buf = new ArrayBuffer(44 + n * 2);
  const dv = new DataView(buf);
  const ws = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true); dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  ws(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    dv.setInt16(44 + i * 2, Math.round(s < 0 ? s * 0x8000 : s * 0x7fff), true);
  }
  return new Uint8Array(buf);
}

export function decodeWav(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const channels = dv.getUint16(22, true);
  const sampleRate = dv.getUint32(24, true);
  // find 'data' chunk
  let off = 12;
  while (off < dv.byteLength) {
    const id = String.fromCharCode(dv.getUint8(off), dv.getUint8(off + 1), dv.getUint8(off + 2), dv.getUint8(off + 3));
    const size = dv.getUint32(off + 4, true);
    if (id === 'data') {
      const count = size / 2;
      const samples = new Float32Array(count);
      for (let i = 0; i < count; i++) samples[i] = dv.getInt16(off + 8 + i * 2, true) / 0x8000;
      return { sampleRate, channels, samples };
    }
    off += 8 + size;
  }
  throw new Error('no data chunk');
}

export function centerWindow(float32, winSamples) {
  if (float32.length <= winSamples) {
    const out = new Float32Array(winSamples);
    out.set(float32);
    return out;
  }
  // slide a window, track max RMS
  let bestStart = 0, bestSum = -1, sum = 0;
  for (let i = 0; i < winSamples; i++) sum += float32[i] * float32[i];
  bestSum = sum;
  for (let i = winSamples; i < float32.length; i++) {
    sum += float32[i] * float32[i] - float32[i - winSamples] * float32[i - winSamples];
    if (sum > bestSum) { bestSum = sum; bestStart = i - winSamples + 1; }
  }
  return float32.slice(bestStart, bestStart + winSamples);
}
