// PrintFailureBanner — the red bar that says a printer stopped printing.
//
// 2026-09-19: Jalaram's kitchen printer failed 159 KOTs over ~9 hours and
// nobody noticed. This pins: hidden (and no socket, no request) while the flag
// is off or for roles that cannot list; one bar per printer and kind; live
// print:failed / print:ok / print:resolved; Reprint in chunks of <=200 with a
// confirm step for big or old batches; the waiting / unconfirmed / stale
// wording; the /pos pill with "Hide for now"; and the 3-minute refetch.

import { render, screen, waitFor, act, fireEvent, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const getRef = { current: { jobs: [] } };
const targetsRef = { current: { targets: [] } };
const postImpl = { current: null };
const deleteImpl = { current: null };
vi.mock('../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn((url) => {
      if (url.includes('/print-jobs/targets')) return Promise.resolve({ data: targetsRef.current });
      return getRef.current instanceof Error ? Promise.reject(getRef.current) : Promise.resolve({ data: getRef.current });
    }),
    post: vi.fn((url, body) => postImpl.current(url, body)),
    delete: vi.fn((url) => deleteImpl.current(url)),
  },
}));

const userRef = { current: { restaurantId: 'r1', role: 'owner' } };
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: userRef.current }),
}));

function fakeSocket() {
  let handlers = {};
  return {
    on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
    off: (ev, fn) => { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit: (ev, p) => { (handlers[ev] || []).forEach((f) => f(p)); },
    reset: () => { handlers = {}; },
  };
}
const socket = fakeSocket();
const useSocketSpy = vi.fn(() => socket);
vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => useSocketSpy() }));

import axios from '../../api/axiosInstance.js';
import { RestaurantProvider } from '../../context/RestaurantContext.jsx';
import PrintFailureBanner, { humanPrintError, printerLabel, RETRY_CHUNK } from '../PrintFailureBanner.jsx';

const restaurant = (on = true) => ({ _id: 'r1', flags: { printFailureAlerts: on }, settings: { printerType: 'agent' } });

function renderBanner(on = true, props = {}) {
  return render(
    <RestaurantProvider restaurant={restaurant(on)}>
      <PrintFailureBanner {...props} />
    </RestaurantProvider>
  );
}

const MIN = 60 * 1000;
const ago = (ms) => new Date(Date.now() - ms).toISOString();
const OLD = '2026-09-19T01:32:00.000Z';

const failedJob = (id, printerKey = 'kot-kitchen', extra = {}) => ({
  jobId: id,
  printerKey,
  type: 'kot',
  label: `KOT ${id}`,
  error: 'LAN printer connection timeout',
  status: 'failed',
  reason: 'failed',
  createdAt: ago(MIN),
  ...extra,
});

/** Default POST: every ticket handled; a redirect comes back as the active list. */
const okPost = (url, body) => {
  if (url.endsWith('/retry')) return Promise.resolve({ data: { retried: body.jobIds.length, skipped: 0 } });
  if (url.endsWith('/reroute')) return Promise.resolve({ data: { rerouted: body.jobIds.length, skipped: 0 } });
  if (url.endsWith('/print-redirects')) {
    return Promise.resolve({ data: { redirects: [{ fromKey: body.fromKey, toKey: body.toKey, setAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3600e3).toISOString() }] } });
  }
  return Promise.resolve({ data: { dismissed: body.jobIds.length } });
};

beforeEach(() => {
  vi.clearAllMocks();
  socket.reset();
  getRef.current = { jobs: [] };
  targetsRef.current = { targets: [] };
  postImpl.current = okPost;
  deleteImpl.current = () => Promise.resolve({ data: { redirects: [], testTicket: true } });
  userRef.current = { restaurantId: 'r1', role: 'owner' };
  try { sessionStorage.clear(); } catch { /* ignore */ }
});

afterEach(() => { vi.useRealTimers(); });

describe('PrintFailureBanner — visibility', () => {
  it('renders nothing, opens no socket and fetches nothing while the flag is off', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    const { container } = renderBanner(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
    expect(axios.get).not.toHaveBeenCalled();
    expect(useSocketSpy).not.toHaveBeenCalled();
  });

  it('renders nothing for a role that cannot list print jobs (accountant)', async () => {
    userRef.current = { restaurantId: 'r1', role: 'accountant' };
    getRef.current = { jobs: [failedJob('j1')] };
    const { container } = renderBanner();
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
    expect(axios.get).not.toHaveBeenCalled();
    expect(useSocketSpy).not.toHaveBeenCalled();
  });

  it('a member the server refuses (403) sees nothing, even when live events arrive', async () => {
    userRef.current = { restaurantId: 'r1', role: 'custom' };
    getRef.current = Object.assign(new Error('403'), { response: { status: 403, data: { error: 'Forbidden' } } });
    const { container } = renderBanner();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    act(() => { socket.emit('print:failed', { jobId: 'x1', printerKey: 'bill', error: 'boom', reason: 'failed', at: new Date().toISOString() }); });
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
  });

  it('kitchen staff see the alert but get no Reprint/Dismiss (the server would refuse)', async () => {
    userRef.current = { restaurantId: 'r1', role: 'kitchen' };
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Reprint/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });
});

describe('PrintFailureBanner — bars and live events', () => {
  it('renders one bar per printer from the unresolved list', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2'), failedJob('j3', 'bill', { type: 'receipt' })] };
    renderBanner();
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
    expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/print-jobs/unresolved');
    expect(screen.getByText('Bill printer (bill)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprint 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument();
    expect(screen.getByText(/2 tickets failed since/)).toBeInTheDocument();
    expect(screen.getAllByText(/printer not reachable \(off, unplugged or off the network\)/).length).toBe(2);
  });

  it('a live print:failed joins the right printer\'s bar', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    renderBanner();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reprint 2' })).toBeInTheDocument());

    act(() => {
      socket.emit('print:failed', {
        jobId: 'j9', printerKey: 'kot-kitchen', type: 'kot', label: 'KOT 9',
        error: 'connect ECONNREFUSED 192.168.1.51:9100', reason: 'failed', at: new Date().toISOString(),
      });
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reprint 3' })).toBeInTheDocument());
    expect(screen.getByText(/another device is using the printer's network address \(192\.168\.1\.51\)/)).toBeInTheDocument();

    act(() => {
      socket.emit('print:failed', { jobId: 'j9', printerKey: 'kot-kitchen', type: 'kot', error: 'x', reason: 'failed', at: new Date().toISOString() });
    });
    expect(screen.getByRole('button', { name: 'Reprint 3' })).toBeInTheDocument();

    act(() => {
      socket.emit('print:failed', { jobId: 'k1', printerKey: 'area-ac-1', type: 'receipt', error: 'Bluetooth write failed', reason: 'failed', at: new Date().toISOString() });
    });
    await waitFor(() => expect(screen.getByText('ac-1 printer (area-ac-1)')).toBeInTheDocument());
    expect(screen.getByText(/printer connection dropped/)).toBeInTheDocument();
  });

  it('print:resolved from another till drops those tickets', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2'), failedJob('j3')] };
    renderBanner();
    await screen.findByRole('button', { name: 'Reprint 3' });
    act(() => { socket.emit('print:resolved', { jobIds: ['j1', 'j3'] }); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument());
    act(() => { socket.emit('print:resolved', { jobIds: ['j2'] }); });
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());
  });

  it('print:ok on a failing printer says it is printing again but keeps the failed tickets', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    renderBanner();
    await screen.findByRole('button', { name: 'Reprint 2' });
    act(() => { socket.emit('print:ok', { jobId: 'new1', printerKey: 'kot-kitchen', at: new Date(Date.now() + 1000).toISOString() }); });
    await waitFor(() => expect(screen.getByText(/printing again/i)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Reprint 2' })).toBeInTheDocument();
  });

  it('refetches the list when the socket reconnects', async () => {
    renderBanner();
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));
    getRef.current = { jobs: [failedJob('j1')] };
    act(() => { socket.emit('connect'); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument());
  });

  it('keeps the raw error on hover', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    const el = await screen.findByText(/printer not reachable/);
    expect(el.getAttribute('title')).toBe('LAN printer connection timeout');
  });
});

describe('PrintFailureBanner — waiting kinds', () => {
  it('no_agent reads as waiting on an offline agent, with no Reprint', async () => {
    getRef.current = {
      jobs: [
        { jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'No print agent connected', status: 'pending', reason: 'no_agent', createdAt: ago(5 * MIN) },
      ],
    };
    renderBanner();
    await waitFor(() => expect(screen.getByText(/Print agent offline/)).toBeInTheDocument());
    expect(screen.getByText(/1 ticket waiting to print/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reprint/ })).not.toBeInTheDocument();

    act(() => {
      socket.emit('print:failed', { jobId: 'p2', printerKey: 'bill', type: 'receipt', error: 'No print agent connected', reason: 'no_agent', at: new Date().toISOString() });
    });
    await waitFor(() => expect(screen.getByText(/2 tickets waiting to print/)).toBeInTheDocument());

    act(() => { socket.emit('print:ok', { jobId: 'p1', printerKey: 'bill', at: new Date().toISOString() }); });
    await waitFor(() => expect(screen.getByText(/1 ticket waiting to print/)).toBeInTheDocument());
  });

  it('unconfirmed (agent connected, no ack) never claims the agent is offline', async () => {
    getRef.current = {
      agentConnected: true,
      jobs: [{ jobId: 'u1', printerKey: 'kot', type: 'kot', label: 'KOT 1', error: 'Sent to the print agent, not confirmed', status: 'pending', reason: 'unconfirmed', createdAt: ago(5 * MIN) }],
    };
    renderBanner();
    await waitFor(() => expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument());
    expect(screen.queryByText(/Print agent offline/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reprint/ })).not.toBeInTheDocument();
  });

  it('stale (past the resend window) says it will NOT print automatically, and can be reprinted', async () => {
    getRef.current = {
      jobs: [
        { jobId: 's1', printerKey: 'kot', type: 'kot', label: 'KOT 1', error: 'x', status: 'pending', reason: 'stale', createdAt: ago(40 * MIN) },
        { jobId: 's2', printerKey: 'kot', type: 'kot', label: 'KOT 2', error: 'x', status: 'pending', reason: 'stale', createdAt: ago(35 * MIN) },
      ],
    };
    renderBanner();
    await waitFor(() => expect(screen.getByText(/will NOT print automatically — reprint once the agent is back/)).toBeInTheDocument());
    expect(screen.queryByText(/waiting to print/)).not.toBeInTheDocument();
    // Old tickets → confirm step first.
    fireEvent.click(screen.getByRole('button', { name: 'Reprint 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint all 2' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/retry', { jobIds: ['s1', 's2'] }));
  });
});

describe('PrintFailureBanner — reprint and dismiss', () => {
  it('a small fresh batch reprints in one tap, shows the count and clears the bar', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2'), failedJob('b1', 'bill')] };
    renderBanner();
    const btn = await screen.findByRole('button', { name: 'Reprint 2' });

    getRef.current = { jobs: [failedJob('b1', 'bill')] };
    fireEvent.click(btn);
    expect(btn).toBeDisabled();

    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/retry', { jobIds: ['j1', 'j2'] }));
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());
    expect(screen.getByText(/Sent 2 tickets to print/)).toBeInTheDocument();
    expect(screen.getByText('Bill printer (bill)')).toBeInTheDocument();
  });

  it('more than 5 tickets asks first, listing the time range and the ticket labels', async () => {
    getRef.current = { jobs: Array.from({ length: 6 }, (_, i) => failedJob(`j${i}`, 'kot-kitchen', { createdAt: ago((6 - i) * MIN) })) };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint 6' }));
    expect(axios.post).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/6 tickets from .+ to .+/)).toBeInTheDocument();
    for (let i = 0; i < 6; i += 1) expect(within(dialog).getByText(new RegExp(`KOT j${i}`))).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(axios.post).not.toHaveBeenCalled();
  });

  it('an old batch asks first; "Reprint last 15 min" sends only the recent tickets', async () => {
    getRef.current = {
      jobs: [
        failedJob('old1', 'kot-kitchen', { createdAt: OLD }),
        failedJob('old2', 'kot-kitchen', { createdAt: ago(60 * MIN) }),
        failedJob('new1', 'kot-kitchen', { createdAt: ago(5 * MIN) }),
      ],
    };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint 3' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Reprint last 15 min \(1\)/ }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/retry', { jobIds: ['new1'] }));
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it(`sends a big batch in sequential chunks of ${200} and adds up the results`, async () => {
    expect(RETRY_CHUNK).toBe(200);
    getRef.current = { jobs: Array.from({ length: 450 }, (_, i) => failedJob(`j${i}`, 'kot-kitchen', { createdAt: ago(20 * MIN) })) };
    let inFlight = 0;
    let maxInFlight = 0;
    postImpl.current = async (url, body) => {
      inFlight += 1; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return { data: { retried: body.jobIds.length - 1, skipped: 1 } };
    };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint 450' }));
    getRef.current = { jobs: [] };
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint all 450' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(3));
    const sizes = axios.post.mock.calls.map(([, body]) => body.jobIds.length);
    expect(sizes).toEqual([200, 200, 50]);
    expect(new Set(axios.post.mock.calls.flatMap(([, b]) => b.jobIds)).size).toBe(450);
    expect(maxInFlight).toBe(1);
    await waitFor(() => expect(screen.getByText(/Sent 447 tickets to print/)).toBeInTheDocument());
    expect(screen.getByText(/3 tickets had already been handled/)).toBeInTheDocument();
  });

  it('dismiss of a big batch is chunked too', async () => {
    getRef.current = { jobs: Array.from({ length: 250 }, (_, i) => failedJob(`j${i}`)) };
    renderBanner();
    getRef.current = { jobs: [] };
    fireEvent.click(await screen.findByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledTimes(2));
    expect(axios.post.mock.calls.map(([u, b]) => [u, b.jobIds.length]))
      .toEqual([['/restaurants/r1/print-jobs/dismiss', 200], ['/restaurants/r1/print-jobs/dismiss', 50]]);
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());
  });

  it('shows the server\'s refusal (409, not in agent mode) on the bar', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    postImpl.current = () => Promise.reject(Object.assign(new Error('409'), {
      response: { status: 409, data: { error: 'Reprint goes through the print agent, but this restaurant prints from the browser.' } },
    }));
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint 1' }));
    await waitFor(() => expect(screen.getByText(/this restaurant prints from the browser/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Reprint 1' })).toBeInTheDocument();
  });
});

describe('PrintFailureBanner — hide for now', () => {
  it('hides until a NEW failure arrives; a repeat of a known one stays hidden', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    const { container } = renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide for now' }));
    expect(axios.post).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());

    act(() => { socket.emit('print:failed', { jobId: 'j1', printerKey: 'kot-kitchen', error: 'again', reason: 'failed', at: new Date().toISOString() }); });
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).not.toMatch(/Kitchen printer/);

    act(() => { socket.emit('print:failed', { jobId: 'j2', printerKey: 'kot-kitchen', error: 'new', reason: 'failed', at: new Date().toISOString() }); });
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
  });
});

describe('PrintFailureBanner — hide remembers what it hid (id + kind)', () => {
  it('a hidden waiting ticket that turns stale or failed shows again', async () => {
    getRef.current = { jobs: [{ jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'x', status: 'pending', reason: 'no_agent', createdAt: ago(5 * MIN) }] };
    const { container } = renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide for now' }));
    await waitFor(() => expect(container.textContent).not.toMatch(/waiting to print/));

    // Same ticket, same kind again (a reconnect refetch): stays hidden.
    act(() => { socket.emit('connect'); });
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).not.toMatch(/Bill printer/);

    // Same ticket, now stale: shows again.
    getRef.current = { jobs: [{ jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'x', status: 'pending', reason: 'stale', createdAt: ago(45 * MIN) }] };
    act(() => { socket.emit('connect'); });
    await waitFor(() => expect(screen.getByText(/will NOT print automatically/)).toBeInTheDocument());
  });

  it('a hidden waiting ticket that the agent then fails shows again', async () => {
    getRef.current = { jobs: [{ jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'x', status: 'pending', reason: 'no_agent', createdAt: ago(5 * MIN) }] };
    const { container } = renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Hide for now' }));
    await waitFor(() => expect(container.textContent).not.toMatch(/waiting to print/));
    act(() => { socket.emit('print:failed', { jobId: 'p1', printerKey: 'bill', type: 'receipt', error: 'LAN printer connection timeout', reason: 'failed', createdAt: ago(5 * MIN), at: new Date().toISOString() }); });
    await waitFor(() => expect(screen.getByText(/is not printing/)).toBeInTheDocument());
  });
});

describe('PrintFailureBanner — live events use the queue time', () => {
  it('a ticket queued 25 min ago that fails now is old: confirm step, and not "last 15 min"', async () => {
    renderBanner();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    act(() => {
      socket.emit('print:failed', {
        jobId: 'r1', printerKey: 'kot', type: 'kot', label: 'KOT old', error: 'boom', reason: 'failed',
        createdAt: ago(25 * MIN), at: new Date().toISOString(),
      });
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Reprint 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: /Reprint last 15 min \(0\)/ })).toBeDisabled();
    expect(axios.post).not.toHaveBeenCalled();
  });
});

describe('PrintFailureBanner — floating pill (/pos)', () => {
  it('starts as a compact pill and expands on tap', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    renderBanner(true, { floating: true });
    const pill = await screen.findByRole('button', { name: /Printer problem/ });
    expect(pill).toHaveAttribute('aria-expanded', 'false');
    expect(pill.textContent).toMatch(/2 tickets/);
    expect(screen.queryByRole('button', { name: 'Reprint 2' })).not.toBeInTheDocument();
    fireEvent.click(pill);
    expect(await screen.findByRole('button', { name: 'Reprint 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Printer problem/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('an amber pill when tickets are only waiting', async () => {
    getRef.current = { jobs: [{ jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'x', status: 'pending', reason: 'no_agent', createdAt: ago(3 * MIN) }] };
    renderBanner(true, { floating: true });
    expect(await screen.findByRole('button', { name: /1 ticket waiting to print/ })).toBeInTheDocument();
  });

  it('Hide for now collapses it away until a new failure', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner(true, { floating: true });
    fireEvent.click(await screen.findByRole('button', { name: /Printer problem/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Hide for now' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Printer problem/ })).not.toBeInTheDocument());
    act(() => { socket.emit('print:failed', { jobId: 'j2', printerKey: 'bill', error: 'new', reason: 'failed', at: new Date().toISOString() }); });
    expect(await screen.findByRole('button', { name: /Printer problem/ })).toBeInTheDocument();
  });
});

describe('PrintFailureBanner — periodic refetch', () => {
  it('refetches every 3 minutes while a bar is showing and the page is visible', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    await screen.findByRole('button', { name: 'Reprint 1' });
    const calls = axios.get.mock.calls.length;

    const vis = vi.spyOn(document, 'visibilityState', 'get');
    vis.mockReturnValue('hidden');
    await act(async () => { vi.advanceTimersByTime(3 * MIN); });
    expect(axios.get.mock.calls.length).toBe(calls);

    vis.mockReturnValue('visible');
    getRef.current = { jobs: [] };
    await act(async () => { vi.advanceTimersByTime(3 * MIN); });
    expect(axios.get.mock.calls.length).toBe(calls + 1);
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());
    vis.mockRestore();
  });

  // A connected-but-hung agent raises no event, so its stuck tickets only
  // appear through the list — poll even when nothing is showing yet.
  it('polls every 3 minutes while the page is visible even when nothing is showing, never while hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBanner();
    await waitFor(() => expect(axios.get).toHaveBeenCalledTimes(1));
    const vis = vi.spyOn(document, 'visibilityState', 'get');
    vis.mockReturnValue('hidden');
    await act(async () => { vi.advanceTimersByTime(3 * MIN); });
    expect(axios.get).toHaveBeenCalledTimes(1);

    vis.mockReturnValue('visible');
    getRef.current = {
      agentConnected: true,
      jobs: [{ jobId: 'u1', printerKey: 'kot', type: 'kot', label: 'KOT 1', error: 'x', status: 'pending', reason: 'unconfirmed', createdAt: ago(5 * MIN) }],
    };
    await act(async () => { vi.advanceTimersByTime(3 * MIN); });
    expect(axios.get).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(screen.getByText(/not confirmed yet/)).toBeInTheDocument());
    vis.mockRestore();
  });
});

describe('humanPrintError', () => {
  it('maps the failures seen in the field to plain words', () => {
    expect(humanPrintError('LAN printer connection timeout')).toBe('printer not reachable (off, unplugged or off the network)');
    expect(humanPrintError('LAN printer connection timed out')).toBe('printer not reachable (off, unplugged or off the network)');
    expect(humanPrintError('connect ETIMEDOUT 192.168.1.40:9100')).toBe('printer not reachable (off, unplugged or off the network)');
    expect(humanPrintError('connect ECONNREFUSED 192.168.1.51:9100'))
      .toBe("another device is using the printer's network address (192.168.1.51) — the printer's IP has changed");
    expect(humanPrintError('Bluetooth device disconnected')).toBe('printer connection dropped');
    expect(humanPrintError('write EPIPE broken pipe')).toBe('printer connection dropped');
    expect(humanPrintError('Paper out')).toBe('Paper out');
    expect(humanPrintError('')).toBe('print error');
  });
});

describe('printerLabel', () => {
  it('names printers the way staff do, with the key in brackets', () => {
    expect(printerLabel('bill')).toBe('Bill printer (bill)');
    expect(printerLabel('kot')).toBe('Kitchen printer (kot)');
    expect(printerLabel('kot-kitchen')).toBe('Kitchen printer (kot-kitchen)');
    expect(printerLabel('kot-tandoor')).toBe('Tandoor printer (kot-tandoor)');
    expect(printerLabel('kot-bar')).toBe('Bar printer (kot-bar)');
    expect(printerLabel('Main Kitchen')).toBe('Main Kitchen printer (Main Kitchen)');
    expect(printerLabel('area-ac-1')).toBe('ac-1 printer (area-ac-1)');
    expect(printerLabel('bar')).toBe('bar printer (bar)');
  });
});

describe('PrintFailureBanner — floating pill does not block taps', () => {
  it('the wide wrapper ignores taps; only the pill and card take them', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner(true, { floating: true, className: 'absolute z-[35]' });
    const pill = await screen.findByRole('button', { name: /Printer problem/ });
    const wrap = pill.closest('[data-testid="print-failure-banner"]');
    expect(wrap.className).toMatch(/pointer-events-none/);
    expect(pill.className).toMatch(/pointer-events-auto/);
  });
});


// ── Round 3: send a dead printer's tickets to a working one ────────────────

const billTarget = { printerKey: 'bill', lastPrintedAt: new Date(Date.now() - 2 * 60 * 1000).toISOString() };
const redirectOf = (fromKey, toKey, extra = {}) => ({
  fromKey, toKey, setAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(), expiresAt: new Date(Date.now() + 3600e3).toISOString(), ...extra,
});

describe('PrintFailureBanner — send to another printer', () => {
  it('the picker lists only the printers the server says are working', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    await waitFor(() => expect(axios.get).toHaveBeenCalledWith('/restaurants/r1/print-jobs/targets', { params: { from: 'kot-kitchen' } }));
    const picker = await screen.findByRole('dialog', { name: /Send to another printer/ });
    expect(within(picker).getByRole('button', { name: /Bill printer \(bill\) — printed 2 min ago/ })).toBeInTheDocument();
    expect(within(picker).getAllByRole('button').filter((b) => /printer \(/.test(b.textContent))).toHaveLength(1);
    expect(within(picker).getByRole('checkbox', { name: /Also send new tickets for this printer there until it's fixed/ })).toBeChecked();
  });

  it('says so when no other printer is working', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    targetsRef.current = { targets: [] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    expect(await screen.findByText('No other printer is working right now')).toBeInTheDocument();
  });

  it('a small fresh batch: reroutes the ids to the chosen printer and sets the redirect (checked)', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    // What the server will list once the reroute is done (the banner reconciles).
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill')] };
    fireEvent.click(await screen.findByRole('button', { name: /Bill printer \(bill\)/ }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/reroute', { jobIds: ['j1', 'j2'], toKey: 'bill' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-redirects', { fromKey: 'kot-kitchen', toKey: 'bill' }));
    await waitFor(() => expect(screen.getByText(/Kitchen tickets \(kot-kitchen\) are going to the Bill printer \(bill\)/)).toBeInTheDocument());
    expect(screen.getByText(/Sent 2 tickets to Bill printer \(bill\)/)).toBeInTheDocument();
  });

  it('unchecked: reroutes the failed tickets only, no redirect', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Also send new tickets/ }));
    fireEvent.click(screen.getByRole('button', { name: /Bill printer \(bill\)/ }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/reroute', { jobIds: ['j1'], toKey: 'bill' }));
    await new Promise((r) => setTimeout(r, 30));
    expect(axios.post).not.toHaveBeenCalledWith('/restaurants/r1/print-redirects', expect.anything());
  });

  it('a big or old batch goes through the confirm step first, then reroutes in chunks', async () => {
    getRef.current = { jobs: Array.from({ length: 205 }, (_, i) => failedJob(`j${i}`, 'kot-kitchen', { createdAt: ago(30 * MIN) })) };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    fireEvent.click(await screen.findByRole('button', { name: /Bill printer \(bill\)/ }));
    const dialog = await screen.findByRole('dialog', { name: /Reprint tickets for/ });
    expect(axios.post).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('checkbox', { name: /Also send new tickets/ })).toBeChecked();
    fireEvent.click(within(dialog).getByRole('button', { name: /Send all 205 to Bill printer \(bill\)/ }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-redirects', { fromKey: 'kot-kitchen', toKey: 'bill' }));
    const reroutes = axios.post.mock.calls.filter(([u]) => u.endsWith('/reroute'));
    expect(reroutes.map(([, b]) => b.jobIds.length)).toEqual([200, 5]);
    expect(reroutes.every(([, b]) => b.toKey === 'bill')).toBe(true);
  });

  it('list-only staff (kitchen) get no Send button', async () => {
    userRef.current = { restaurantId: 'r1', role: 'kitchen' };
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    await screen.findByText('Kitchen printer (kot-kitchen)');
    expect(screen.queryByRole('button', { name: 'Send to another printer' })).not.toBeInTheDocument();
  });
});

describe('PrintFailureBanner — active reroutes', () => {
  it('an amber bar per active reroute, from /unresolved; expired ones are not shown', async () => {
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill'), redirectOf('kot-bar', 'bill', { expiresAt: new Date(Date.now() - 1000).toISOString() })] };
    renderBanner();
    expect(await screen.findByText(/Kitchen tickets \(kot-kitchen\) are going to the Bill printer \(bill\) — since .+, until end of day\./)).toBeInTheDocument();
    expect(screen.queryByText(/kot-bar/)).not.toBeInTheDocument();
  });

  it('follows print:redirect_changed live', async () => {
    renderBanner();
    await waitFor(() => expect(axios.get).toHaveBeenCalled());
    act(() => { socket.emit('print:redirect_changed', { redirects: [redirectOf('kot', 'bill')] }); });
    expect(await screen.findByText(/Kitchen tickets \(kot\) are going to the Bill printer/)).toBeInTheDocument();
    act(() => { socket.emit('print:redirect_changed', { redirects: [] }); });
    await waitFor(() => expect(screen.queryByText(/are going to the/)).not.toBeInTheDocument());
  });

  it('Stop rerouting clears it and says a test ticket was sent', async () => {
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill')] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Stop rerouting' }));
    await waitFor(() => expect(axios.delete).toHaveBeenCalledWith('/restaurants/r1/print-redirects/kot-kitchen'));
    await waitFor(() => expect(screen.queryByText(/are going to the/)).not.toBeInTheDocument());
    expect(screen.getByText(/A test ticket was sent to the Kitchen printer \(kot-kitchen\)/)).toBeInTheDocument();
  });

  it('list-only staff see the reroute but get no Stop', async () => {
    userRef.current = { restaurantId: 'r1', role: 'kitchen' };
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill')] };
    renderBanner();
    await screen.findByText(/are going to the Bill printer/);
    expect(screen.queryByRole('button', { name: 'Stop rerouting' })).not.toBeInTheDocument();
  });

  it('on /pos a reroute alone shows as an amber pill', async () => {
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill')] };
    renderBanner(true, { floating: true });
    const pill = await screen.findByRole('button', { name: /Rerouting 1 printer/ });
    fireEvent.click(pill);
    expect(await screen.findByText(/are going to the Bill printer/)).toBeInTheDocument();
  });

  it('flag off: nothing, even with reroutes on the restaurant', async () => {
    getRef.current = { jobs: [], redirects: [redirectOf('kot-kitchen', 'bill')] };
    const { container } = renderBanner(false);
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
    expect(axios.get).not.toHaveBeenCalled();
  });
});

describe('PrintFailureBanner — round 4 picker', () => {
  it('a connected printer with no recent ticket is offered, labelled untested', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    targetsRef.current = { targets: [{ printerKey: 'kot-bar', lastPrintedAt: null, untested: true }] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    expect(await screen.findByRole('button', { name: /Bar printer \(kot-bar\) — no ticket in the last 30 min \(untested\)/ })).toBeInTheDocument();
  });

  it('rerouting the bill printer warns that bills and receipts will print there too', async () => {
    getRef.current = { jobs: [failedJob('b1', 'bill', { type: 'receipt' })] };
    targetsRef.current = { targets: [{ printerKey: 'kot', lastPrintedAt: new Date().toISOString(), untested: false }] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    expect(await screen.findByText(/Bills and receipts will print there too/)).toBeInTheDocument();
  });

  it('no bill warning for a kitchen printer', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    await screen.findByRole('button', { name: /Bill printer \(bill\)/ });
    expect(screen.queryByText(/Bills and receipts will print there too/)).not.toBeInTheDocument();
  });
});

describe('PrintFailureBanner — round 5', () => {
  it('rerouting a service-area printer warns that that area\'s bills will print there too (N5)', async () => {
    getRef.current = { jobs: [failedJob('a1', 'area-hall-2', { type: 'receipt' })] };
    targetsRef.current = { targets: [billTarget] };
    renderBanner();
    fireEvent.click(await screen.findByRole('button', { name: 'Send to another printer' }));
    expect(await screen.findByText(/Bills and receipts for this area will print there too/)).toBeInTheDocument();
  });
});
