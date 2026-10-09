import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import KitchenScreensBanner from '../KitchenScreensBanner.jsx';

const load = (body) => vi.fn().mockResolvedValue(body);

describe('KitchenScreensBanner', () => {
  it('names an offline screen with the time it was last seen', async () => {
    const seen = new Date('2026-10-09T14:12:00Z').toISOString();
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'a', deviceLabel: 'Ahmedabad - KDS', stale: true, lastSeenAt: seen, outdated: false }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Kitchen screen .Ahmedabad - KDS. offline since/)).toBeInTheDocument();
  });
  it('says never connected for a screen that never checked in', async () => {
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'm', deviceLabel: 'Malad', stale: true, lastSeenAt: null }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Malad.*never connected/)).toBeInTheDocument();
  });
  it('stays quiet when the store is closed', async () => {
    const l = load({ storeOpen: false, devices: [{ deviceId: 'a', deviceLabel: 'X', stale: true, lastSeenAt: null }] });
    const { container } = render(<MemoryRouter><KitchenScreensBanner load={l} /></MemoryRouter>);
    await vi.waitFor(() => expect(l).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
  it('asks for an update on an old app', async () => {
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, devices: [{ deviceId: 'a', deviceLabel: 'Pass', stale: false, outdated: true }] })} /></MemoryRouter>);
    expect(await screen.findByText(/Update the screen app on .Pass./)).toBeInTheDocument();
  });
  it('renders nothing when the load fails', async () => {
    const l = vi.fn().mockRejectedValue(new Error('x'));
    const { container } = render(<MemoryRouter><KitchenScreensBanner load={l} /></MemoryRouter>);
    await vi.waitFor(() => expect(l).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
