import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../axiosInstance.js';
import { getTodaySummary, _clearTodaySummaryCache } from '../todayReport.js';

describe('getTodaySummary request sharing', () => {
  beforeEach(() => { axios.get.mockReset(); axios.get.mockResolvedValue({ data: { totals: {} } }); _clearTodaySummaryCache(); });
  afterEach(() => { vi.useRealTimers(); });

  it('identical concurrent requests share one network call', async () => {
    await Promise.all([
      getTodaySummary('r1', { preset: 'today', tz: 'Asia/Kolkata' }),
      getTodaySummary('r1', { preset: 'today', tz: 'Asia/Kolkata' }),
    ]);
    expect(axios.get).toHaveBeenCalledTimes(1);
  });

  it('different params are separate requests', async () => {
    await getTodaySummary('r1', { preset: 'today' });
    await getTodaySummary('r1', { preset: 'yesterday' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('a request older than 10s is re-fetched (the 30s dashboard poll stays live)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-19T10:00:00Z'));
    await getTodaySummary('r1', { preset: 'today' });
    vi.setSystemTime(new Date('2026-09-19T10:00:11Z'));
    await getTodaySummary('r1', { preset: 'today' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('a failed request is not cached', async () => {
    axios.get.mockRejectedValueOnce(new Error('down'));
    await expect(getTodaySummary('r1', { preset: 'today' })).rejects.toThrow('down');
    await getTodaySummary('r1', { preset: 'today' });
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
