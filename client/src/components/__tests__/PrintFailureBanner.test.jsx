// PrintFailureBanner — the red bar that says a printer stopped printing.
//
// 2026-09-19: Jalaram's kitchen printer failed 159 KOTs over ~9 hours and
// nobody noticed. This pins: hidden (and no socket, no request) while the flag
// is off; one bar per printer from the unresolved list; live print:failed
// merges into the right bar; Reprint posts that printer's ids and clears them;
// no_agent reads as "waiting", not "failed"; errors read as plain words.

import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const getRef = { current: { jobs: [] } };
const postRef = { current: { retried: 0, skipped: 0 } };
vi.mock('../../api/axiosInstance.js', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: getRef.current })),
    post: vi.fn(() => Promise.resolve({ data: postRef.current })),
  },
}));

const userRef = { current: { restaurantId: 'r1', role: 'owner' } };
vi.mock('../../store/authStore.js', () => ({
  useAuthStore: (sel) => sel({ user: userRef.current }),
}));

function fakeSocket() {
  const handlers = {};
  return {
    on: (ev, fn) => { (handlers[ev] = handlers[ev] || []).push(fn); },
    off: (ev, fn) => { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    emit: (ev, p) => { (handlers[ev] || []).forEach((f) => f(p)); },
  };
}
const socket = fakeSocket();
const useSocketSpy = vi.fn(() => socket);
vi.mock('../../hooks/useSocket.js', () => ({ useSocket: () => useSocketSpy() }));

import axios from '../../api/axiosInstance.js';
import { RestaurantProvider } from '../../context/RestaurantContext.jsx';
import PrintFailureBanner, { humanPrintError, printerLabel } from '../PrintFailureBanner.jsx';

const restaurant = (on = true) => ({ _id: 'r1', flags: { printFailureAlerts: on }, settings: { printerType: 'agent' } });

function renderBanner(on = true) {
  return render(
    <RestaurantProvider restaurant={restaurant(on)}>
      <PrintFailureBanner />
    </RestaurantProvider>
  );
}

const failedJob = (id, printerKey = 'kot-kitchen', extra = {}) => ({
  jobId: id,
  printerKey,
  type: 'kot',
  label: `KOT ${id}`,
  error: 'LAN printer connection timeout',
  status: 'failed',
  reason: 'failed',
  createdAt: '2026-09-19T01:32:00.000Z',
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  getRef.current = { jobs: [] };
  postRef.current = { retried: 0, skipped: 0 };
  userRef.current = { restaurantId: 'r1', role: 'owner' };
});

describe('PrintFailureBanner', () => {
  it('renders nothing, opens no socket and fetches nothing while the flag is off', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    const { container } = renderBanner(false);
    await new Promise((r) => setTimeout(r, 50));
    expect(container).toBeEmptyDOMElement();
    expect(axios.get).not.toHaveBeenCalled();
    expect(useSocketSpy).not.toHaveBeenCalled();
  });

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
        error: 'connect ECONNREFUSED 192.168.1.51:9100', reason: 'failed', at: '2026-09-19T02:00:00.000Z',
      });
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Reprint 3' })).toBeInTheDocument());
    // Last error is the newest one.
    expect(screen.getByText(/another device is using the printer's network address \(192\.168\.1\.51\)/)).toBeInTheDocument();

    // Same job twice (e.g. reconnect replay) does not double count.
    act(() => {
      socket.emit('print:failed', { jobId: 'j9', printerKey: 'kot-kitchen', type: 'kot', error: 'x', reason: 'failed', at: '2026-09-19T02:00:01.000Z' });
    });
    expect(screen.getByRole('button', { name: 'Reprint 3' })).toBeInTheDocument();

    // A new printer gets its own bar.
    act(() => {
      socket.emit('print:failed', { jobId: 'k1', printerKey: 'area-ac-1', type: 'receipt', error: 'Bluetooth write failed', reason: 'failed', at: '2026-09-19T02:01:00.000Z' });
    });
    await waitFor(() => expect(screen.getByText('ac-1 printer (area-ac-1)')).toBeInTheDocument());
    expect(screen.getByText(/printer connection dropped/)).toBeInTheDocument();
  });

  it('Reprint posts that printer\'s ids, shows the count and clears the bar', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2'), failedJob('b1', 'bill')] };
    postRef.current = { retried: 2, skipped: 0 };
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

  it('Dismiss posts that printer\'s ids and clears the bar', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    postRef.current = { dismissed: 1 };
    renderBanner();
    const btn = await screen.findByRole('button', { name: 'Dismiss' });
    getRef.current = { jobs: [] };
    fireEvent.click(btn);
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('/restaurants/r1/print-jobs/dismiss', { jobIds: ['j1'] }));
    await waitFor(() => expect(screen.queryByText('Kitchen printer (kot-kitchen)')).not.toBeInTheDocument());
  });

  it('no_agent reads as waiting, with no Reprint', async () => {
    getRef.current = {
      jobs: [
        { jobId: 'p1', printerKey: 'bill', type: 'receipt', label: 'Bill 1', error: 'No print agent connected', status: 'pending', reason: 'no_agent', createdAt: '2026-09-19T01:00:00.000Z' },
      ],
    };
    renderBanner();
    await waitFor(() => expect(screen.getByText(/Print agent offline/)).toBeInTheDocument());
    expect(screen.getByText(/1 ticket waiting to print/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Reprint/ })).not.toBeInTheDocument();

    act(() => {
      socket.emit('print:failed', { jobId: 'p2', printerKey: 'bill', type: 'receipt', error: 'No print agent connected', reason: 'no_agent', at: '2026-09-19T01:05:00.000Z' });
    });
    await waitFor(() => expect(screen.getByText(/2 tickets waiting to print/)).toBeInTheDocument());

    // The agent came back and printed one of them.
    act(() => { socket.emit('print:ok', { jobId: 'p1', printerKey: 'bill', at: '2026-09-19T01:06:00.000Z' }); });
    await waitFor(() => expect(screen.getByText(/1 ticket waiting to print/)).toBeInTheDocument());
  });

  it('print:ok on a failing printer says it is printing again but keeps the failed tickets', async () => {
    getRef.current = { jobs: [failedJob('j1'), failedJob('j2')] };
    renderBanner();
    await screen.findByRole('button', { name: 'Reprint 2' });
    act(() => { socket.emit('print:ok', { jobId: 'new1', printerKey: 'kot-kitchen', at: new Date().toISOString() }); });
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

  it('kitchen staff see the alert but get no Reprint/Dismiss (the server would refuse)', async () => {
    userRef.current = { restaurantId: 'r1', role: 'kitchen' };
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    await waitFor(() => expect(screen.getByText('Kitchen printer (kot-kitchen)')).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Reprint/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });

  it('keeps the raw error on hover', async () => {
    getRef.current = { jobs: [failedJob('j1')] };
    renderBanner();
    const el = await screen.findByText(/printer not reachable/);
    expect(el.getAttribute('title')).toBe('LAN printer connection timeout');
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
    expect(printerLabel('kot-tandoor')).toBe('Kitchen printer (kot-tandoor)');
    expect(printerLabel('area-ac-1')).toBe('ac-1 printer (area-ac-1)');
    expect(printerLabel('bar')).toBe('bar printer (bar)');
  });
});
