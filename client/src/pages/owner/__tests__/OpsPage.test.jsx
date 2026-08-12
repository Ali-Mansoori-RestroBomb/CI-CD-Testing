import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(),
  tickOpsEntry: vi.fn(),
  uploadOpsPhoto: vi.fn(),
}));

// DEVIATION from the brief's Step 2 listing (documented in task-7-report.md):
// every sibling owner-page test that reads `restaurantId` off the auth store
// mocks it this same way (see ReportsPnlPage.test.jsx) — real localStorage is
// empty in this environment, so without this mock `user` is null and
// `restaurantId` is `undefined`. That broke "ticks a plain task": its
// `expect.anything()` on the first arg to `tickOpsEntry` cannot match
// `undefined` (Jest/Vitest's own definition of that matcher — see
// @vitest/expect's `Anything.asymmetricMatch`, `other != null`), reproduced
// verbatim (`Received: [undefined, "r1", "t1", {}]`) before this mock was added.
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'rest1', role: 'owner' } }),
}));

import { getOpsToday, tickOpsEntry } from '../../../api/ops.js';
import OpsPage from '../OpsPage.jsx';

const entry = (over = {}) => ({
  taskId: 't1', label: 'Opening photo', phase: 'opening', proof: 'none',
  status: 'pending', auto: false, doneByName: '', doneAt: null, note: '', photoUrl: '',
  assignee: { kind: 'role', role: 'supervisor' }, ...over,
});

const payload = (entries) => ({
  date: '2026-08-12',
  runs: [{ id: 'r1', processId: 'p1', processName: 'Daily operations', entries }],
});

beforeEach(() => {
  vi.clearAllMocks();
  tickOpsEntry.mockResolvedValue({ ok: true });
});

describe('Ops today', () => {
  it('groups tasks by phase', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ taskId: 't1', label: 'Opening photo', phase: 'opening' }),
      entry({ taskId: 't2', label: 'Closing clean', phase: 'closing' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/opening/i)).toBeInTheDocument();
    expect(screen.getByText(/closing/i)).toBeInTheDocument();
    expect(screen.getByText('Opening photo')).toBeInTheDocument();
  });

  it('ticks a plain task', async () => {
    getOpsToday.mockResolvedValue(payload([entry()]));
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    await waitFor(() => expect(tickOpsEntry).toHaveBeenCalledWith(
      expect.anything(), 'r1', 't1', expect.any(Object)));
  });

  it('shows a system-completed task as done by the system, with no button', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', auto: true, doneByName: 'System', label: 'Stock checked' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/system/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark stock checked done/i })).toBeNull();
  });

  // ADDITION beyond the brief's Step 2 listing (documented in task-7-report.md,
  // Step 7). The test above pairs `auto: true` with `status: 'done'`, so its
  // "no button" assertion is satisfied by the `isDone` branch alone — the
  // Step 7 bite test (drop the `auto` branch, keep the `isDone` one) proved
  // this stays green. This case isolates the actual rule ("no button for an
  // AUTO task, whether or not it has run yet") by using a still-*pending*
  // auto task, which only the `entry.auto` branch can suppress.
  it('gives a still-pending auto task no button either', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'pending', auto: true, label: 'Stock checked' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText('Stock checked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark stock checked done/i })).toBeNull();
  });

  it('names who completed a task and when', async () => {
    getOpsToday.mockResolvedValue(payload([
      entry({ status: 'done', doneByName: 'Ramesh', doneAt: '2026-08-12T04:30:00.000Z' }),
    ]));
    render(<OpsPage />);
    expect(await screen.findByText(/Ramesh/)).toBeInTheDocument();
  });

  it('tells you when there is nothing to do rather than showing a blank page', async () => {
    getOpsToday.mockResolvedValue({ date: '2026-08-12', runs: [] });
    render(<OpsPage />);
    expect(await screen.findByText(/no operations/i)).toBeInTheDocument();
  });

  it('surfaces a refusal from the server instead of failing silently', async () => {
    getOpsToday.mockResolvedValue(payload([entry({ proof: 'photo' })]));
    tickOpsEntry.mockRejectedValue({ response: { data: { error: 'This task needs a photo.' } } });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /mark opening photo done/i }));
    expect(await screen.findByText(/needs a photo/i)).toBeInTheDocument();
  });
});
