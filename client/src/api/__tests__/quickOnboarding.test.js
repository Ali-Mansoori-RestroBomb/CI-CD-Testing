import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));
import axios from '../axiosInstance.js';
import { downloadQrPdfs, resetOwnerPassword } from '../quickOnboarding.js';

describe('quickOnboarding api', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('downloadQrPdfs fetches the per-table QR sheet, not the marketing kit', async () => {
    axios.get.mockResolvedValue({ data: new Blob(['%PDF']) });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await downloadQrPdfs({ _id: 'r1', slug: 'sharma' });
    expect(axios.get).toHaveBeenCalledWith('/superadmin/restaurants/r1/table-qrs.pdf', { responseType: 'blob' });
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });

  it('resetOwnerPassword posts to the reset route and returns the body', async () => {
    axios.post.mockResolvedValue({ data: { credentials: { password: 'p' } } });
    const out = await resetOwnerPassword('r1');
    expect(axios.post).toHaveBeenCalledWith('/superadmin/restaurants/r1/reset-owner-password');
    expect(out.credentials.password).toBe('p');
  });
});
