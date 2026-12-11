import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../session.jsx';
import { CmsRoutes } from '../App.jsx';
import * as authApi from '../api/auth.js';

vi.mock('../api/auth.js');
// The editors are covered by their own tests; here they only mark where we landed.
vi.mock('../editor/StaticPagesPage.jsx', () => ({ default: () => <div>static pages list</div> }));
vi.mock('../editor/StaticPageEditorPage.jsx', () => ({ default: () => <div>page editor</div> }));
vi.mock('../editor/BlogPostsPage.jsx', () => ({ default: () => <div>blog list</div> }));
vi.mock('../editor/BlogEditorPage.jsx', () => ({ default: () => <div>blog editor</div> }));

const writer = { id: 'w1', role: 'support', displayName: 'Sam Writer', permissions: ['content'] };
const unauthorized = () => Object.assign(new Error('401'), { response: { status: 401, data: { error: 'Unauthorized' } } });

function renderAt(path) {
  return render(
    <SessionProvider>
      <MemoryRouter initialEntries={[path]}>
        <CmsRoutes />
      </MemoryRouter>
    </SessionProvider>,
  );
}

async function fillLogin(user, password = 'correct-horse') {
  const u = userEvent.setup();
  await u.type(await screen.findByLabelText('Username or email'), user);
  await u.type(screen.getByLabelText('Password'), password);
  await u.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('CMS sign-in', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  test('with no session, a protected page shows the sign-in form', async () => {
    authApi.me.mockRejectedValue(unauthorized());
    renderAt('/pages');
    expect(await screen.findByRole('heading', { name: 'Sign in to the website CMS' })).toBeInTheDocument();
    expect(screen.queryByText('static pages list')).toBeNull();
  });

  test('a signed-in restaurant owner is not a CMS user', async () => {
    authApi.me.mockResolvedValue({ user: { id: 'o1', role: 'owner', restaurantId: 'r1', permissions: [] } });
    renderAt('/pages');
    expect(await screen.findByRole('heading', { name: 'Sign in to the website CMS' })).toBeInTheDocument();
  });

  test('a website writer with a session goes straight in and sees their name', async () => {
    authApi.me.mockResolvedValue({ user: writer });
    renderAt('/pages');
    expect(await screen.findByText('static pages list')).toBeInTheDocument();
    expect(screen.getByText('Sam Writer')).toBeInTheDocument();
  });

  test('root goes in although its token lists no website permission', async () => {
    authApi.me.mockResolvedValue({ user: { id: 'r', role: 'root', displayName: 'Root', permissions: ['dashboard'] } });
    renderAt('/pages');
    expect(await screen.findByText('static pages list')).toBeInTheDocument();
  });

  test('signing in lands on the pages list', async () => {
    authApi.me.mockRejectedValueOnce(unauthorized()).mockResolvedValue({ user: writer });
    authApi.login.mockResolvedValue({ user: writer, mustChangePassword: false });
    renderAt('/login');
    await fillLogin('sam');
    expect(await screen.findByText('static pages list')).toBeInTheDocument();
    expect(authApi.login).toHaveBeenCalledWith('sam', 'correct-horse');
  });

  test('a new account is sent to change its password first', async () => {
    authApi.me.mockRejectedValueOnce(unauthorized()).mockResolvedValue({ user: writer });
    authApi.login.mockResolvedValue({ user: writer, mustChangePassword: true });
    renderAt('/login');
    await fillLogin('sam');
    expect(await screen.findByRole('heading', { name: 'Change your password' })).toBeInTheDocument();
  });

  test('a refused sign-in shows the server\'s reason', async () => {
    authApi.me.mockRejectedValue(unauthorized());
    authApi.login.mockRejectedValue(Object.assign(new Error('403'), {
      response: { status: 403, data: { error: 'This account does not have access to the website CMS.' } },
    }));
    renderAt('/login');
    await fillLogin('support-person');
    expect(await screen.findByText('This account does not have access to the website CMS.')).toBeInTheDocument();
  });

  test('sign out ends the session and returns to sign-in', async () => {
    authApi.me.mockResolvedValue({ user: writer });
    authApi.logout.mockResolvedValue({ success: true });
    renderAt('/pages');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in to the website CMS' })).toBeInTheDocument();
    expect(authApi.logout).toHaveBeenCalled();
  });
});

describe('change password', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    authApi.me.mockResolvedValue({ user: writer });
  });

  async function fill(current, next, confirm) {
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Current password'), current);
    await u.type(screen.getByLabelText('New password'), next);
    await u.type(screen.getByLabelText('Repeat new password'), confirm);
    await u.click(screen.getByRole('button', { name: 'Change password' }));
  }

  test('refuses a new password under 12 characters without calling the server', async () => {
    renderAt('/change-password');
    await fill('old-password', 'short', 'short');
    expect(await screen.findByText('The new password must be at least 12 characters.')).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  test('refuses when the two new passwords differ', async () => {
    renderAt('/change-password');
    await fill('old-password', 'a-long-new-password', 'a-different-password');
    expect(await screen.findByText('The two new passwords do not match.')).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  test('changes it and goes to the pages list', async () => {
    authApi.changePassword.mockResolvedValue({ success: true });
    renderAt('/change-password');
    await fill('old-password', 'a-long-new-password', 'a-long-new-password');
    expect(await screen.findByText('static pages list')).toBeInTheDocument();
    expect(authApi.changePassword).toHaveBeenCalledWith('old-password', 'a-long-new-password');
  });

  test('shows the server\'s reason when the current password is wrong', async () => {
    authApi.changePassword.mockRejectedValue(Object.assign(new Error('401'), {
      response: { status: 401, data: { error: 'Current password incorrect' } },
    }));
    renderAt('/change-password');
    await fill('wrong', 'a-long-new-password', 'a-long-new-password');
    expect(await screen.findByText('Current password incorrect')).toBeInTheDocument();
  });
});
