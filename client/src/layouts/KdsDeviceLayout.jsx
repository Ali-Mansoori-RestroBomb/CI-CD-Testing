import { useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import axios from '../api/axiosInstance.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import { RestaurantProvider } from '../context/RestaurantContext.jsx';
import { PageLoader } from '../components/ui/BrandLoader.jsx';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { takeLostPresses, startAlivePings } from '../pages/kitchen/unified/kdsHealth.js';
import { clearKdsDeviceToken } from '../utils/kdsDeviceToken.js';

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
  const [removed, setRemoved] = useState(false);
  const [offline, setOffline] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);

  // Runs from mount, before any bootstrap lands: the TV shell must keep getting
  // pings while the page waits for wifi, or it would reload-loop a healthy board.
  useEffect(() => {
    const on = () => setOffline(false);
    const off = () => setOffline(true);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    const stop = startAlivePings({ state: () => ({ online: navigator.onLine !== false }) });
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      stop();
    };
  }, []);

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
      // If this request fails the taken count is lost for the minute: health is a
      // signal, not an audit.
      const lost = takeLostPresses();
      axios.get('/kds/bootstrap', { params: lost ? { lost } : undefined })
        .then(({ data }) => {
          if (stopped) return;
          setOffline(false);
          setRestaurant(data);
          timer = setTimeout(read, POLL_MS);
        })
        .catch((err) => {
          if (stopped) return;
          /**
           * This is the ONE 401 that means "this screen was revoked".
           *
           * A device token is refused by every route outside the eight-route
           * allowlist, so a 401 from anywhere else is ambiguous and is left to the
           * caller (see the interceptor in api/axiosInstance.js). The bootstrap is a
           * route a paired screen is entitled to call, so its 401 has exactly one
           * cause. The token is dropped as well as the board: leaving a dead
           * credential in storage would keep this browser on the device path across
           * reloads, so a reboot would return to this panel instead of to a login
           * page a person could actually use.
           */
          if (err?.response?.status === 401) {
            stopped = true;
            clearKdsDeviceToken();
            setRemoved(true);
            return;
          }
          if (!err?.response) setOffline(true);
          // Otherwise the network — a TV routinely boots before the wifi comes up.
          timer = setTimeout(read, RETRY_MS);
        });
    };

    read();
    return () => { stopped = true; clearTimeout(timer); };
  }, []);

  // Unmounting the board takes its socket and its polling down with it, which is
  // what stops a revoked screen hammering a server that will only ever refuse it.
  if (removed) return <KdsScreenRemoved />;
  /**
   * Gate on the DATA, not on "we tried once". A TV that boots before the wifi gets
   * a failed first read; releasing the board then would mount `KitchenDisplay` with
   * no restaurant, and `kitchenDisplayEnabled(null)` is true — so a printed-tickets
   * outlet would flash the live board instead of `KitchenDisplayOff` on every cold
   * boot, and `useKitchenOrders` would sit in its loading state until a retry lands.
   */
  if (!restaurant) return <PageLoader full />;

  return (
    <ProtectedOwner>
      <RestaurantProvider restaurant={restaurant}>
        {/*
          The board's page container. Every other route to /kitchen renders inside
          `AppLayout`'s `px-4 py-4 pb-24 md:p-8 md:pb-8`; this layout is the first
          thing in the product to render it without that, and `RailView` and
          `CafeView` both open with a header row as their first child. Bare, that
          row sits at y=0 — inside the overscan an older TV panel crops, which is
          the same ~5% this branch already budgets 48dp for on the Android pairing
          screen (`print-agent-android/tv-kds/.../layout/activity_pairing.xml`).

          Viewport units rather than Tailwind's fixed scale because overscan is a
          fraction of the panel, not a number of pixels: 5vw/5vh is 96×54px on a
          1080p TV, which is Android's own leanback overscan margin (48dp × 27dp at
          xhdpi) expressed in the units the web has. On a desktop browser it lands
          near AppLayout's `p-8`, so a developer opening the board sees roughly
          what a TV does.
        */}
        <div className="px-[5vw] py-[5vh]">
          <Outlet />
        </div>
        {offline && (
          <div role="status" className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-gray-900/90 text-center text-white">
            <p className="text-4xl font-semibold">Offline — reconnecting</p>
            <p className="text-lg text-gray-300">Taps will not save until the connection is back.</p>
          </div>
        )}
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
