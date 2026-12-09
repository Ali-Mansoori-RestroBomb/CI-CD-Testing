import { NavLink, Outlet } from 'react-router-dom';
import { useSession } from './session.jsx';

const LINKS = [
  { to: '/pages', label: 'Static Pages' },
  { to: '/blog', label: 'Blog Posts' },
];

const linkClass = ({ isActive }) =>
  `rounded px-3 py-1.5 text-sm ${isActive ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`;

export default function CmsLayout() {
  const { user, signOut } = useSession();

  return (
    <div className="min-h-screen bg-gray-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-4 py-3">
          <span className="font-semibold text-gray-900">RestroBomb Website</span>
          <nav aria-label="CMS" className="flex gap-1">
            {LINKS.map((l) => (
              <NavLink key={l.to} to={l.to} className={linkClass}>{l.label}</NavLink>
            ))}
          </nav>
          <div className="ml-auto flex flex-wrap items-center gap-3 text-sm">
            <span className="text-gray-600">{user?.displayName || user?.email}</span>
            <NavLink to="/change-password" className={linkClass}>Change password</NavLink>
            {/* The guard sends a signed-out session to /login on its own. */}
            <button type="button" onClick={signOut} className="rounded border px-3 py-1.5 hover:bg-gray-100">
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
