import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../../api/printAgent.js', () => ({ getAgentStatus: vi.fn() }));
import { getAgentStatus } from '../../../api/printAgent.js';
import AgentStatusPill from '../AgentStatusPill.jsx';

describe('AgentStatusPill polling', () => {
  afterEach(() => { vi.useRealTimers(); getAgentStatus.mockReset(); });

  it('stops polling after a 403 — the role can never see printers', async () => {
    vi.useFakeTimers();
    getAgentStatus.mockRejectedValue({ response: { status: 403 } });
    render(<MemoryRouter><AgentStatusPill printerType="agent" /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(95_000); });
    expect(getAgentStatus).toHaveBeenCalledTimes(1);
  });

  it('keeps polling every 30s after other failures (network blips)', async () => {
    vi.useFakeTimers();
    getAgentStatus.mockRejectedValue(new Error('network'));
    render(<MemoryRouter><AgentStatusPill printerType="agent" /></MemoryRouter>);
    await act(async () => { await vi.advanceTimersByTimeAsync(65_000); });
    expect(getAgentStatus).toHaveBeenCalledTimes(3);
  });
});
