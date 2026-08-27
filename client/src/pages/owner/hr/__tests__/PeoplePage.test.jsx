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
