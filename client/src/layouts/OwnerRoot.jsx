import { useAuthStore } from '../store/authStore.js';
import { kdsDeviceSession } from '../utils/kdsDeviceToken.js';
import OwnerLayout from './OwnerLayout.jsx';
import KdsDeviceLayout from './KdsDeviceLayout.jsx';

/**
 * Which shell sits under `/` — the dashboard, or a paired kitchen screen's board.
 *
 * The fork is here, at the route element, rather than inside `OwnerLayout`: that
 * component fetches the whole restaurant document, renders a sidebar, a
 * notification bell and the Ask bar, and registers for web push, all of it before
 * the first conditional it could branch on. Every one of those is wrong on a
 * kitchen wall and most would 401 against a device token, so the two shells are
 * kept apart instead of one being taught to be the other.
 *
 * A device session exists only when there is NO user, so a logged-in human always
 * gets `OwnerLayout`, byte for byte as before.
 */
export default function OwnerRoot() {
  const user = useAuthStore((s) => s.user);
  return kdsDeviceSession(user) ? <KdsDeviceLayout /> : <OwnerLayout />;
}
