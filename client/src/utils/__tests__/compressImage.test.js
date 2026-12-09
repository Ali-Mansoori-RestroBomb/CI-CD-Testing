import { describe, it, expect, vi, afterEach } from 'vitest';
import { compressImage, COMPRESS_SKIP_BELOW } from '../compressImage.js';

const fileOf = (size, type = 'image/jpeg', name = 'p.jpg') => new File([new Uint8Array(size)], name, { type });

describe('compressImage', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('leaves small files, non-images and missing input alone', async () => {
    const small = fileOf(COMPRESS_SKIP_BELOW);
    expect(await compressImage(small)).toBe(small);
    const pdf = fileOf(3_000_000, 'application/pdf', 'r.pdf');
    expect(await compressImage(pdf)).toBe(pdf);
    expect(await compressImage(null)).toBe(null);
  });

  it('falls back to the original when the browser cannot decode', async () => {
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('unsupported')));
    const big = fileOf(3_000_000);
    expect(await compressImage(big)).toBe(big);
  });

  it('a large phone photo is downscaled to <= 1600px and re-encoded as a smaller JPEG', async () => {
    let drawn;
    vi.stubGlobal('createImageBitmap', async () => ({ width: 4000, height: 3000, close() {} }));
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag !== 'canvas') return realCreate(tag);
      const c = { width: 0, height: 0,
        getContext: () => ({ fillRect() {}, drawImage: (_b, _x, _y, w, h) => { drawn = [w, h]; } }),
        toBlob: (cb) => cb(new Blob([new Uint8Array(250_000)], { type: 'image/jpeg' })) };
      return c;
    });
    const out = await compressImage(fileOf(4_000_000, 'image/jpeg', 'IMG_1.jpeg'));
    expect(drawn).toEqual([1600, 1200]);
    expect(out.size).toBe(250_000);
    expect(out.type).toBe('image/jpeg');
    expect(out.name).toBe('IMG_1.jpg');
  });

  it('paints white first, so a transparent PNG does not turn black as a JPEG', async () => {
    const calls = [];
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 800, close() {} }));
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag) => {
      if (tag !== 'canvas') return realCreate(tag);
      const ctx = { set fillStyle(v) { calls.push(`fill:${v}`); }, fillRect: () => calls.push('rect'), drawImage: () => calls.push('draw') };
      return { width: 0, height: 0, getContext: () => ctx, toBlob: (cb) => cb(new Blob([new Uint8Array(1000)], { type: 'image/jpeg' })) };
    });
    await compressImage(fileOf(2_000_000, 'image/png', 'logo.png'));
    expect(calls).toEqual(['fill:#fff', 'rect', 'draw']);
  });
});
