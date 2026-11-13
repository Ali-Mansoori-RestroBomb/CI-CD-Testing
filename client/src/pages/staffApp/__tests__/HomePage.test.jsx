import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withSession, ME } from './helpers.jsx';

vi.mock('../../kiosk/SelfieCapture', () => ({
  default: ({ title, onCapture }) => (
    <div data-testid="camera">{title}<button onClick={() => onCapture(new Blob(['x']))}>shoot</button></div>
  ),
}));
const { api, bridge } = vi.hoisted(() => ({
  api: { today: vi.fn(), consent: vi.fn(), acceptConsent: vi.fn(), mark: vi.fn() },
  bridge: { getLocation: vi.fn() },
}));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api }));
vi.mock('../../../services/nativeBridge.js', () => bridge);

import HomePage from '../HomePage.jsx';

const today = (over = {}) => ({
  ymd: '2026-10-23', duty: { start: '09:10', end: '18:00' }, status: null, inTime: null, outTime: null,
  timing: {}, onLeave: false, canMark: { in: true, out: false }, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  api.today.mockResolvedValue(today());
  api.consent.mockResolvedValue({ consentVersion: 'v2', acceptedVersion: 'v2' });
  bridge.getLocation.mockResolvedValue({ lat: 1, lng: 2, accuracy: 5, isMock: false });
});

async function tapMarkIn() {
  render(withSession(<HomePage />));
  await userEvent.click(await screen.findByRole('button', { name: 'Mark in' }));
}

describe('HomePage', () => {
  test('shows the consent notice before the camera when the accepted version is stale, then opens the camera', async () => {
    api.consent.mockResolvedValue({ consentVersion: 'v2', acceptedVersion: 'v1' });
    api.acceptConsent.mockResolvedValue({ ok: true });
    await tapMarkIn();
    expect(await screen.findByText(/before you mark/i)).toBeInTheDocument();
    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
    expect(api.acceptConsent).toHaveBeenCalledWith('v2');
    expect(await screen.findByTestId('camera')).toBeInTheDocument();
  });

  test('goes straight to the camera when consent is current', async () => {
    await tapMarkIn();
    expect(await screen.findByTestId('camera')).toBeInTheDocument();
    expect(screen.queryByText(/before you mark/i)).not.toBeInTheDocument();
  });

  test('a mark shows when you came in and how late', async () => {
    api.mark.mockResolvedValue({ accepted: true, verdict: 'ok', kind: 'in', at: '2026-10-23T03:44:00Z', timing: { lateMinutes: 4, onTimeIn: false } });
    api.today.mockResolvedValueOnce(today()).mockResolvedValue(today({ inTime: '09:14', timing: { lateMinutes: 4, onTimeIn: false }, canMark: { in: false, out: true } }));
    await tapMarkIn();
    await userEvent.click(await screen.findByText('shoot'));
    expect(await screen.findByText(/In at 09:14 — 4 min late/)).toBeInTheDocument();
  });

  test('an on-time mark says On time', async () => {
    api.mark.mockResolvedValue({ accepted: true, verdict: 'ok', kind: 'in', at: '2026-10-23T03:30:00Z', timing: { lateMinutes: 0, onTimeIn: true } });
    api.today.mockResolvedValueOnce(today()).mockResolvedValue(today({ inTime: '09:05', timing: { lateMinutes: 5, onTimeIn: true }, canMark: { in: false, out: true } }));
    await tapMarkIn();
    await userEvent.click(await screen.findByText('shoot'));
    expect(await screen.findByText(/On time/)).toBeInTheDocument();
  });

  test('a mock location still posts (the server keeps the attempt) and shows its copy', async () => {
    bridge.getLocation.mockResolvedValue({ lat: 1, lng: 2, accuracy: 5, isMock: true });
    api.mark.mockResolvedValue({ accepted: false, verdict: 'mock_location', distanceMeters: null, kind: 'in' });
    await tapMarkIn();
    await userEvent.click(await screen.findByText('shoot'));
    expect(await screen.findByText('Fake location apps are not allowed')).toBeInTheDocument();
    expect(api.mark).toHaveBeenCalledWith(expect.objectContaining({ loc: expect.objectContaining({ isMock: true }) }));
  });

  test('outside the fence names the distance', async () => {
    api.mark.mockResolvedValue({ accepted: false, verdict: 'outside_fence', distanceMeters: 212.6, kind: 'in' });
    await tapMarkIn();
    await userEvent.click(await screen.findByText('shoot'));
    expect(await screen.findByText("You're 213 m from the shop — marks only work at the shop")).toBeInTheDocument();
  });

  test('no location fix still posts, with no coordinates, so the server records the attempt', async () => {
    bridge.getLocation.mockRejectedValue(new Error('denied'));
    api.mark.mockResolvedValue({ accepted: false, verdict: 'no_location', distanceMeters: null, kind: 'in' });
    await tapMarkIn();
    await userEvent.click(await screen.findByText('shoot'));
    expect(await screen.findByText('Turn on location and try again')).toBeInTheDocument();
    expect(api.mark).toHaveBeenCalledWith(expect.objectContaining({ loc: null }));
  });

  test('the consent screen is the phone notice, not the kiosk one', async () => {
    api.consent.mockResolvedValue({ consentVersion: 'app-v1', acceptedVersion: null });
    await tapMarkIn();
    expect(await screen.findByText(/this phone's camera/)).toBeInTheDocument();
    expect(screen.getByText(/photos are deleted after 90 days/i)).toBeInTheDocument();
    expect(screen.getByText(/your manager and the owner/i)).toBeInTheDocument();
    expect(screen.queryByText(/this tablet/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not now' })).toBeInTheDocument();
  });

  test('hr switched off says so and offers no mark button', async () => {
    render(withSession(<HomePage />, { ...ME, sections: { hr: false, ops: true } }));
    expect(await screen.findByText('Not switched on for your outlet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark in' })).not.toBeInTheDocument();
  });

  test('a mark button is only offered for the allowed kind', async () => {
    api.today.mockResolvedValue(today({ inTime: '09:00', canMark: { in: false, out: true } }));
    render(withSession(<HomePage />));
    expect(await screen.findByRole('button', { name: 'Mark out' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark in' })).not.toBeInTheDocument();
  });
});
