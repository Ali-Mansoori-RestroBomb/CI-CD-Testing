/**
 * The devices list has to answer one question an owner cannot otherwise ask:
 * "if the power goes now, does my till keep working?"
 *
 * Until this row existed, a hub with NO dashboard bundle looked identical to a healthy
 * one — connected, seen seconds ago, right version. Jalaram's was in exactly that state
 * for weeks: every signal green, and during an outage it could serve nothing at all.
 *
 * So these tests are about the WARNING being specific. "Not ready" alone would send
 * someone to the wrong place; naming the missing half is the whole value.
 */
import { render, screen, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getAgentStatus = vi.hoisted(() => vi.fn());
vi.mock('../../../api/printAgent.js', () => ({
  getAgentStatus: (...a) => getAgentStatus(...a),
  revokeAgent: vi.fn(),
  updateAgent: vi.fn(),
}));

import PairedDevicesList from '../PairedDevicesList.jsx';

/** One designated hub, healthy unless a test says otherwise. */
const hub = (over = {}) => ({
  agentId: 'hub-1',
  deviceLabel: 'Counter PC',
  platform: 'windows',
  version: '1.4.0',
  printerKeys: ['bill', 'kot'],
  lanAddresses: ['192.168.1.200'],
  lastSeenAt: new Date().toISOString(),
  connected: true,
  isHub: true,
  bundleVersion: 'bundle-1',
  snapshotVersion: 'snap-1',
  undrainedOps: 0,
  hubReady: true,
  ...over,
});

const show = async (agents) => {
  getAgentStatus.mockResolvedValue({
    agents, anyConnected: true, totalAgents: agents.length,
    hub: { enabled: true, agentId: 'hub-1', ready: agents.some((a) => a.hubReady) },
  });
  render(<PairedDevicesList onPairClick={() => {}} stations={[]} />);
  await waitFor(() => expect(screen.getByText(/Counter PC|Till printer/)).toBeInTheDocument());
};

beforeEach(() => vi.clearAllMocks());

describe('offline-hub readiness on the devices list', () => {
  it('says the hub is ready when it holds both the dashboard and the shop data', async () => {
    await show([hub()]);
    expect(await screen.findByText(/Offline hub ready/i)).toBeInTheDocument();
  });

  it('names the MISSING DASHBOARD — the exact state that hid at Jalaram for weeks', async () => {
    // Connected, fresh snapshot, right version... and no page to serve.
    await show([hub({ bundleVersion: null, hubReady: false })]);

    expect(await screen.findByText(/NOT ready/i)).toBeInTheDocument();
    expect(screen.getByText(/has not downloaded the dashboard/i)).toBeInTheDocument();
    // And it must not still be claiming to be fine.
    expect(screen.queryByText(/Offline hub ready/i)).not.toBeInTheDocument();
  });

  it('names missing shop data distinctly from a missing dashboard', async () => {
    await show([hub({ snapshotVersion: null, hubReady: false })]);
    expect(await screen.findByText(/no menu\/table\/staff data/i)).toBeInTheDocument();
  });

  it('says the device is offline rather than blaming its disk', async () => {
    await show([hub({ connected: false, hubReady: false })]);
    expect(await screen.findByText(/this device is offline/i)).toBeInTheDocument();
  });

  it('shows nothing at all for a plain print agent — no false alarms', async () => {
    // A till printer holds no bundle and is not meant to. Warning about it would
    // train everyone to ignore the row that matters.
    await show([{
      agentId: 'plain-1', deviceLabel: 'Till printer', platform: 'android',
      version: '1.0.0', printerKeys: ['bill'], lanAddresses: [],
      lastSeenAt: new Date().toISOString(), connected: true,
      isHub: false, bundleVersion: null, snapshotVersion: null,
      undrainedOps: 0, hubReady: null,
    }]);

    expect(screen.queryByText(/Offline hub/i)).not.toBeInTheDocument();
  });

  it('warns when orders are still stranded on the counter PC', async () => {
    // Undrained ops are a shift's takings sitting on one machine. The owner is the
    // only person who can act on that, and they never saw it.
    await show([hub({ undrainedOps: 7 })]);
    expect(await screen.findByText(/7 orders still held on this machine/i)).toBeInTheDocument();
  });

  it('does not pluralise a single stranded order', async () => {
    await show([hub({ undrainedOps: 1 })]);
    expect(await screen.findByText(/1 order still held/i)).toBeInTheDocument();
  });
});
