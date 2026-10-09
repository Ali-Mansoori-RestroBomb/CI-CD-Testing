import { describe, it, expect, vi, afterEach } from 'vitest';
import { checkImageResolution, MIN_SHORT_SIDE } from '../menuExtraction/imageCheck.js';
import { FILE_ERROR_TEXT } from '../menuExtraction/fileErrors.js';

afterEach(() => { vi.unstubAllGlobals(); });

describe('checkImageResolution', () => {
  it('flags an image whose short side is under the minimum', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1200, height: 800, close() {} }));
    expect(await checkImageResolution(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toEqual({ ok: false, shortSide: 800 });
  });
  it('passes a large image', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 3000, height: 4000, close() {} }));
    expect(await checkImageResolution(new File(['x'], 'a.jpg', { type: 'image/jpeg' }))).toEqual({ ok: true, shortSide: 3000 });
  });
  it('skips PDFs and HEIC (browsers cannot decode HEIC)', async () => {
    expect(await checkImageResolution(new File(['x'], 'm.pdf', { type: 'application/pdf' }))).toEqual({ ok: true, skipped: true });
    expect(await checkImageResolution(new File(['x'], 'IMG.HEIC', { type: '' }))).toEqual({ ok: true, skipped: true });
  });
  it('skips when decoding fails rather than blocking the upload', async () => {
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('bad'); });
    expect(await checkImageResolution(new File(['x'], 'a.png', { type: 'image/png' }))).toEqual({ ok: true, skipped: true });
  });
  it('threshold is 1000', () => { expect(MIN_SHORT_SIDE).toBe(1000); });
});

describe('FILE_ERROR_TEXT', () => {
  it('has operator text for every brain and runner error code', () => {
    for (const code of ['unreadable', 'too_large', 'incomplete', 'bad_output', 'rate_limited',
      'provider_unavailable', 'provider_error', 'budget', 'interrupted', 'brain_unreachable']) {
      expect(FILE_ERROR_TEXT[code], code).toBeTruthy();
    }
  });
});
