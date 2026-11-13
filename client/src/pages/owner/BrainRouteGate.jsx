/**
 * /brain, after the notebook took over (#214).
 *
 * A store with Chotu on is sent into the notebook's "Gehrai mein" level, where
 * the same twelve panels live. A store without — which is every store today —
 * gets exactly the page it always got. Nothing is deleted and no bookmark,
 * deep link or old note dies; the address simply resolves somewhere better
 * once there is somewhere better.
 *
 * A redirect rather than a second mount of the panels, so there is one URL per
 * view and the back button behaves.
 */
import { Navigate, useLocation } from 'react-router-dom';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import BrainPage from './BrainPage.jsx';

export default function BrainRouteGate() {
  const restaurant = useRestaurant();
  const location = useLocation();

  // Still loading: render Brain rather than redirect. Guessing wrong here
  // would bounce the owner to a page they did not ask for.
  if (restaurant && restaurant.flags?.chotuNotes === true) {
    const tab = new URLSearchParams(location.search).get('tab');
    return <Navigate replace to={`/chotu?view=more${tab ? `&tab=${encodeURIComponent(tab)}` : ''}`} />;
  }
  return <BrainPage />;
}
