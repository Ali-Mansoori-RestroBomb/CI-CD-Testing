import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../../api/axiosInstance.js';
import { loadLogoPrint, withLogoPrint, invalidateLogoPrint } from '../logoPrint.js';

const LOGO = { dataUrl: 'data:image/png;base64,AAAA', escpos: 'BBBB', width: 384, height: 96 };

describe('logoPrint loader', () => {
  beforeEach(() => { axios.get.mockReset(); invalidateLogoPrint(); });

  it('makes no request when the restaurant has no logo', async () => {
    expect(await loadLogoPrint({ _id: 'r1', hasLogoPrint: false })).toBeNull();
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('fetches once and shares the result across concurrent callers', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    const [a, b] = await Promise.all([loadLogoPrint(r), loadLogoPrint(r)]);
    expect(a).toEqual(LOGO);
    expect(b).toEqual(LOGO);
    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/me/logo-print');
  });

  it('uses logoPrint already on the restaurant (older server) without a request', async () => {
    expect(await loadLogoPrint({ _id: 'r1', logoPrint: LOGO })).toEqual(LOGO);
    expect(axios.get).not.toHaveBeenCalled();
  });

  it('returns null on failure and retries on the next call', async () => {
    axios.get.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    expect(await loadLogoPrint(r)).toBeNull();
    expect(await loadLogoPrint(r)).toEqual(LOGO);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });

  it('withLogoPrint attaches the logo without mutating the input', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true, name: 'X' };
    const out = await withLogoPrint(r);
    expect(out.logoPrint).toEqual(LOGO);
    expect(out.name).toBe('X');
    expect('logoPrint' in r).toBe(false);
  });

  it('invalidateLogoPrint forces a refetch (after a new logo upload)', async () => {
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    const r = { _id: 'r1', hasLogoPrint: true };
    await loadLogoPrint(r);
    invalidateLogoPrint();
    await loadLogoPrint(r);
    expect(axios.get).toHaveBeenCalledTimes(2);
  });
});
