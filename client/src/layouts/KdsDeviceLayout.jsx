import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import axios from '../api/axiosInstance.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import { RestaurantProvider } from '../context/RestaurantContext.jsx';
import { PageLoader } from '../components/ui/BrandLoader.jsx';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { KDS_DEVICE_REMOVED_EVENT } from '../utils/kdsDeviceToken.js';

/** How long to wait before trying the bootstrap again after a network failure. */
const RETRY_MS = 15_000;

/**
 * How often a healthy screen re-reads its own bootstrap. Three jobs, one request:
 *
 *  - it is how a revoked screen finds out. Revoking drops the live socket
 *    immediately, but a screen with no socket makes no HTTP calls of its own
 *    either — the board only re-fetches orders when an event arrives — so an idle
 *    board would otherwise sit there showing last night's tickets forever;
 *  - it picks up a kitchen-settings change (rail mode, stations, printed-tickets
 *    only) without somebody walking to the TV to reload it;
 *  - it is the screen's heartbeat. `allowKdsDevice` stamps `lastSeenAt` on the way
 *    past, throttled to once a minute, and the dashboard calls a screen connected
 *    when that stamp is under 90 seconds old.
 *
 * One projected read a minute per screen, which is what the 90-second window costs.
 */
const POLL_MS = 60_000;

/**
 * What a paired kitchen screen sees instead of the dashboard.
 *
 * `OwnerLayout` is built for a person: it fetches `/restaurants/me` (the whole
 * document — plan, integrations, payment credentials), renders a sidebar, a
 * notification bell, the Ask bar, the cash-drawer reminder, and registers for web
 * push. None of that belongs on a wall screen in a kitchen, and most of it would
 * 401 against a device token anyway. So a screen gets this instead: the wake lock,
 * one narrow restaurant read, and the board.
 *
 * `ProtectedOwner` still wraps the outlet — it is what keeps a screen on
 * `/kitchen` and off every other owner route.
 */
export default function KdsDeviceLayout() {
  useWakeLock(); // a board that sleeps mid-service is the failure this feature exists to avoid
  const [restaurant, setRestaurant] = useState(null);
  const [booted, setBooted] = useState(false);
  const [removed, setRemoved] = useState(false);

  useEffect(() => {
    let timer = null;
    let stopped = false;

    /**
     * The board's own restaurant read — deliberately NOT `/restaurants/me`, which
     * returns everything and is not in the device allowlist for exactly that
     * reason. See `server/src/controllers/kdsBootstrap.controller.js` for the
     * field list and the justification for each field.
     */
    const read = () => {
      axios.get('/kds/bootstrap')
        .then(({ data }) => {
          if (stopped) return;
          setRestaurant(data);
          timer = setTimeout(read, POLL_MS);
        })
        .catch((err) => {
          if (stopped) return;
          // 401 means revoked, and a revoked token will never work again — the
          // axios interceptor has already announced it, so stop rather than retry
          // forever. Anything else is the network (a TV routinely boots before the
          // wifi comes up), so keep trying on a slower clock.
          if (err?.response?.status === 401) return;
          timer = setTimeout(read, RETRY_MS);
        })
        .finally(() => { if (!stopped) setBooted(true); });
    };

    const stop = () => { stopped = true; clearTimeout(timer); };
    const onRemoved = () => { stop(); setRemoved(true); };

    // Listener first: the very first read is also the request most likely to come
    // back 401 (a screen revoked while it was switched off), and its announcement
    // must not land before anything is listening for it.
    window.addEventListener(KDS_DEVICE_REMOVED_EVENT, onRemoved);
    read();
    return () => {
      window.removeEventListener(KDS_DEVICE_REMOVED_EVENT, onRemoved);
      stop();
    };
  }, []);

  // Unmounting the board takes its socket and its polling down with it, which is
  // what stops a revoked screen hammering a server that will only ever refuse it.
  if (removed) return <KdsScreenRemoved />;
  if (!booted) return <PageLoader full />;

  return (
    <ProtectedOwner>
      <RestaurantProvider restaurant={restaurant}>
        <Outlet />
      </RestaurantProvider>
    </ProtectedOwner>
  );
}

/**
 * Shown when the server stops recognising this screen — i.e. somebody revoked it
 * from Settings → Kitchen screens. Deliberately not a redirect to /login: nobody
 * is standing at a kitchen TV to log in, and a login form over a kitchen pass
 * reads as a broken product rather than as a setting somebody changed.
 */
function KdsScreenRemoved() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-900 p-10 text-center text-white">
      <svg
        xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 24 24"
        fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
        aria-hidden="true" className="text-gray-500"
      >
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8" /><path d="M12 17v4" />
        <path d="m3 4 18 14" />
      </svg>
      <h1 className="text-3xl font-semibold">This screen was removed</h1>
      <p className="max-w-xl text-lg text-gray-300">
        It is no longer paired with this restaurant, so it cannot show orders. To use it
        again, unpair it on the TV and pair it fresh from Settings, Kitchen screens.
      </p>
    </div>
  );
}
