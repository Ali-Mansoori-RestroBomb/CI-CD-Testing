import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import KitchenScreensBanner, { lastSeenText } from '../KitchenScreensBanner.jsx';

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'hidden', { value: false, configurable: true });
});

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

  it('shows the date when the screen was last seen on another day', () => {
    const now = new Date(2026, 9, 9, 10, 0);
    expect(lastSeenText(new Date(2026, 9, 8, 23, 42).toISOString(), now)).toMatch(/^8 Oct, 11:42\s?PM$/i);
    expect(lastSeenText(new Date(2026, 9, 9, 9, 5).toISOString(), now)).toMatch(/^9:05\s?AM$/i);
  });
  it('a duplicate deviceId renders both rows without a key clash', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<MemoryRouter><KitchenScreensBanner load={load({ storeOpen: true, total: 2, devices: [
      { deviceId: 'tv', deviceLabel: 'One', stale: true, lastSeenAt: null },
      { deviceId: 'tv', deviceLabel: 'Two', stale: true, lastSeenAt: null },
    ] })} /></MemoryRouter>);
    expect(await screen.findByText(/Two.*never connected/)).toBeInTheDocument();
    expect(screen.getByText(/One.*never connected/)).toBeInTheDocument();
    expect(err.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false);
    err.mockRestore();
  });
  it('polls every minute while a screen is paired, every 10 minutes while none is', async () => {
    vi.useFakeTimers();
    const none = load({ storeOpen: true, total: 0, devices: [] });
    render(<MemoryRouter><KitchenScreensBanner load={none} /></MemoryRouter>);
    await vi.advanceTimersByTimeAsync(0);
    expect(none).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(none).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(none).toHaveBeenCalledTimes(2);

    const some = load({ storeOpen: true, total: 1, devices: [{ deviceId: 'a', deviceLabel: 'X', stale: false }] });
    render(<MemoryRouter><KitchenScreensBanner load={some} /></MemoryRouter>);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(some).toHaveBeenCalledTimes(2);
  });
  it('stops polling while the tab is hidden and re-reads when it comes back', async () => {
    vi.useFakeTimers();
    const l = load({ storeOpen: true, total: 1, devices: [] });
    render(<MemoryRouter><KitchenScreensBanner load={l} /></MemoryRouter>);
    await vi.advanceTimersByTimeAsync(0);
    expect(l).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(l).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'hidden', { value: false, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(l).toHaveBeenCalledTimes(2);
  });
});
