import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../../api/hr.js', () => ({
  getDay: vi.fn(),
  patchDay: vi.fn(),
  reopenDay: vi.fn(),
  getRange: vi.fn(),
  listPeople: vi.fn(),
  saveEmployment: vi.fn(),
}));

// DEVIATION from the brief's Step 1 listing, added while implementing this
// task (see task-15-report.md): every sibling owner-page test that reads
// `restaurantId`/`role` off the auth store mocks it this same way (see
// OpsPage.test.jsx) — real localStorage is empty in this environment, so
// without this mock `user` is null, `restaurantId` is `undefined`, and
// `role` is `undefined`. That broke two assertions here that only make sense
// against an authenticated owner: "marking someone absent saves that person
// only" expects `expect.anything()` as patchDay's first argument, which
// Vitest's own `Anything` matcher never matches against `undefined`
// (reproduced verbatim: `Received: [undefined, "2026-08-18", [...]]`); and
// "a locked day ... offers re-open" expects the owner-only Re-open control,
// which an unauthenticated `role` cannot show without abandoning "show it
// only to owners" (task-15-brief.md's contract detail) altogether.
vi.mock('../../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import * as hrApi from '../../../../api/hr.js';
import AttendancePage from '../AttendancePage.jsx';

const day = (over = {}) => ({
  date: '2026-08-18',
  status: 'draft',
  entries: [
    { staffId: 'S1', status: 'present', inTime: '09:00', outTime: null, shiftCount: null, incomplete: false },
    { staffId: 'S2', status: 'week_off', inTime: null, outTime: null, shiftCount: null, incomplete: false },
  ],
  needsSetup: [],
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  hrApi.listPeople.mockResolvedValue([
    { staffId: 'S1', name: 'Ramesh', role: 'kitchen', employment: { dutyStart: '09:00' } },
    { staffId: 'S2', name: 'Sunita', role: 'cashier', employment: { dutyStart: '09:00' } },
  ]);
});

describe('AttendancePage', () => {
  test('shows each person with their prefilled status', async () => {
    hrApi.getDay.mockResolvedValue(day());
    render(<AttendancePage />);
    expect(await screen.findByText('Ramesh')).toBeInTheDocument();
    expect(await screen.findByText('Sunita')).toBeInTheDocument();
  });

  test('warns about team members with no employment record', async () => {
    hrApi.getDay.mockResolvedValue(day({ needsSetup: [{ staffId: 'S9', name: 'Unset' }] }));
    render(<AttendancePage />);
    expect(await screen.findByText(/no employment details/i)).toBeInTheDocument();
  });

  test('marking someone absent saves that person only', async () => {
    hrApi.getDay.mockResolvedValue(day());
    hrApi.patchDay.mockResolvedValue(day());
    render(<AttendancePage />);
    await screen.findByText('Ramesh');
    await userEvent.click(screen.getByRole('button', { name: /mark ramesh absent/i }));
    await waitFor(() => expect(hrApi.patchDay).toHaveBeenCalledWith(
      expect.anything(), '2026-08-18', [{ staffId: 'S1', status: 'absent' }]
    ));
  });

  test('a locked day is read-only and offers re-open', async () => {
    hrApi.getDay.mockResolvedValue(day({ status: 'locked' }));
    render(<AttendancePage />);
    expect(await screen.findByRole('button', { name: /re-open/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark ramesh absent/i })).not.toBeInTheDocument();
  });
});
