import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../../api/hr.js', () => ({
  listPeople: vi.fn(),
  saveEmployment: vi.fn(),
  getDay: vi.fn(), patchDay: vi.fn(), reopenDay: vi.fn(), getRange: vi.fn(),
}));

// DEVIATION from the brief's Step 1 listing, added while implementing this
// task (see task-16-report.md): every sibling owner-page test that reads
// `restaurantId`/`role` off the auth store mocks it — see
// AttendancePage.test.jsx's identical comment and OpsPage.test.jsx. Real
// localStorage is empty in this environment, so without this mock `user` is
// null and `restaurantId` is `undefined`; PeoplePage's `load()` guards on
// `if (!restaurantId) return`, exactly like AttendancePage's and OpsPage's
// own loaders, so `listPeople` would never be called and both
// `screen.findByText(...)` calls below would simply time out — a failure
// that has nothing to do with the behaviour under test. The fix belongs in
// the test, not in loosening that guard.
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import * as hrApi from '../../../../api/hr.js';
import PeoplePage from '../PeoplePage.jsx';

beforeEach(() => vi.clearAllMocks());

describe('PeoplePage', () => {
  test('flags people with no employment record as needing setup', async () => {
    hrApi.listPeople.mockResolvedValue([
      { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [2] } },
      { staffId: 'S2', name: 'Unset', role: 'cashier', employment: null },
    ]);
    render(<PeoplePage />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(await screen.findByText(/set up/i)).toBeInTheDocument();
  });

  test('hides the wage column entirely when the server withheld wages', async () => {
    hrApi.listPeople.mockResolvedValue([
      { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [] } },
    ]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/wage/i)).not.toBeInTheDocument();
  });
});

describe('PeoplePage — departed staff', () => {
  const active = (over = {}) => ({
    staffId: 'S1', name: 'Ramesh', role: 'kitchen', isActive: true, deactivatedAt: null,
    employment: { wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [] },
    ...over,
  });
  // Login disabled, exit never recorded — the state that leaves someone
  // permanently "employed" and on every future register.
  const needsExit = (over = {}) => ({
    staffId: 'S2', name: 'Farida', role: 'cashier', isActive: false,
    deactivatedAt: '2026-08-20T00:00:00.000Z',
    employment: { wageBasis: 'daily', wageAmount: 600, dutyStart: '10:00', dutyEnd: '18:00', weeklyOff: [], exitedOn: null },
    ...over,
  });
  const departed = (over = {}) => ({
    staffId: 'S3', name: 'Imran', role: 'kitchen', isActive: false,
    deactivatedAt: '2026-07-01T00:00:00.000Z',
    employment: { wageBasis: 'daily', wageAmount: 500, dutyStart: '10:00', dutyEnd: '18:00', weeklyOff: [], exitedOn: '2026-07-01T00:00:00.000Z' },
    ...over,
  });

  test('prompts for an exit date when a login is disabled but none is recorded', async () => {
    hrApi.listPeople.mockResolvedValue([active(), needsExit()]);
    render(<PeoplePage />);
    expect(await screen.findByText('Farida')).toBeInTheDocument();
    expect(await screen.findByText(/record exit date/i)).toBeInTheDocument();
  });

  test('does not prompt for an exit date on an active person', async () => {
    hrApi.listPeople.mockResolvedValue([active()]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/record exit date/i)).not.toBeInTheDocument();
  });

  test('separates people who have already left', async () => {
    hrApi.listPeople.mockResolvedValue([active(), departed()]);
    render(<PeoplePage />);
    expect(await screen.findByText('Imran')).toBeInTheDocument();
    expect(await screen.findByText(/former team members/i)).toBeInTheDocument();
    // Already exited — nothing left to record.
    expect(screen.queryByText(/record exit date/i)).not.toBeInTheDocument();
  });
});
