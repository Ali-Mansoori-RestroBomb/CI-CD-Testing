import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi, test, expect, beforeEach } from 'vitest';

vi.mock('../../background/api', () => ({ claimPairing: vi.fn() }));
vi.mock('../useAgentId', () => ({ getOrCreateAgentId: vi.fn().mockResolvedValue('agent-1') }));
import { claimPairing } from '../../background/api';
import PairScreen from '../PairScreen';

beforeEach(() => { (claimPairing as ReturnType<typeof vi.fn>).mockReset(); });

test('submitting a code calls claimPairing and onPaired on success', async () => {
  (claimPairing as ReturnType<typeof vi.fn>).mockResolvedValue({ token: 'tok', serverUrl: 'https://api.x' });
  const onPaired = vi.fn();
  render(<PairScreen defaultServerUrl="https://api.x" onPaired={onPaired} />);
  await userEvent.type(screen.getByLabelText(/pairing code/i), 'ABC-DEF');
  await userEvent.click(screen.getByRole('button', { name: /pair/i }));
  await waitFor(() => expect(onPaired).toHaveBeenCalledWith({ token: 'tok', serverUrl: 'https://api.x', agentId: 'agent-1' }));
});

test('shows an error when the code is invalid', async () => {
  (claimPairing as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('AGENT_PAIRING_INVALID'));
  render(<PairScreen defaultServerUrl="https://api.x" onPaired={() => {}} />);
  await userEvent.type(screen.getByLabelText(/pairing code/i), 'WRONGX');
  await userEvent.click(screen.getByRole('button', { name: /pair/i }));
  await waitFor(() => expect(screen.getByText(/invalid|expired/i)).toBeInTheDocument());
});
