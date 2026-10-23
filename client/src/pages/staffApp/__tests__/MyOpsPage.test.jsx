import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { withSession } from './helpers.jsx';

const { api } = vi.hoisted(() => ({ api: { opsToday: vi.fn(), opsScore: vi.fn() } }));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api, loadSession: () => ({ restaurantId: 'r1' }) }));
vi.mock('../../../api/ops.js', () => ({ tickOpsEntry: vi.fn(), uploadOpsPhoto: vi.fn(), submitOpsTask: vi.fn() }));

import MyOpsPage from '../MyOpsPage.jsx';

beforeEach(() => {
  vi.resetAllMocks();
  api.opsScore.mockResolvedValue({ done: 20, late: 2, missed: 1, sentBack: 0, rate: 96 });
  api.opsToday.mockResolvedValue({
    date: '2026-10-23',
    checklist: [{ runId: 'r', taskId: 't', label: 'Wipe counters', category: 'opening', dueBy: '10:00', requiresPhoto: false, requiresNote: false, done: false, photoUrls: [] }],
    tasks: [{ _id: 'k1', title: 'Clean the fryer', details: '', dueTime: '15:00', status: 'flagged', proof: 'note', flagReason: 'Photo was blurry', history: [] }],
  });
});

describe('MyOpsPage', () => {
  test('lists checklist and tasks, with the send-back reason and the score', async () => {
    render(withSession(<MyOpsPage />));
    expect(await screen.findByText('Wipe counters')).toBeInTheDocument();
    expect(screen.getByText('Clean the fryer')).toBeInTheDocument();
    expect(screen.getByText(/Photo was blurry/)).toBeInTheDocument();
    expect(screen.getByText(/96%/)).toBeInTheDocument();
  });
});
