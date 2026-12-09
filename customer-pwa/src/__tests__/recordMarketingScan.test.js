import { describe, it, expect, vi } from 'vitest';
import { api, recordMarketingScan } from '../api.js';

describe('recordMarketingScan', () => {
  it('posts to the marketing/scan path with opt-in + surface', async () => {
    const spy = vi.spyOn(api, 'post').mockResolvedValue({ data: { ok: true } });
    await recordMarketingScan('r1', { phone: '9812345678', name: 'Sahil', whatsappOptIn: true, surface: 'kiosk' });
    expect(spy).toHaveBeenCalledWith('/public/restaurants/r1/marketing/scan', {
      phone: '9812345678', name: 'Sahil', whatsappOptIn: true, surface: 'kiosk',
    });
    spy.mockRestore();
  });
  it('defaults surface to kiosk and coerces opt-in', async () => {
    const spy = vi.spyOn(api, 'post').mockResolvedValue({ data: {} });
    await recordMarketingScan('r2', { phone: '98' });
    expect(spy).toHaveBeenCalledWith('/public/restaurants/r2/marketing/scan', {
      phone: '98', name: undefined, whatsappOptIn: false, surface: 'kiosk',
    });
    spy.mockRestore();
  });
});
