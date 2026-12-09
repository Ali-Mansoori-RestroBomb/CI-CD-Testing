import { Navigate } from 'react-router-dom';
import { useSession } from './session.jsx';

export default function RequireCmsUser({ children }) {
  const { status } = useSession();
  if (status === 'loading') return <div className="p-8 text-gray-500">Loading…</div>;
  if (status !== 'signed-in') return <Navigate to="/login" replace />;
  return children;
}
