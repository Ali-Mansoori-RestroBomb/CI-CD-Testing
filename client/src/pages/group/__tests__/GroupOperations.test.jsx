import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../../api/group.js', () => ({
  listGroupTasks: vi.fn(),
  createGroupTask: vi.fn(),
  getGroupMe: vi.fn(),
}));

import { listGroupTasks, getGroupMe } from '../../../api/group.js';
import GroupOperations from '../GroupOperations.jsx';

// Four branches, four tasks, two healthy branches, one failure — deliberately
// not all the same number, so a count assertion cannot pass by coincidence.
const payload = {
  date: '2026-08-16',
  totalTasks: 4,
  branches: [
    { restaurantId: 'a', name: 'Bhayandar', error: null, notEnabled: false, tasks: [
      { _id: '1', title: 'Fryer', status: 'submitted' },
      { _id: '2', title: 'Signage', status: 'open' },
      { _id: '3', title: 'Fridge', status: 'accepted' },
    ] },
    { restaurantId: 'b', name: 'Mira Road', error: 'connection reset', notEnabled: false, tasks: [] },
    { restaurantId: 'c', name: 'Kandivali', error: null, notEnabled: true, tasks: [] },
    { restaurantId: 'd', name: 'Borivali', error: null, notEnabled: false, tasks: [
      { _id: '4', title: 'Deep clean', status: 'flagged' },
    ] },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  listGroupTasks.mockResolvedValue(payload);
  getGroupMe.mockResolvedValue({ branches: payload.branches.map((b) => ({ restaurantId: b.restaurantId, name: b.name })) });
});

describe('GroupOperations', () => {
  it('lists every branch, including the one that failed and the one not using ops', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText('Bhayandar')).toBeInTheDocument();
    expect(screen.getByText('Mira Road')).toBeInTheDocument();
    expect(screen.getByText('Kandivali')).toBeInTheDocument();
    expect(screen.getByText('Borivali')).toBeInTheDocument();
  });

  it('says a branch could not be read, rather than showing it as having no work', async () => {
    // A failed branch rendered as an empty one looks compliant, which is the
    // worst possible failure for a screen whose job is spotting the outlet
    // that is not keeping up.
    render(<GroupOperations />);
    expect(await screen.findByText(/could not be read/i)).toBeInTheDocument();
  });

  it('says a branch is not using Operations, rather than showing it as behind', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText(/not using operations/i)).toBeInTheDocument();
  });

  it('shows a healthy branch its task titles', async () => {
    render(<GroupOperations />);
    expect(await screen.findByText('Fryer')).toBeInTheDocument();
    expect(screen.getByText('Deep clean')).toBeInTheDocument();
  });

  it('surfaces a whole-page failure instead of rendering an empty chain', async () => {
    listGroupTasks.mockRejectedValue({ response: { data: { error: 'Group not found' } } });
    render(<GroupOperations />);
    expect(await screen.findByText(/group not found/i)).toBeInTheDocument();
  });
});
