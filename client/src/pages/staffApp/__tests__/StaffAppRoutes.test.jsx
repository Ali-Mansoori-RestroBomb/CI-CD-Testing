import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ME } from './helpers.jsx';

const { api, session } = vi.hoisted(() => ({
  api: {
    me: vi.fn(), today: vi.fn(), attendance: vi.fn(), money: vi.fn(), payslips: vi.fn(), opsScore: vi.fn(), opsToday: vi.fn(),
    consent: vi.fn(), registerDevice: vi.fn(),
    leave: { list: vi.fn() }, advance: { list: vi.fn() },
  },
  session: { loadSession: vi.fn(), clearSession: vi.fn(), login: vi.fn() },
}));
vi.mock('../../../api/staffApp.js', async (orig) => ({ ...(await orig()), staffApp: api, ...session }));
vi.mock('../../../services/nativeBridge.js', () => ({ getLocation: vi.fn(), registerPush: vi.fn() }));
const { axiosPost } = vi.hoisted(() => ({ axiosPost: vi.fn() }));
vi.mock('../../../api/axiosInstance.js', async (orig) => {
  const real = await orig();
  return { ...real, default: { ...real.default, post: axiosPost } };
});

import StaffAppRoutes from '../StaffAppRoutes.jsx';

const tree = (path = '/staff-app') => render(<MemoryRouter initialEntries={[path]}><StaffAppRoutes /></MemoryRouter>);

beforeEach(() => {
  vi.resetAllMocks();
  session.loadSession.mockReturnValue({ restaurantId: 'r1' });
  api.me.mockResolvedValue(ME);
  api.today.mockResolvedValue({ duty: null, canMark: { in: true, out: false }, timing: {} });
  api.attendance.mockResolvedValue({ days: [] });
  api.money.mockResolvedValue({ advanceBalance: 0, rows: [] });
  api.payslips.mockResolvedValue({ runs: [] });
  api.opsScore.mockResolvedValue({ done: 0, late: 0, missed: 0, sentBack: 0, rate: null });
  api.opsToday.mockResolvedValue({ checklist: [], tasks: [] });
  api.leave.list.mockResolvedValue([]);
  api.advance.list.mockResolvedValue([]);
});

describe('StaffAppRoutes', () => {
  test('a 401 from /me shows the sign-in screen', async () => {
    api.me.mockRejectedValue({ response: { status: 401 } });
    tree();
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  test('a 404 from /me (flag off) says not switched on, not the login form', async () => {
    api.me.mockRejectedValue({ response: { status: 404 } });
    tree();
    expect(await screen.findByText('Not switched on for your outlet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
  });

  test('a session-expired event shows sign-in over the screen, which stays mounted', async () => {
    tree();
    await screen.findByRole('navigation');
    window.dispatchEvent(new Event('staffapp:session-expired'));
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(screen.getByRole('navigation')).toBeInTheDocument();
  });

  test('signing in again from the expired overlay reloads /me, so a different person sees their own screens', async () => {
    api.me.mockResolvedValueOnce({ ...ME, role: 'kitchen', isManager: false })
      .mockResolvedValueOnce({ ...ME, role: 'manager', isManager: true });
    session.login.mockResolvedValue({ user: { restaurantId: 'r1' } });
    tree();
    const nav = await screen.findByRole('navigation');
    expect(within(nav).queryByText('Team')).not.toBeInTheDocument();
    window.dispatchEvent(new Event('staffapp:session-expired'));
    await userEvent.type(await screen.findByLabelText(/email or phone/i), 'mona@x.com');
    await userEvent.type(screen.getByLabelText(/password/i), 'pw');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await waitFor(() => expect(api.me).toHaveBeenCalledTimes(2));
    expect(within(await screen.findByRole('navigation')).getByText('Team')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
  });

  test('Sign out revokes the session at the real logout route', async () => {
    axiosPost.mockResolvedValue({ data: {} });
    tree();
    await screen.findByRole('navigation');
    await userEvent.click(screen.getByRole('button', { name: /sign out/i }));
    await waitFor(() => expect(axiosPost).toHaveBeenCalledWith('/restaurants/sessions/logout'));
    expect(session.clearSession).toHaveBeenCalled();
  });

  test('with no stored outlet it shows sign-in without calling /me', async () => {
    session.loadSession.mockReturnValue(null);
    tree();
    expect(await screen.findByRole('button', { name: /sign in/i })).toBeInTheDocument();
    expect(api.me).not.toHaveBeenCalled();
  });

  test('a kitchen user has no Team tab', async () => {
    api.me.mockResolvedValue({ ...ME, role: 'kitchen' });
    tree();
    const nav = await screen.findByRole('navigation');
    expect(within(nav).getByText('Home')).toBeInTheDocument();
    expect(within(nav).queryByText('Team')).not.toBeInTheDocument();
  });

  test('a manager sees the Team tab', async () => {
    api.me.mockResolvedValue({ ...ME, role: 'manager', isManager: true });
    tree();
    expect(within(await screen.findByRole('navigation')).getByText('Team')).toBeInTheDocument();
  });

  test('the Ops tab is hidden when ops is off', async () => {
    api.me.mockResolvedValue({ ...ME, sections: { hr: true, ops: false } });
    tree();
    const nav = await screen.findByRole('navigation');
    expect(within(nav).queryByText('Ops')).not.toBeInTheDocument();
  });

  test.each(['/staff-app', '/staff-app/ops', '/staff-app/records', '/staff-app/requests'])('%s renders no file input', async (path) => {
    const { container } = tree(path);
    await screen.findByRole('navigation');
    await waitFor(() => expect(screen.queryByText(/loading/i)).not.toBeInTheDocument());
    expect(container.querySelector('input[type="file"]')).toBeNull();
  });
});
