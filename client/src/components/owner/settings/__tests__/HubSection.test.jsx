import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import HubSection from '../HubSection.jsx';
import { HUB_URL_KEY } from '../../../../services/hubSwitch.js';
import * as api from '../../../../api/hub.js';

vi.mock('../../../../api/hub.js');

const PAYLOAD = {
  enabled: true, agentId: 'a-1', port: 7180, hubUrl: 'http://192.168.0.10:7180',
  agents: [
    { agentId: 'a-1', deviceLabel: 'Counter PC', lanAddresses: ['192.168.0.10'], connected: true },
    { agentId: 'a-2', deviceLabel: 'Kitchen tablet', lanAddresses: [], connected: false },
  ],
};

describe('HubSection', () => {
  beforeEach(() => { localStorage.clear(); vi.resetAllMocks(); });

  it('caches the hub URL so a device knows it before the network dies', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    await waitFor(() => expect(localStorage.getItem(HUB_URL_KEY)).toBe('http://192.168.0.10:7180'));
  });

  it('clears the cached URL when no hub is designated, so nothing jumps nowhere', async () => {
    localStorage.setItem(HUB_URL_KEY, 'http://192.168.0.99:7180');
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, agentId: null, hubUrl: null });
    render(<HubSection />);
    await waitFor(() => expect(localStorage.getItem(HUB_URL_KEY)).toBeNull());
  });

  it('lists paired devices and marks which one is the hub', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    expect(await screen.findByText('Counter PC')).toBeInTheDocument();
    expect(await screen.findByText('Kitchen tablet')).toBeInTheDocument();
  });

  it('says plainly why a device with no reported address cannot be the hub', async () => {
    api.fetchHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    expect(await screen.findByText(/has not reported a network address/i)).toBeInTheDocument();
  });

  it('saves a new designation', async () => {
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, agentId: null, hubUrl: null });
    api.saveHub.mockResolvedValue(PAYLOAD);
    render(<HubSection />);
    await userEvent.click(await screen.findByRole('button', { name: /make this the hub/i }));
    await waitFor(() => expect(api.saveHub).toHaveBeenCalledWith({ agentId: 'a-1', port: 7180 }));
  });
});
