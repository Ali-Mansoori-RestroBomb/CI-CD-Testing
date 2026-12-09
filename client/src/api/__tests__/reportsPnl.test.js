import { describe, it, expect, vi } from 'vitest';

vi.mock('../axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { current: {} } })),
    post: vi.fn(() => Promise.resolve({ data: { adjustment: {} } })),
    delete: vi.fn(() => Promise.resolve({ data: {} }))
  }
}));

import axios from '../axiosInstance.js';
import { fetchPnlReport, downloadPnlReport, listPnlAdjustments, createPnlAdjustment, deletePnlAdjustment } from '../reports.js';

describe('fetchPnlReport', () => {
  it('calls the pnl endpoint with compare param', async () => {
    await fetchPnlReport('r1', '2026-04-01', '2026-04-30', true);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/reports/pnl', {
      params: { from: '2026-04-01', to: '2026-04-30', compare: true, format: 'json' }
    });
  });
});

describe('downloadPnlReport', () => {
  it('fetches pnl report as blob and triggers download', async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({
      data: new Blob(['test'], { type: 'application/pdf' })
    });

    const createElementSpy = vi.spyOn(document, 'createElement');
    const appendChildSpy = vi.spyOn(document.body, 'appendChild');
    const removeChildSpy = vi.spyOn(document.body, 'removeChild');

    await downloadPnlReport('r1', '2026-04-01', '2026-04-30', 'pdf');

    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/reports/pnl', {
      params: { from: '2026-04-01', to: '2026-04-30', format: 'pdf' },
      responseType: 'blob'
    });
    expect(createElementSpy).toHaveBeenCalledWith('a');
    expect(appendChildSpy).toHaveBeenCalled();
    expect(removeChildSpy).toHaveBeenCalled();

    createElementSpy.mockRestore();
    appendChildSpy.mockRestore();
    removeChildSpy.mockRestore();
  });
});

describe('listPnlAdjustments', () => {
  it('fetches pnl adjustments for a date range', async () => {
    vi.mocked(axios.get).mockResolvedValueOnce({
      data: { adjustments: [{ id: 'adj1', type: 'expense', amount: 500 }] }
    });

    const result = await listPnlAdjustments('r1', '2026-04-01', '2026-04-30');

    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/reports/pnl/adjustments', {
      params: { from: '2026-04-01', to: '2026-04-30' }
    });
    expect(result).toEqual([{ id: 'adj1', type: 'expense', amount: 500 }]);
  });
});

describe('createPnlAdjustment', () => {
  it('creates a pnl adjustment and returns it', async () => {
    const body = { type: 'expense', amount: 1000, description: 'Utilities' };
    vi.mocked(axios.post).mockResolvedValueOnce({
      data: { adjustment: { id: 'adj2', ...body } }
    });

    const result = await createPnlAdjustment('r1', body);

    expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/reports/pnl/adjustments', body);
    expect(result).toEqual({ id: 'adj2', ...body });
  });
});

describe('deletePnlAdjustment', () => {
  it('deletes a pnl adjustment by id', async () => {
    await deletePnlAdjustment('r1', 'adj1');

    expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/reports/pnl/adjustments/adj1');
  });
});
