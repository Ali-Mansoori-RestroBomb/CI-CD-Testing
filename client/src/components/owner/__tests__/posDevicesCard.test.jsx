// The owner maps each till to the counter it stands on. Without it, a counter
// sale has no area and bills fall back to the single global printer.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const patch = vi.fn(() => Promise.resolve({ data: { devices: [] } }));
const DEVICES = [
  { deviceId: 'pc-1', label: 'A', areaName: 'Main counter' },
  { deviceId: 'pc-2', label: 'B' },
];
vi.mock('../../../api/axiosInstance.js', () => ({
  default: {
    patch: (...a) => patch(...a),
    get: () => Promise.resolve({ data: { devices: DEVICES } }),
    post: () => Promise.resolve({ data: {} }),
  },
}));

import PosDevicesCard from '../PosDevicesCard.jsx';

const restaurant = {
  _id: 'r1',
  settings: { serviceAreas: [{ name: 'Main counter' }, { name: 'Toy shop' }] },
};

const show = () => render(<PosDevicesCard restaurant={restaurant} onSaved={vi.fn()} />);

beforeEach(() => patch.mockClear());

describe('PosDevicesCard', () => {
  it('lists every registered till by its label', async () => {
    show();
    expect(await screen.findByText(/Till A/)).toBeTruthy();
    expect(screen.getByText(/Till B/)).toBeTruthy();
  });

  it('preselects the area a till already has', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till A');
    expect(select.value).toBe('Main counter');
  });

  it('a till with no area shows as unassigned', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till B');
    expect(select.value).toBe('');
  });

  it('saves the area as soon as it is chosen', async () => {
    const user = userEvent.setup();
    show();
    const select = await screen.findByLabelText('Service area for Till B');
    await user.selectOptions(select, 'Toy shop');
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const [url, body] = patch.mock.calls.at(-1);
    expect(url).toContain('/restaurants/me/pos-devices/pc-2');
    expect(body.areaName).toBe('Toy shop');
  });

  it('offers only areas the outlet has defined', async () => {
    show();
    const select = await screen.findByLabelText('Service area for Till A');
    const options = [...select.querySelectorAll('option')].map((o) => o.value);
    expect(options).toEqual(['', 'Main counter', 'Toy shop']);
  });
});
