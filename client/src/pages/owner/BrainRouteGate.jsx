
/**
 * Compatibility redirect for legacy Brain URLs.
 * Chotu Notebook is now the single entry point for Brain.
 * Legacy tab deep links are preserved under Gehrai mein.
 */
import { Navigate, useLocation } from 'react-router-dom';

export default function BrainRouteGate() {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const tab = params.get('tab');

  const destination = `/chotu?view=more${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`;

  return <Navigate replace to={destination} />;
}
