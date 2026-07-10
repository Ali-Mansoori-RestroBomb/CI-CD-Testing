// Minimal client-side ESC/POS byte builder (Uint8Array, no Buffer) so KOT + bills can
// be generated in-browser and sent over Web Bluetooth with zero cloud dependency.
const enc = new TextEncoder();
export const WIDTH = 32; // chars for a typical 58mm/80mm thermal line (KOT uses 32)

export class EscPos {
  constructor() { this.parts = []; this.init(); }
  raw(bytes) { this.parts.push(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); return this; }
  text(s) { this.parts.push(enc.encode(String(s ?? ''))); return this; }
  line(s = '') { return this.text(`${s}\n`); }
  init() { return this.raw([0x1b, 0x40]); }
  align(a) { return this.raw([0x1b, 0x61, a === 'center' ? 1 : a === 'right' ? 2 : 0]); }
  bold(on) { return this.raw([0x1b, 0x45, on ? 1 : 0]); }
  /** GS ! n — double height (0x01) / double width (0x10). */
  size(dh, dw) { return this.raw([0x1d, 0x21, (dh ? 0x01 : 0) | (dw ? 0x10 : 0)]); }
  feed(n = 1) { return this.raw([0x1b, 0x64, n]); }
  cut() { return this.raw([0x1d, 0x56, 0x00]); }
  build() {
    const len = this.parts.reduce((s, p) => s + p.length, 0);
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    return out;
  }
}

export const rule = (ch = '-') => ch.repeat(WIDTH);
export const money = (n) => `Rs${(Number(n) || 0).toFixed(2)}`;
/** Left + right justified within WIDTH. */
export function pad(left, right) {
  const l = String(left ?? '');
  const r = String(right ?? '');
  const gap = Math.max(1, WIDTH - l.length - r.length);
  return (l + ' '.repeat(gap) + r).slice(0, Math.max(WIDTH, l.length + 1 + r.length));
}
