import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { withSession } from './helpers.jsx';

const { api, cam } = vi.hoisted(() => ({
  api: { opsToday: vi.fn(), opsScore: vi.fn(), ops: { tick: vi.fn(), submit: vi.fn(), uploadPhoto: vi.fn() } },
  cam: { props: null },
}));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api }));
vi.mock('../../kiosk/SelfieCapture', () => ({ default: (p) => { cam.props = p; return <div data-testid="camera" />; } }));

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

  test('photo proof opens the REAR camera', async () => {
    api.opsToday.mockResolvedValue({ date: 'd', checklist: [{ runId: 'r', taskId: 't', label: 'Shelf', category: 'x', dueBy: '', requiresPhoto: true, requiresNote: false, done: false, photoUrls: [] }], tasks: [] });
    render(withSession(<MyOpsPage />));
    await userEvent.click(await screen.findByRole('button', { name: /take photo/i }));
    expect(await screen.findByTestId('camera')).toBeInTheDocument();
    expect(cam.props.facingMode).toBe('environment');
  });

  test('ticks go through the staff-app wrapper', async () => {
    api.ops.tick.mockResolvedValue({});
    render(withSession(<MyOpsPage />));
    await userEvent.click(await screen.findByRole('button', { name: 'Mark done' }));
    expect(api.ops.tick).toHaveBeenCalledWith('r', 't', {});
  });
});
