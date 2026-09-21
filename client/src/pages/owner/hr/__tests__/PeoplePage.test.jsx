import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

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
const { getMockUser, setMockUser } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  return { getMockUser: () => user, setMockUser: (u) => { user = u; } };
});
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: getMockUser() }),
}));

import * as hrApi from '../../../../api/hr.js';
import PeoplePage from '../PeoplePage.jsx';

beforeEach(() => {
  vi.resetAllMocks();
  setMockUser({ restaurantId: 'rest1', role: 'owner' });
});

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

  // REVERSED DELIBERATELY, but the principle it protected is kept and is now
  // stated directly. This used to assert the column vanished when the payload
  // carried no wage fields — correct back when the server stripped them for a
  // manager. The server no longer strips, so an absent wage means "nobody has
  // set pay", which must be SHOWN, not hidden.
  //
  // What must never change is WHY the column appears: the payload decides, not
  // `user.role`. If the page ever grew its own role check, the client's rule
  // and the server's could disagree — and the version that leaks is the
  // client's. So: same payload, two roles, identical result.
  test('column presence is decided by the payload, never by the caller role', async () => {
    const payload = [{
      staffId: 'S1', name: 'Ramesh', role: 'kitchen', isActive: true, deactivatedAt: null,
      employment: { wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [] },
    }];

    hrApi.listPeople.mockResolvedValue(payload);
    const asOwner = render(<PeoplePage />);
    await screen.findByText('Ramesh');
    const ownerSeesWage = screen.queryAllByText(/18,?000/).length > 0;
    asOwner.unmount();

    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listPeople.mockResolvedValue(payload);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    const managerSeesWage = screen.queryAllByText(/18,?000/).length > 0;

    expect(managerSeesWage).toBe(ownerSeesWage);
    expect(managerSeesWage).toBe(true);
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

describe('PeoplePage — a manager sets people up, an owner sets pay', () => {
  const withWage = {
    staffId: 'S1', name: 'Ramesh', role: 'kitchen', isActive: true, deactivatedAt: null,
    employment: { wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [] },
  };
  const noWage = {
    staffId: 'S2', name: 'Farida', role: 'cashier', isActive: true, deactivatedAt: null,
    employment: { dutyStart: '10:00', dutyEnd: '18:00', weeklyOff: [] },
  };
  const asManager = () => setMockUser({ restaurantId: 'rest1', role: 'manager' });

  test('a manager is offered Set up, not a dead end', async () => {
    asManager();
    hrApi.listPeople.mockResolvedValue([{ ...withWage, employment: null }]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.getByRole('button', { name: /set up/i })).toBeInTheDocument();
  });

  test('a manager sees the wage column', async () => {
    asManager();
    hrApi.listPeople.mockResolvedValue([withWage]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.getByText(/wage/i)).toBeInTheDocument();
  });

  // The gap has to be visible: an empty cell reads as zero, and payroll cannot
  // pay this person at all.
  test('marks a person who has no wage yet', async () => {
    hrApi.listPeople.mockResolvedValue([withWage, noWage]);
    render(<PeoplePage />);
    await screen.findByText('Farida');
    expect(screen.getByText(/wage not set/i)).toBeInTheDocument();
  });

  // The realistic starting state once a manager sets people up: everyone has a
  // duty pattern, nobody has pay yet. If the wage column only appeared when
  // someone already had a wage, this whole cohort would show no wage column at
  // all — and the gap that makes them unpayable would be invisible.
  test('shows the wage column even when nobody has a wage yet', async () => {
    hrApi.listPeople.mockResolvedValue([noWage]);
    render(<PeoplePage />);
    await screen.findByText('Farida');
    expect(screen.getByText(/wage not set/i)).toBeInTheDocument();
  });

  test('does not mark a person who has a wage', async () => {
    hrApi.listPeople.mockResolvedValue([withWage]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    expect(screen.queryByText(/wage not set/i)).not.toBeInTheDocument();
  });
});

// Fix wave C5 (finding I4): `StaffEmployment.bankAccountNumber`/`bankIfsc`
// exist, the payout CSV has columns for them, and no screen could set them —
// so those columns were blank for every store forever. Gated on the same
// `canSetWage` (owner-only) condition the wage fields use, because a
// manager's masked/blank read (staffEmployment.controller.js's
// `visibleEmployment`) echoed back would be refused 403 on an otherwise
// legitimate save.
describe('PeoplePage — bank account and IFSC', () => {
  const withBank = {
    staffId: 'S1', name: 'Ramesh', role: 'kitchen', isActive: true, deactivatedAt: null,
    employment: {
      wageBasis: 'monthly', wageAmount: 18000, dutyStart: '09:00', dutyEnd: '17:00', weeklyOff: [],
      bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234',
    },
  };

  test('the owner sees both inputs, and a save carries them', async () => {
    hrApi.listPeople.mockResolvedValue([withBank]);
    hrApi.saveEmployment.mockResolvedValue({ staffId: 'S1', employment: withBank.employment });
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /edit/i }));

    const accountField = await screen.findByLabelText(/bank account number/i);
    const ifscField = screen.getByLabelText(/ifsc/i);
    expect(accountField).toHaveValue('123456789012');
    expect(ifscField).toHaveValue('HDFC0001234');

    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await vi.waitFor(() => expect(hrApi.saveEmployment).toHaveBeenCalledWith(
      'rest1', 'S1', expect.objectContaining({ bankAccountNumber: '123456789012', bankIfsc: 'HDFC0001234' }),
    ));
  });

  test('a manager sees neither input, and the saved body contains neither', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    hrApi.listPeople.mockResolvedValue([withBank]);
    hrApi.saveEmployment.mockResolvedValue({ staffId: 'S1', employment: withBank.employment });
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /edit/i }));

    await screen.findByLabelText(/duty start/i);
    expect(screen.queryByLabelText(/bank account number/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/ifsc/i)).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));
    await vi.waitFor(() => expect(hrApi.saveEmployment).toHaveBeenCalled());
    const body = hrApi.saveEmployment.mock.calls[0][2];
    expect(body).not.toHaveProperty('bankAccountNumber');
    expect(body).not.toHaveProperty('bankIfsc');
  });

  test('a malformed IFSC is refused client-side, before any request', async () => {
    hrApi.listPeople.mockResolvedValue([withBank]);
    render(<PeoplePage />);
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /edit/i }));

    const ifscField = await screen.findByLabelText(/ifsc/i);
    await userEvent.clear(ifscField);
    await userEvent.type(ifscField, 'NOTANIFSC');
    await userEvent.click(screen.getByRole('button', { name: /^save$/i }));

    expect(await screen.findByText(/must look like/i)).toBeInTheDocument();
    expect(hrApi.saveEmployment).not.toHaveBeenCalled();
  });
});
