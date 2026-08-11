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
import {
  KDS_DEVICE_TOKEN_KEY,
  KDS_DEVICE_REMOVED_EVENT,
} from '../utils/kdsDeviceToken.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import KdsDeviceLayout from '../layouts/KdsDeviceLayout.jsx';
import OwnerRoot from '../layouts/OwnerRoot.jsx';
import { useSocket } from '../hooks/useSocket.js';
import { useRestaurant } from '../context/RestaurantContext.jsx';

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
let removedEvents;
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
  removedEvents = 0;
  window.addEventListener(KDS_DEVICE_REMOVED_EVENT, countRemoved);
  reply = () => ({ status: 200, data: {} });
  originalAdapter = axiosInstance.defaults.adapter;
  axiosInstance.defaults.adapter = async (config) => {
    requests.push(config);
    const res = reply(config);
    if (res instanceof Error) throw res;
    return { status: res.status ?? 200, statusText: 'OK', data: res.data, headers: {}, config };
  };
  localStorage.clear();
  useAuthStore.setState({ user: null, logout: realLogout });
  io.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  window.removeEventListener(KDS_DEVICE_REMOVED_EVENT, countRemoved);
  axiosInstance.defaults.adapter = originalAdapter;
  localStorage.clear();
  useAuthStore.setState({ user: null });
  vi.restoreAllMocks();
});

function countRemoved() { removedEvents += 1; }

const pairScreen = () => localStorage.setItem(KDS_DEVICE_TOKEN_KEY, DEVICE_TOKEN);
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
  it('says the screen was removed — it does not send a kitchen wall to /login', async () => {
    pairScreen();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(removedEvents).toBe(1);
    expect(logout).not.toHaveBeenCalled();
  });

  /**
   * Every TV boot runs `restoreSession()`, which probes `/auth/me` — a route no
   * device may call, so it 401s every single time. If that read as a revoke, a
   * screen would announce itself removed the moment it started up.
   */
  it('from the boot probe for a staff session is not a removed screen', async () => {
    pairScreen();
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/auth/me')).rejects.toBeTruthy();

    expect(removedEvents).toBe(0);
  });

  it('still logs a human out, exactly as before', async () => {
    logIn();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(logout).toHaveBeenCalledTimes(1);
    expect(removedEvents).toBe(0);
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

  it('leaves their 401 handling alone — still a logout, not a removed screen', async () => {
    pairScreen();
    logIn();
    const logout = vi.fn();
    useAuthStore.setState({ logout });
    reply = (config) => unauthorized(config);

    await expect(axiosInstance.get('/restaurants/r-9/orders')).rejects.toBeTruthy();

    expect(logout).toHaveBeenCalledTimes(1);
    expect(removedEvents).toBe(0);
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

  it('stops polling the moment the screen is removed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    pairScreen();
    reply = (config) => (config.url === '/kds/bootstrap' ? { status: 200, data: BOOTSTRAP } : { status: 200, data: {} });

    renderDeviceLayout();
    await waitFor(() => expect(screen.getByText('board:Test Kitchen/kds')).toBeInTheDocument());
    const before = urls().length;

    act(() => { window.dispatchEvent(new CustomEvent(KDS_DEVICE_REMOVED_EVENT)); });
    await vi.advanceTimersByTimeAsync(5 * 61_000);

    expect(screen.getByText(/screen was removed/i)).toBeInTheDocument();
    expect(urls().length).toBe(before);
  });

  it('says the screen was removed instead of retrying a revoked token forever', async () => {
    pairScreen();
    reply = (config) => unauthorized(config);

    renderDeviceLayout();

    await waitFor(() => expect(screen.getByText(/screen was removed/i)).toBeInTheDocument());
    expect(screen.queryByText(/^board:/)).not.toBeInTheDocument();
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
