import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

vi.mock('../../../api/ops.js', () => ({ listOpsAwards: vi.fn() }));
vi.mock('../../../api/staff.js', () => ({ listTransferTargets: vi.fn().mockResolvedValue({ data: [] }) }));
vi.mock('../../../api/axiosInstance.js', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: [] }), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));
const { getMockRestaurant } = vi.hoisted(() => {
  let r = { flags: { ops: true }, plan: { tier: 'growth', isActive: true } };
  return { getMockRestaurant: () => r, setMockRestaurant: (x) => { r = x; } };
});
vi.mock('../../../context/RestaurantContext.jsx', () => ({ useRestaurant: () => getMockRestaurant() }));
vi.mock('../../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: { restaurantId: 'r1', role: 'owner' } }),
}));

import { listOpsAwards } from '../../../api/ops.js';
import axios from '../../../api/axiosInstance.js';
import StaffPage from '../StaffPage.jsx';

const staff = [
  { _id: 's1', name: 'Rajesh Kumar', role: 'kitchen', isActive: true },
  { _id: 's2', name: 'Priya Sharma', role: 'manager', isActive: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  axios.get.mockResolvedValue({ data: staff });
  listOpsAwards.mockResolvedValue({ awards: [] });
});

describe('StaffPage — awards on the record', () => {
  it('marks the person who holds one, and only them', async () => {
    listOpsAwards.mockResolvedValue({ awards: [
      { _id: 'w1', staffId: 's1', staffName: 'Rajesh Kumar', periodFrom: '2026-07-01', periodTo: '2026-07-31', reason: 'Best month' },
    ] });
    render(<StaffPage />);
    // Two staff, one award — the other row must stay bare.
    await waitFor(() => expect(screen.getAllByTestId('staff-awards')).toHaveLength(1));
    expect(screen.getByTestId('staff-awards')).toHaveTextContent(/awarded/i);
  });

  it('counts more than one', async () => {
    listOpsAwards.mockResolvedValue({ awards: [
      { _id: 'w1', staffId: 's1', periodFrom: '2026-07-01', periodTo: '2026-07-31' },
      { _id: 'w2', staffId: 's1', periodFrom: '2026-08-01', periodTo: '2026-08-31' },
    ] });
    render(<StaffPage />);
    await waitFor(() => expect(screen.getByTestId('staff-awards')).toHaveTextContent('×2'));
  });

  it('never claims the employee was told', async () => {
    listOpsAwards.mockResolvedValue({ awards: [
      { _id: 'w1', staffId: 's1', periodFrom: '2026-07-01', periodTo: '2026-07-31' },
    ] });
    const { container } = render(<StaffPage />);
    await waitFor(() => expect(screen.getByTestId('staff-awards')).toBeInTheDocument());
    expect(container.textContent).not.toMatch(/notified|informed|told them/i);
  });

  it('does not ask for awards at all when the store has no Operations', async () => {
    // The route 404s without flags.ops; a failed request on every visit to
    // Team would be noise for the 51 stores that do not use the feature.
    const ctx = await import('../../../context/RestaurantContext.jsx');
    vi.spyOn(ctx, 'useRestaurant').mockReturnValue({ flags: {}, plan: { tier: 'growth', isActive: true } });
    render(<StaffPage />);
    // The page renders each name twice (table row + mobile card), so match all
    // rather than assuming one.
    await waitFor(() => expect(screen.getAllByText('Rajesh Kumar').length).toBeGreaterThan(0));
    expect(listOpsAwards).not.toHaveBeenCalled();
    expect(screen.queryByTestId('staff-awards')).not.toBeInTheDocument();
  });
});
