// F3 (final review, M-1): Safari/iOS can drop a print() call whose click
// activation lapsed during the FIRST logo fetch. Browser-print stores should
// have the logo warmed in cache by the time someone clicks Print. Agent and
// bluetooth stores must NOT prefetch it — that would undo T3's point of
// moving the logo off the /me payload.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('../../api/axiosInstance.js', () => ({ default: { get: vi.fn() } }));
import axios from '../../api/axiosInstance.js';
import { invalidateLogoPrint } from '../../services/logoPrint.js';
import { RestaurantProvider } from '../RestaurantContext.jsx';

const LOGO = { dataUrl: 'data:image/png;base64,AAAA', escpos: 'BBBB', width: 384, height: 96 };

describe('RestaurantProvider prefetches the logo for browser-print stores', () => {
  beforeEach(() => {
    axios.get.mockReset();
    axios.get.mockResolvedValue({ data: { logoPrint: LOGO } });
    invalidateLogoPrint();
  });

  it('fetches the logo once for a browser_print restaurant with hasLogoPrint', () => {
    const restaurant = { _id: 'r1', hasLogoPrint: true, settings: { printerType: 'browser_print' } };
    render(<RestaurantProvider restaurant={restaurant}><div /></RestaurantProvider>);

    expect(axios.get).toHaveBeenCalledTimes(1);
    expect(axios.get).toHaveBeenCalledWith('/restaurants/me/logo-print');
  });

  it('does not fetch the logo for an agent-print restaurant', () => {
    const restaurant = { _id: 'r1', hasLogoPrint: true, settings: { printerType: 'agent' } };
    render(<RestaurantProvider restaurant={restaurant}><div /></RestaurantProvider>);

    expect(axios.get).not.toHaveBeenCalled();
  });

  it('does not fetch the logo for a bluetooth-print restaurant', () => {
    const restaurant = { _id: 'r1', hasLogoPrint: true, settings: { printerType: 'bluetooth' } };
    render(<RestaurantProvider restaurant={restaurant}><div /></RestaurantProvider>);

    expect(axios.get).not.toHaveBeenCalled();
  });

  it('does nothing when there is no restaurant yet', () => {
    render(<RestaurantProvider restaurant={null}><div /></RestaurantProvider>);
    expect(axios.get).not.toHaveBeenCalled();
  });
});
