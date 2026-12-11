import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Gating of the incentive tabs on the outlet Ops page: flag + role decide which
// of People / Decisions / Rules exist, and what each is allowed to do.
vi.mock('../../../api/ops.js', () => ({
  getOpsToday: vi.fn(), tickOpsEntry: vi.fn(), undoOpsEntry: vi.fn(), uploadOpsPhoto: vi.fn(),
  listOpsProcesses: vi.fn(), createOpsProcess: vi.fn(), updateOpsProcess: vi.fn(), deleteOpsProcess: vi.fn(),
  getOpsReport: vi.fn(), listOpsAwards: vi.fn(), createOpsAward: vi.fn(),
  listOpsTasks: vi.fn(), createOpsTask: vi.fn(), updateOpsTask: vi.fn(), submitOpsTask: vi.fn(), reviewOpsTask: vi.fn(),
  listOpsTaskTemplates: vi.fn(), saveOpsTaskTemplate: vi.fn(), deleteOpsTaskTemplate: vi.fn(),
}));
vi.mock('../../../api/staff.js', () => ({ listStaffNames: vi.fn() }));
vi.mock('../../../components/ops/PeopleReport.jsx', () => ({ default: () => <div data-testid="people-panel" /> }));
vi.mock('../../../components/ops/RuleBuilder.jsx', () => ({
  default: ({ canWrite }) => <div data-testid="rules-panel" data-write={String(canWrite)} />,
}));
vi.mock('../../../components/ops/CaseList.jsx', () => ({
  default: ({ canReverse }) => <div data-testid="decisions-panel" data-reverse={String(canReverse)} />,
}));

const { setMockUser, setMockRestaurant, getMockUser, getMockRestaurant } = vi.hoisted(() => {
  let user = { restaurantId: 'rest1', role: 'owner' };
  let restaurant = { flags: { opsIncentives: true } };
  return {
    getMockUser: () => user, setMockUser: (u) => { user = u; },
    getMockRestaurant: () => restaurant, setMockRestaurant: (r) => { restaurant = r; },
  };
});
vi.mock('../../../store/authStore.js', () => ({ useAuthStore: (sel) => sel({ user: getMockUser() }) }));
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => getMockRestaurant() }));

import { getOpsToday, listOpsProcesses, listOpsTasks, listOpsAwards, listOpsTaskTemplates, getOpsReport } from '../../../api/ops.js';
import { listStaffNames } from '../../../api/staff.js';
import OpsPage from '../OpsPage.jsx';

const tab = (name) => screen.queryByRole('button', { name });

beforeEach(() => {
  vi.clearAllMocks();
  getOpsToday.mockResolvedValue({ date: '2026-10-23', runs: [] });
  listOpsProcesses.mockResolvedValue({ processes: [] });
  listOpsTasks.mockResolvedValue({ tasks: [] });
  listOpsAwards.mockResolvedValue({ awards: [] });
  listOpsTaskTemplates.mockResolvedValue({ templates: [] });
  getOpsReport.mockResolvedValue({ totals: {}, people: [], tasks: [], trend: [], photos: [], unclaimed: [] });
  listStaffNames.mockResolvedValue({ data: [] });
});

describe('OpsPage incentive tabs', () => {
  it('flag off: none of People, Decisions, Rules', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'owner' });
    setMockRestaurant({ flags: { opsIncentives: false } });
    render(<OpsPage />);
    await screen.findByRole('button', { name: /^tasks/i });
    expect(tab(/^people/i)).toBeNull();
    expect(tab(/^decisions/i)).toBeNull();
    expect(tab(/^rules/i)).toBeNull();
  });

  it('flag on, cashier: none', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'cashier' });
    setMockRestaurant({ flags: { opsIncentives: true } });
    render(<OpsPage />);
    await screen.findByRole('button', { name: /^tasks/i });
    expect(tab(/^people/i)).toBeNull();
    expect(tab(/^decisions/i)).toBeNull();
    expect(tab(/^rules/i)).toBeNull();
  });

  it('flag on, manager: People and Decisions, no rule editing, no reverse', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'manager' });
    setMockRestaurant({ flags: { opsIncentives: true } });
    const user = userEvent.setup();
    render(<OpsPage />);
    expect(await screen.findByRole('button', { name: /^people/i })).toBeInTheDocument();
    expect(tab(/^rules/i)).toBeNull();
    await user.click(screen.getByRole('button', { name: /^decisions/i }));
    expect(screen.getByTestId('decisions-panel')).toHaveAttribute('data-reverse', 'false');
  });

  it('flag on, owner: all three, and the owner can write rules and reverse', async () => {
    setMockUser({ restaurantId: 'rest1', role: 'owner' });
    setMockRestaurant({ flags: { opsIncentives: true } });
    const user = userEvent.setup();
    render(<OpsPage />);
    await user.click(await screen.findByRole('button', { name: /^people/i }));
    expect(screen.getByTestId('people-panel')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^decisions/i }));
    expect(screen.getByTestId('decisions-panel')).toHaveAttribute('data-reverse', 'true');
    await user.click(screen.getByRole('button', { name: /^rules/i }));
    expect(screen.getByTestId('rules-panel')).toHaveAttribute('data-write', 'true');
  });
});
