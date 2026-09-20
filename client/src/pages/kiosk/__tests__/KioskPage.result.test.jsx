/**
 * What the tablet says after a mark.
 *
 * `applyMarkToRegister` returns `{ applied: false, reason }` on a locked day
 * and on a repeat in-mark, and the controller passes that back verbatim. The
 * screen used to branch on `accepted` alone and print "Saved." — telling a
 * worker their attendance is recorded while the document payroll reads has no
 * record of it. On a locked day that tap also consumes their first-in slot
 * (selfMarkRegister.service.js), so the person must hear about it now.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../SelfieCapture', () => ({
  default: ({ title, onCapture }) => (
    <div data-testid="camera">
      {title}
      <button type="button" onClick={() => onCapture(new Blob(['x']))}>Take photo</button>
    </div>
  ),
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

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: vi.fn() }, configurable: true,
  });
  // getCoords() never rejects; a denied fix resolves null. Stubbed so the
  // submit path does not hang on a geolocation that never calls back.
  Object.defineProperty(navigator, 'geolocation', {
    value: { getCurrentPosition: (_ok, fail) => fail(new Error('denied')) }, configurable: true,
  });
  // An already-consented person, so the notice never stands between these
  // tests and the banner they are about. The string is opaque — the kiosk only
  // checks that the two match (see KioskPage.consent.test.jsx); it is not 'v1'
  // because nothing in this repo should name 'v1' as a live consent version.
  kioskApi.roster.mockResolvedValue({
    date: '2026-09-20',
    consentVersion: 'notice-current',
    people: [{
      staffId: 'S1', name: 'Ramesh', markedIn: false, markedOut: false,
      consentAcceptedVersion: 'notice-current',
    }],
  });
});

const markAndCapture = async (response) => {
  kioskApi.selfMark.mockResolvedValue(response);
  render(<KioskPage />);
  await userEvent.click(await screen.findByRole('button', { name: /Ramesh/ }));
  await userEvent.click(await screen.findByRole('button', { name: /Take photo/i }));
};

describe('KioskPage — what it says after a mark', () => {
  test('a locked day does NOT read as saved', async () => {
    await markAndCapture({
      accepted: true, kind: 'in', verdict: 'ok', name: 'Ramesh',
      register: { applied: false, reason: 'locked' },
    });

    expect(await screen.findByText(/already closed/i)).toBeInTheDocument();
    expect(screen.getByText(/ask your manager to add it/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Saved\.$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Marked in$/)).not.toBeInTheDocument();
  });

  test('a repeat in-mark says the register kept the first arrival', async () => {
    await markAndCapture({
      accepted: true, kind: 'in', verdict: 'ok', name: 'Ramesh',
      register: { applied: false, reason: 'already_marked_in' },
    });

    expect(await screen.findByText(/first arrival time stands/i)).toBeInTheDocument();
    expect(screen.queryByText(/^Saved\.$/)).not.toBeInTheDocument();
  });

  test('a reason with no copy of its own still refuses to claim it was saved', async () => {
    await markAndCapture({
      accepted: true, kind: 'in', verdict: 'ok', name: 'Ramesh',
      register: { applied: false, reason: 'register_unavailable' },
    });

    expect(await screen.findByText(/could not be added to the attendance register/i)).toBeInTheDocument();
  });

  // The other side of the boundary: a mark that DID reach the register must
  // still read as saved, or the fix would just be a different wrong answer.
  test('a mark that reached the register still says Saved', async () => {
    await markAndCapture({
      accepted: true, kind: 'in', verdict: 'ok', name: 'Ramesh',
      register: { applied: true, status: 'present', inTime: '09:00' },
    });

    expect(await screen.findByText(/^Marked in$/)).toBeInTheDocument();
    expect(screen.getByText(/^Saved\.$/)).toBeInTheDocument();
  });

  // A refused mark carries `register: null`, and must keep its own amber
  // "Recorded — not marked" wording rather than falling into the new branch.
  test('a refused mark keeps the out-of-fence wording', async () => {
    await markAndCapture({
      accepted: false, kind: 'in', verdict: 'outside_fence', name: 'Ramesh',
      distanceMeters: 4000, register: null,
    });

    expect(await screen.findByText(/Recorded — not marked/i)).toBeInTheDocument();
    expect(screen.getByText(/about 4000 m/i)).toBeInTheDocument();
  });
});
