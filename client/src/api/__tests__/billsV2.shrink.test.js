import { vi, describe, it, expect, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({ default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() } }));
vi.mock('../../utils/compressImage.js', () => ({ compressImage: vi.fn() }));
import { compressImage } from '../../utils/compressImage.js';
import { shrinkBillFile, MAX_BILL_UPLOAD_BYTES } from '../billsV2.js';

const sized = (size) => ({ size, type: 'image/jpeg' });

describe('shrinkBillFile', () => {
  beforeEach(() => compressImage.mockReset());

  it('stops at the first step that fits under the upload limit', async () => {
    compressImage
      .mockResolvedValueOnce(sized(MAX_BILL_UPLOAD_BYTES + 5))
      .mockResolvedValueOnce(sized(MAX_BILL_UPLOAD_BYTES - 5));
    const out = await shrinkBillFile(sized(4_000_000));
    expect(out.size).toBe(MAX_BILL_UPLOAD_BYTES - 5);
    expect(compressImage.mock.calls.map((c) => c[1])).toEqual([
      { maxSide: 2000, quality: 0.85 }, { maxSide: 2000, quality: 0.75 },
    ]);
  });

  it('tries every step and returns the last when none fits', async () => {
    compressImage.mockImplementation(async (...args) => sized(MAX_BILL_UPLOAD_BYTES + (args[1]?.maxSide ?? 0)));
    const out = await shrinkBillFile(sized(9_000_000));
    expect(compressImage.mock.calls.map((c) => c[1])).toEqual([
      { maxSide: 2000, quality: 0.85 }, { maxSide: 2000, quality: 0.75 }, { maxSide: 1600, quality: 0.75 }, { maxSide: 1400, quality: 0.7 },
    ]);
    expect(out.size).toBe(MAX_BILL_UPLOAD_BYTES + 1400);
  });
});
