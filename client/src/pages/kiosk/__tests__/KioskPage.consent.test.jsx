/**
 * The consent notice stands between a tap and the camera (spec §8, decision
 * 22). Before the final wave it did not exist at all: the roster button went
 * straight to SelfieCapture, and the server stamped `selfConsent` AFTER the
 * mark was written — a record asserting that someone accepted a notice they
 * were never shown.
 *
 * SelfieCapture is stubbed deliberately: what these tests pin is whether it
 * MOUNTS, not what it does once mounted. A real getUserMedia stub would make
 * "the camera opened" ambiguous with "the camera failed to open".
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../SelfieCapture', () => ({
  default: ({ title }) => <div data-testid="camera">{title}</div>,
}));

const { kioskApi } = vi.hoisted(() => ({
  kioskApi: { roster: vi.fn(), selfMark: vi.fn(), acceptConsent: vi.fn(), claim: vi.fn() },
}));
vi.mock('../../../api/hrKiosk', () => ({
  kioskApi,
  loadKiosk: () => ({ token: 't', restaurantId: 'rest1', deviceId: 'tab-1' }),
  saveKiosk: vi.fn(),
  clearKiosk: vi.fn(),
  deviceId: () => 'tab-1',
}));

import KioskPage from '../KioskPage.jsx';

// Opaque on purpose. The kiosk holds NO version constant of its own: it
// compares the person's `consentAcceptedVersion` against the `consentVersion`
// the roster returned, both supplied by the server. Naming them rather than
// writing 'v1'/'v0' keeps that visible, and keeps this file from asserting any
// particular string is the live notice — server-side, 'v1' specifically is
// burned (see selfMark.controller.js's CONSENT_VERSION docblock).
const CURRENT = 'notice-current';
const SUPERSEDED = 'notice-superseded';

const person = (over = {}) => ({
  staffId: 'S1', name: 'Ramesh', markedIn: false, markedOut: false,
  consentAcceptedVersion: null, ...over,
});

beforeEach(() => {
  vi.resetAllMocks();
  // `secureEnough()` short-circuits the whole page otherwise: getUserMedia is
  // undefined on a non-secure origin, which is a real state this page handles.
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() }, configurable: true,
  });
  kioskApi.acceptConsent.mockResolvedValue({ ok: true, consentVersion: CURRENT });
});

const openRoster = async (people, consentVersion = CURRENT) => {
  kioskApi.roster.mockResolvedValue({ date: '2026-09-20', people, consentVersion });
  render(<KioskPage />);
  return screen.findByText('Ramesh');
};

describe('KioskPage — consent before the camera', () => {
  test('a person who has never accepted sees the notice, and no camera opens', async () => {
    await openRoster([person()]);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));

    // All four things §8 requires the notice to say.
    expect(await screen.findByText(/What is taken/i)).toBeInTheDocument();
    expect(screen.getByText(/Why:/i)).toBeInTheDocument();
    expect(screen.getByText(/How long it is kept/i)).toBeInTheDocument();
    expect(screen.getByText(/Who sees it/i)).toBeInTheDocument();
    expect(screen.getByText(/90 days/)).toBeInTheDocument();

    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
    expect(kioskApi.selfMark).not.toHaveBeenCalled();
    expect(kioskApi.acceptConsent).not.toHaveBeenCalled();
  });

  test('declining returns to the roster and marks nothing', async () => {
    await openRoster([person()]);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));
    await userEvent.click(await screen.findByRole('button', { name: /No thanks/i }));

    expect(await screen.findByText(/Tap your name/i)).toBeInTheDocument();
    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
    expect(kioskApi.acceptConsent).not.toHaveBeenCalled();
    expect(kioskApi.selfMark).not.toHaveBeenCalled();
  });

  test('agreeing records the acceptance, and only then opens the camera', async () => {
    await openRoster([person()]);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));
    await userEvent.click(await screen.findByRole('button', { name: /I agree/i }));

    await waitFor(() =>
      expect(kioskApi.acceptConsent).toHaveBeenCalledWith({ staffId: 'S1', version: CURRENT }));
    expect(await screen.findByTestId('camera')).toHaveTextContent(/Ramesh — marking in/);
  });

  test('someone who already accepted the CURRENT notice is not asked again', async () => {
    await openRoster([person({ consentAcceptedVersion: CURRENT })]);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));

    expect(await screen.findByTestId('camera')).toBeInTheDocument();
    expect(screen.queryByText(/What is taken/i)).not.toBeInTheDocument();
  });

  // Spec §11: "a version bump re-prompts". An acceptance of the superseded
  // notice is not an acceptance of the current one — a truthiness check on
  // "have they ever consented" passes every other test in this file and fails
  // only this one.
  test('a version bump re-prompts someone who accepted the older notice', async () => {
    await openRoster([person({ consentAcceptedVersion: SUPERSEDED })], CURRENT);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));

    expect(await screen.findByText(/What is taken/i)).toBeInTheDocument();
    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
  });

  test('a failed acceptance keeps the notice up and opens no camera', async () => {
    kioskApi.acceptConsent.mockRejectedValue({ response: { status: 500, data: {} } });
    await openRoster([person()]);
    await userEvent.click(screen.getByRole('button', { name: /Ramesh/ }));
    await userEvent.click(await screen.findByRole('button', { name: /I agree/i }));

    expect(await screen.findByText(/Could not record that/i)).toBeInTheDocument();
    expect(screen.queryByTestId('camera')).not.toBeInTheDocument();
  });
});
