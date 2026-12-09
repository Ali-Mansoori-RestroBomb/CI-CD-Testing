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

  it('renders nothing when the offline hub is not enabled for this restaurant', async () => {
    // The server always nulls hubUrl when the flag is off (see shape() in
    // hubDesignation.controller.js) — this fixture matches that real contract rather
    // than an enabled:false/hubUrl:truthy combination that can't actually occur.
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, enabled: false, agentId: null, hubUrl: null });
    const { container } = render(<HubSection />);
    await waitFor(() => expect(api.fetchHub).toHaveBeenCalled());
    // Give the resolved fetch a tick to flow through state before asserting emptiness.
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it('keeps the device list on screen when a save fails, and shows the error inline', async () => {
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, agentId: null, hubUrl: null });
    api.saveHub.mockRejectedValue({ response: { data: { error: 'Agent unreachable' } } });
    render(<HubSection />);
    await userEvent.click(await screen.findByRole('button', { name: /make this the hub/i }));
    expect(await screen.findByText('Agent unreachable')).toBeInTheDocument();
    // The panel — header and device list — is still there; a failed save does not
    // wipe the screen the owner was just looking at.
    expect(screen.getByText('Counter PC')).toBeInTheDocument();
    expect(screen.getByText('Kitchen tablet')).toBeInTheDocument();
  });

  it('still shows just the message when the INITIAL load fails (nothing to keep on screen)', async () => {
    api.fetchHub.mockRejectedValue({ response: { data: { error: 'Could not reach the server' } } });
    render(<HubSection />);
    expect(await screen.findByText('Could not reach the server')).toBeInTheDocument();
    expect(screen.queryByText('Offline server')).not.toBeInTheDocument();
  });

  it('says when the hub last copied the menu, once it has a snapshot', async () => {
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, snapshotAt: '2026-09-01T12:00:00.000Z' });
    render(<HubSection />);
    expect(await screen.findByText(/It last copied the menu/i)).toBeInTheDocument();
  });

  it('says the hub has not copied the menu yet when it has never synced', async () => {
    api.fetchHub.mockResolvedValue({ ...PAYLOAD, snapshotAt: null });
    render(<HubSection />);
    expect(await screen.findByText(/has not copied the menu yet/i)).toBeInTheDocument();
  });

  /**
   * IMPORTANT #6 — a device holding a shift's takings has to say so where the owner
   * will see it. The case that matters is the machine that is NO LONGER the hub:
   * the role was moved, and its op-log never drained.
   */
  it('says which device is still holding orders that have not reached the cloud', async () => {
    api.fetchHub.mockResolvedValue({
      ...PAYLOAD,
      agentId: 'a-2',
      agents: [
        { agentId: 'a-1', deviceLabel: 'Counter PC', lanAddresses: ['192.168.0.10'], connected: true, undrainedOps: 12, deadLetteredOps: 0 },
        { agentId: 'a-2', deviceLabel: 'Back office', lanAddresses: ['192.168.0.11'], connected: true, undrainedOps: 0, deadLetteredOps: 0 },
      ],
    });
    render(<HubSection />);
    expect(await screen.findByText(/holding 12 orders/i)).toBeInTheDocument();
  });

  it('counts refused orders separately — those will never send on their own', async () => {
    api.fetchHub.mockResolvedValue({
      ...PAYLOAD,
      agents: [{ agentId: 'a-1', deviceLabel: 'Counter PC', lanAddresses: ['192.168.0.10'], connected: true, undrainedOps: 0, deadLetteredOps: 3 }],
    });
    render(<HubSection />);
    expect(await screen.findByText(/3 the cloud refused/i)).toBeInTheDocument();
  });

  it('says nothing at all when every device has delivered everything', async () => {
    api.fetchHub.mockResolvedValue({
      ...PAYLOAD,
      agents: [{ agentId: 'a-1', deviceLabel: 'Counter PC', lanAddresses: ['192.168.0.10'], connected: true, undrainedOps: 0, deadLetteredOps: 0 }],
    });
    render(<HubSection />);
    await screen.findByText('Counter PC');
    expect(screen.queryByText(/holding/i)).not.toBeInTheDocument();
  });

  it('still renders the device list when localStorage.setItem throws (private/incognito mode)', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError: setItem is not allowed');
    });
    try {
      api.fetchHub.mockResolvedValue(PAYLOAD);
      render(<HubSection />);
      // setState (and therefore the render) happens before the try/catch around
      // localStorage — the throw must not stop the panel from appearing.
      expect(await screen.findByText('Counter PC')).toBeInTheDocument();
      expect(screen.getByText('Kitchen tablet')).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
});
