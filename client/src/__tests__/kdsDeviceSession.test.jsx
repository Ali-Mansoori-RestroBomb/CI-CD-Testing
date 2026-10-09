/**
 * A paired kitchen screen is a session with no user.
 *
 * The dashboard's auth is cookie-based end to end: axios sends cookies, the guard
 * gates on a `user` from `/auth/me`, the layout fetches `/restaurants/me`, and the
 * socket spends a JWT from `/auth/socket-token`. None of that exists on an Android
 * TV bolted to a kitchen wall — it carries a long-lived device token instead.
 *
 * These tests hold two things at once:
 *
 *  1. the device path works — Bearer token on the wire, past the guard, onto the
 *     board, socket connected, screen kept awake;
 *  2. a logged-in human is untouched — same requests, same guard decisions, same
 *     socket auth, same 401 handling. The device path is a BRANCH, and the branch
 *     is only ever taken when there is no user at all.
 *
 * Nothing about axios is mocked here: the real instance runs its real interceptor
 * chain against a stub transport, so what the assertions see is what would go on
 * the wire.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, waitFor, renderHook } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('socket.io-client', () => ({
  io: vi.fn(() => ({
    on: vi.fn(), off: vi.fn(), emit: vi.fn(), disconnect: vi.fn(), connected: false,
  })),
}));

import { io } from 'socket.io-client';
import axiosInstance from '../api/axiosInstance.js';
import { useAuthStore } from '../store/authStore.js';
import { useConnectionStore } from '../store/connectionStore.js';
import {
  KDS_DEVICE_TOKEN_KEY,
  captureKdsDeviceToken,
  clearKdsDeviceToken,
  loggedOutLandingPath,
} from '../utils/kdsDeviceToken.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import KdsDeviceLayout from '../layouts/KdsDeviceLayout.jsx';
import OwnerRoot from '../layouts/OwnerRoot.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';
import { boardTracker, takeLostPresses } from '../pages/kitchen/unified/kdsHealth.js';

const DEVICE_TOKEN = 'kds-device-token-abc';
const HUMAN = { id: 'u1', role: 'owner', restaurantId: 'r-9', email: 'o@x.com' };

const BOOTSTRAP = {
  _id: 'r-9',
  name: 'Test Kitchen',
  segment: 'cafe',
  settings: { kitchen: { mode: 'kds', railModeEnabled: false, cafeMode: false, stations: [] } },
};

let requests;      // every config that reached the transport
let reply;         // (config) => { status, data } — per-test transport behaviour
let originalAdapter;
// The store is a module singleton: a test that swaps `logout` for a spy would
// leave the spy in place for every test after it.
const realLogout = useAuthStore.getState().logout;

function unauthorized(config) {
  const err = new Error('Request failed with status code 401');
  err.config = config;
  err.response = { status: 401, data: { error: 'This screen is not paired' }, config, headers: {} };
  return err;
}

beforeEach(() => {
  requests = [];
  reply = () => ({ status: 200, data: {} });
  originalAdapter = axiosInstance.defaults.adapter;
  axiosInstance.defaults.adapter = async (config) => {
    requests.push(config);
    const res = reply(config);
    if (res instanceof Error) throw res;
    return { status: res.status ?? 200, statusText: 'OK', data: res.data, headers: {}, config };
  };
  localStorage.clear();
  clearKdsDeviceToken(); // also drops the module's memo of the stored token
  useAuthStore.setState({ user: null, logout: realLogout });
  io.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  axiosInstance.defaults.adapter = originalAdapter;
  localStorage.clear();
  clearKdsDeviceToken();
  useAuthStore.setState({ user: null });
  vi.restoreAllMocks();
});

/**
 * Pair this browser the way a TV does — through the real capture path, off the
 * `#kdsToken=` fragment the TWA opens the board with. Poking localStorage
 * directly would leave the module's memo saying "read, and there isn't one"
 * (`clearKdsDeviceToken` in beforeEach sets it, deliberately, so a revoked token
 * can never be resurrected out of a storage that refused to delete it).
 */
const pairScreen = () => captureKdsDeviceToken({
  location: { pathname: '/kitchen', search: '', hash: `#kdsToken=${DEVICE_TOKEN}` },
  storage: localStorage,
  history: { replaceState() {} },
});
const storedToken = () => localStorage.getItem(KDS_DEVICE_TOKEN_KEY);
const logIn = (user = HUMAN) => useAuthStore.setState({ user });
const urls = () => requests.map((c) => c.url);
const authHeaderFor = (url) =>
  requests.find((c) => c.url === url)?.headers?.Authorization ?? null;

// ───────────────────────────────────────────────────────────── what goes on the wire

describe('the device token on the wire', () => {
  it('rides as a Bearer header when a screen is paired and nobody is logged in', async () => {
    pairScreen();

    await axiosInstance.get('/restaurants/r-9/orders');

    expect(authHeaderFor('/restaurants/r-9/orders')).toBe(`Bearer ${DEVICE_TOKEN}`);
  });

  it('is not attached when no screen is paired', async () => {
    await axiosInstance.get('/restaurants/r-9/orders');

    expect(authHeaderFor('/restaurants/r-9/orders')).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────── a 401 on each path

describe('a 401', () => {
  /**
   * A device token is refused by every route outside the eight-route allowlist, so
   * a 401 on the device path is ambiguous unless it came from the bootstrap. It
   * must therefore do nothing beyond handing the error back: no logout, no
   * redirect, and above all no assumption that the screen was revoked. See the
   * layout test that drives the real case — a normal kitchen action on a
   * non-allowlisted route must not blank the board.
   */
  it('does not send a kitchen wall to /login, and does not log anyone out', async () => {
    pairScreen();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(logout).not.toHaveBeenCalled();
    expect(storedToken()).toBe(DEVICE_TOKEN); // not a revoke — the screen is still paired
  });

  /**
   * Every TV boot runs `restoreSession()`, which probes `/auth/me` — a route no
   * device may call, so it 401s every single time.
   */
  it('from the boot probe for a staff session changes nothing', async () => {
    pairScreen();
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/auth/me')).rejects.toBeTruthy();

    expect(storedToken()).toBe(DEVICE_TOKEN);
  });

  it('still logs a human out, exactly as before', async () => {
    logIn();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(logout).toHaveBeenCalledTimes(1);
  });
});

/**
 * One home for "where does a browser with no session belong". Three guards ask it
 * — ProtectedOwner, FullScreenPos and GroupLayout — and the last two were copies
 * of the first that had drifted.
 */
describe('loggedOutLandingPath', () => {
  it('sends a paired screen to the board', () => {
    pairScreen();
    expect(loggedOutLandingPath(null)).toBe('/kitchen');
  });

  it('sends everyone else to the login page', () => {
    expect(loggedOutLandingPath(null)).toBe('/login');
  });

  it('sends a logged-in human to the login page even with a stray device token', () => {
    pairScreen();
    expect(loggedOutLandingPath(HUMAN)).toBe('/login');
  });
});

/**
 * The one rule that keeps this a branch: a staff session always wins.
 *
 * `captureKdsDeviceToken` already refuses to write the key anywhere but /kitchen,
 * so a staff browser should never hold one. These say what happens if one gets
 * there anyway — nothing. Without them, a phished
 * `app.restrobomb.com/kitchen?kdsToken=<attacker-value>` opened by a staff member
 * could quietly downgrade their browser onto a session the attacker controls.
 */
describe('a stray device token never downgrades a human', () => {
  it('leaves their requests cookie-only', async () => {
    pairScreen();
    logIn();

    await axiosInstance.get('/restaurants/r-9/orders');

    expect(authHeaderFor('/restaurants/r-9/orders')).toBeNull();
  });

  it('leaves their 401 handling alone — still a logout', async () => {
    pairScreen();
    logIn();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('leaves them on the page they asked for', () => {
    pairScreen();
    logIn();

    guarded('/dashboard');

    expect(screen.getByText('protected:/dashboard')).toBeInTheDocument();
  });

  it('still mints them a socket JWT', async () => {
    pairScreen();
    logIn();
    reply = (config) =>
      config.url === '/auth/socket-token'
        ? { status: 200, data: { token: 'jwt-for-a-human' } }
        : { status: 200, data: {} };

    renderHook(() => useSocket());

    await waitFor(() => expect(io).toHaveBeenCalled());
    expect(io.mock.calls[0][1]).toEqual({ auth: { token: 'jwt-for-a-human' } });
  });

  it('and logging out drops it, so their next visit is the login page', async () => {
    pairScreen();
    logIn();

    await useAuthStore.getState().logout();

    expect(localStorage.getItem(KDS_DEVICE_TOKEN_KEY)).toBeNull();
    guarded('/dashboard');
    expect(screen.getByText('login page')).toBeInTheDocument();
  });

  it('still gives them the dashboard shell', async () => {
    pairScreen();
    logIn();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/" element={<OwnerRoot />}>
            <Route path="dashboard" element={<div>dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(urls()).toContain('/restaurants/me'));
    expect(urls()).not.toContain('/kds/bootstrap');
  });
});

// ────────────────────────────────────────────────────────────────────── the guard

function Where() {
  const { pathname } = useLocation();
  return <div>protected:{pathname}</div>;
}

function guarded(initialPath) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/login" element={<div>login page</div>} />
        <Route path="*" element={<ProtectedOwner><Where /></ProtectedOwner>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('ProtectedOwner', () => {
  it('admits a paired screen to the board', () => {
    pairScreen();

    guarded('/kitchen');

    expect(screen.getByText('protected:/kitchen')).toBeInTheDocument();
  });

  // The eight-route allowlist exists so a TV lifted from a kitchen is not a way
  // into the books. The browser half has to agree with it.
  it.each([
    '/dashboard', '/settings', '/settings/billing', '/cash-register', '/reports/sales',
    '/menu', '/orders', '/staff', '/expenses', '/inventory', '/',
  ])('bounces a paired screen off %s back to the board', (path) => {
    pairScreen();

    guarded(path);

    expect(screen.getByText('protected:/kitchen')).toBeInTheDocument();
    expect(screen.queryByText(`protected:${path}`)).not.toBeInTheDocument();
  });

  it('still sends a browser with no session at all to /login', () => {
    guarded('/kitchen');

    expect(screen.getByText('login page')).toBeInTheDocument();
  });

  it('leaves a logged-in human exactly where they are', () => {
    logIn();

    guarded('/dashboard');

    expect(screen.getByText('protected:/dashboard')).toBeInTheDocument();
  });

  it('still sends a group owner to the group console', () => {
    logIn({ id: 'g1', role: 'group_owner' });

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/group" element={<div>group console</div>} />
          <Route path="*" element={<ProtectedOwner><Where /></ProtectedOwner>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('group console')).toBeInTheDocument();
  });
});

// ────────────────────────────────────────────────────────────────────── the socket

describe('useSocket', () => {
  it('connects a screen with its device token, without asking for a socket token', async () => {
    pairScreen();

    renderHook(() => useSocket());

    await waitFor(() => expect(io).toHaveBeenCalled());
    expect(io.mock.calls[0][1]).toEqual({ auth: { kdsToken: DEVICE_TOKEN } });
    expect(urls()).not.toContain('/auth/socket-token');
  });

  it('still mints a JWT for a human and connects with that', async () => {
    logIn();
    reply = (config) =>
      config.url === '/auth/socket-token'
        ? { status: 200, data: { token: 'jwt-for-a-human' } }
        : { status: 200, data: {} };

    renderHook(() => useSocket());

    await waitFor(() => expect(io).toHaveBeenCalled());
    expect(urls()).toContain('/auth/socket-token');
    expect(io.mock.calls[0][1]).toEqual({ auth: { token: 'jwt-for-a-human' } });
  });

  it('connects nothing when there is neither a user nor a paired screen', async () => {
    renderHook(() => useSocket());

    await new Promise((r) => setTimeout(r, 20));
    expect(io).not.toHaveBeenCalled();
    expect(urls()).toEqual([]);
  });
});

// ──────────────────────────────────────────────────────────── the board's own shell

function ShowsRestaurant() {
  const restaurant = useRestaurant();
  return <div>board:{restaurant?.name ? `${restaurant.name}/${restaurant.settings?.kitchen?.mode}` : 'none'}</div>;
}

function renderDeviceLayout(initialPath = '/kitchen') {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/" element={<KdsDeviceLayout />}>
          <Route path="kitchen" element={<ShowsRestaurant />} />
        </Route>
        <Route path="/login" element={<div>login page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('KdsDeviceLayout', () => {
  it('bootstraps from the KDS-scoped route, never from /restaurants/me', async () => {
    pairScreen();
    reply = (config) =>
      config.url === '/kds/bootstrap'
        ? { status: 200, data: BOOTSTRAP }
        : { status: 200, data: {} };

    renderDeviceLayout();

    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
    expect(urls()).toContain('/kds/bootstrap');
    expect(urls()).not.toContain('/restaurants/me');
  });

  it('keeps the screen awake — a board that sleeps mid-service is the whole point', async () => {
    pairScreen();
    const request = vi.fn(() => Promise.resolve({ addEventListener() {}, release() {} }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });

    renderDeviceLayout();

    await waitFor(() => expect(request).toHaveBeenCalledWith('screen'));
  });

  it('shows the offline overlay when the browser goes offline and hides it when back', async () => {
    pairScreen();
    // /health answers like the real server, so the connection store's own ping
    // (fired on 'online') brings it back online.
    reply = (config) => {
      if (config.url === '/kds/bootstrap') return { status: 200, data: BOOTSTRAP };
      if (config.url === '/health') return { status: 200, data: { server: 'restrobomb' } };
      return { status: 200, data: {} };
    };

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());

    try {
      act(() => { window.dispatchEvent(new Event('offline')); });
      expect(await screen.findByText('Offline — reconnecting')).toBeInTheDocument();
      act(() => { window.dispatchEvent(new Event('online')); });
      await waitFor(() => expect(screen.queryByText('Offline — reconnecting')).toBeNull());
    } finally {
      // The module-level connection store also listens for 'offline' and would make
      // every later test's requests fail fast.
      useConnectionStore.setState({ online: true });
    }
  });

  it('the overlay is a status band that never blocks a tap, and does not claim taps will not save', async () => {
    pairScreen();
    reply = (config) => (config.url === '/kds/bootstrap' ? { status: 200, data: BOOTSTRAP } : { status: 200, data: {} });
    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
    try {
      act(() => { window.dispatchEvent(new Event('offline')); });
      const band = (await screen.findByText('Offline — reconnecting')).closest('[role="status"]');
      expect(band.className).toContain('pointer-events-none');
      expect(band.className).not.toContain('inset-0');
      expect(band.textContent).not.toMatch(/will not save/i);
    } finally {
      useConnectionStore.setState({ online: true });
    }
  });

  it('window offline schedules an early bootstrap read instead of waiting for the 60 s cycle', async () => {
    pairScreen();
    reply = (config) => (config.url === '/kds/bootstrap' ? { status: 200, data: BOOTSTRAP } : { status: 200, data: {} });
    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
    // Counted at the request interceptor, not the transport: while the connection
    // store is offline the app's own interceptor fails the read fast, and that
    // attempt is exactly the early read being asserted. (Interceptors run
    // last-registered first, so this one sees every attempt.)
    let attempts = 0;
    const id = axiosInstance.interceptors.request.use((config) => {
      if (config.url === '/kds/bootstrap') attempts += 1;
      return config;
    });
    try {
      act(() => { window.dispatchEvent(new Event('offline')); });
      expect(await screen.findByText('Offline — reconnecting')).toBeInTheDocument();
      await waitFor(() => expect(attempts).toBeGreaterThan(0), { timeout: 2000 });
    } finally {
      axiosInstance.interceptors.request.eject(id);
      useConnectionStore.setState({ online: true });
    }
  });

  it('one bootstrap read with no response shows no overlay; two in a row do; a success clears it', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    useConnectionStore.setState({ online: true });
    pairScreen();
    let reachable = true;
    reply = (config) => {
      if (config.url === '/health') return { status: 200, data: { server: 'restrobomb' } };
      if (config.url !== '/kds/bootstrap') return { status: 200, data: {} };
      if (!reachable) { const e = new Error('Network Error'); e.config = config; return e; }
      return { status: 200, data: BOOTSTRAP };
    };

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());

    reachable = false;
    await vi.advanceTimersByTimeAsync(61_000); // the next poll fails, once
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText('Offline — reconnecting')).toBeNull();

    await vi.advanceTimersByTimeAsync(5_500); // the retry, ~5 s later, fails too
    expect(await screen.findByText('Offline — reconnecting')).toBeInTheDocument();
    expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument(); // the board stays

    reachable = true;
    await vi.advanceTimersByTimeAsync(5_500);
    await waitFor(() => expect(screen.queryByText('Offline — reconnecting')).toBeNull());
  });

  it('sends lost presses by reason, only the non-zero ones', async () => {
    pairScreen();
    reply = (config) => (config.url === '/kds/bootstrap' ? { status: 200, data: BOOTSTRAP } : { status: 200, data: {} });
    takeLostPresses();
    boardTracker.down('a', 0, 0, 0);
    boardTracker.down('b', 0, 0, 1); // a: replaced
    boardTracker.cancel('b', 2);     // b: cancel
    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
    const first = requests.find((c) => c.url === '/kds/bootstrap');
    expect(first.params).toEqual({ lostReplaced: 1, lostCancel: 1 });
  });

  it('pings the TV shell even while the first bootstrap has not landed', async () => {
    pairScreen();
    const alive = vi.fn();
    window.RbKds = { alive };
    reply = (config) => {
      if (config.url !== '/kds/bootstrap') return { status: 200, data: {} };
      const e = new Error('Network Error'); e.config = config; return e;
    };
    try {
      renderDeviceLayout();
      await waitFor(() => expect(alive).toHaveBeenCalled());
      expect(screen.queryByText(/^board:/)).not.toBeInTheDocument();
    } finally {
      delete window.RbKds;
    }
  });

  /**
   * Revoking drops the screen's live socket immediately, and the board only
   * re-fetches orders when a socket event arrives — so with no poll an idle,
   * revoked screen would sit there showing last night's tickets indefinitely.
   */
  it('re-reads its own bootstrap on a clock, so a change lands without a reload', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pairScreen();
    let mode = 'kds';
    reply = (config) => (config.url === '/kds/bootstrap'
      ? { status: 200, data: { ...BOOTSTRAP, settings: { kitchen: { ...BOOTSTRAP.settings.kitchen, mode } } } }
      : { status: 200, data: {} });

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());

    mode = 'kot_only'; // the owner switches this outlet to printed tickets
    await vi.advanceTimersByTimeAsync(61_000);

    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kot_only')).toBeInTheDocument());
  });

  it('says the screen was removed instead of retrying a revoked token forever', async () => {
    pairScreen();
    reply = (config) => unauthorized(config);

    renderDeviceLayout();

    await waitFor(() => expect(screen.getByText(/screen was removed/i)).toBeInTheDocument());
    expect(screen.queryByText(/^board:/)).not.toBeInTheDocument();
  });

  /**
   * A dead credential left in storage would keep this browser on the device path
   * across reloads — so a revoked TV would come back to this panel forever, and a
   * staff browser that somehow held the token would never see /login again.
   */
  it('drops the stored token when the bootstrap says it is no longer paired', async () => {
    pairScreen();
    reply = (config) => unauthorized(config);

    renderDeviceLayout();

    await waitFor(() => expect(screen.getByText(/screen was removed/i)).toBeInTheDocument());
    expect(storedToken()).toBeNull();
  });

  it('stops polling once the screen is removed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pairScreen();
    let paired = true;
    reply = (config) => {
      if (config.url !== '/kds/bootstrap') return { status: 200, data: {} };
      return paired ? { status: 200, data: BOOTSTRAP } : unauthorized(config);
    };

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());

    paired = false; // the owner revokes this screen from Settings
    await vi.advanceTimersByTimeAsync(61_000);
    await waitFor(() => expect(screen.getByText(/screen was removed/i)).toBeInTheDocument());

    const after = urls().length;
    await vi.advanceTimersByTimeAsync(5 * 61_000);
    expect(urls().length).toBe(after);
  });

  /**
   * The regression this whole fork exists to prevent. `assign-rider` is
   * `requireOrdersTableMap` and deliberately NOT in the eight-route allowlist, so a
   * device gets 401 — a normal kitchen action, not a revoke. Reading it as one
   * would blank the board permanently, recoverable only by walking to the TV.
   */
  it('leaves the board alone when a non-allowlisted route 401s', async () => {
    pairScreen();
    reply = (config) => (config.url === '/kds/bootstrap' ? { status: 200, data: BOOTSTRAP } : { status: 200, data: {} });

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());

    reply = (config) => unauthorized(config);
    await expect(
      axiosInstance.patch('/restaurants/r-9/orders/o-1/assign-rider', { riderId: 'r1' }),
    ).rejects.toBeTruthy();

    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument();
    expect(screen.queryByText(/screen was removed/i)).not.toBeInTheDocument();
    expect(storedToken()).toBe(DEVICE_TOKEN);
  });

  /**
   * A TV routinely boots before the wifi. Releasing the board on a failed first
   * read would mount KitchenDisplay with no restaurant, and kitchenDisplayEnabled
   * (null) is true — so a printed-tickets outlet would flash the live board on
   * every cold boot.
   */
  it('holds the loader when the first read fails, rather than showing an empty board', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pairScreen();
    let reachable = false;
    reply = (config) => {
      if (config.url !== '/kds/bootstrap') return { status: 200, data: {} };
      if (!reachable) { const e = new Error('Network Error'); e.config = config; return e; }
      return { status: 200, data: BOOTSTRAP };
    };

    renderDeviceLayout();

    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByText(/^board:/)).not.toBeInTheDocument();

    reachable = true; // the wifi comes up
    await vi.advanceTimersByTimeAsync(16_000);
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
  });
});

// ──────────────────────────────────────────────────────── which layout gets picked

describe('the root layout', () => {
  it('gives a paired screen the board shell', async () => {
    pairScreen();
    reply = (config) =>
      config.url === '/kds/bootstrap'
        ? { status: 200, data: BOOTSTRAP }
        : { status: 200, data: {} };

    render(
      <MemoryRouter initialEntries={['/kitchen']}>
        <Routes>
          <Route path="/" element={<OwnerRoot />}>
            <Route path="kitchen" element={<ShowsRestaurant />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(urls()).toContain('/kds/bootstrap'));
    expect(urls()).not.toContain('/restaurants/me');
  });

  it('gives a logged-in human the dashboard layout, unchanged', async () => {
    logIn();

    render(
      <MemoryRouter initialEntries={['/dashboard']}>
        <Routes>
          <Route path="/" element={<OwnerRoot />}>
            <Route path="dashboard" element={<div>dashboard</div>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );

    await waitFor(() => expect(urls()).toContain('/restaurants/me'));
    expect(urls()).not.toContain('/kds/bootstrap');
  });
});
