import { useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router-dom';
import axios from '../api/axiosInstance.js';
import ProtectedOwner from '../components/ProtectedOwner.jsx';
import { RestaurantProvider } from '../context/RestaurantContext.jsx';
import { PageLoader } from '../components/ui/BrandLoader.jsx';
import { useWakeLock } from '../hooks/useWakeLock.js';
import { takeLostPresses, startAlivePings } from '../pages/kitchen/unified/kdsHealth.js';
import { clearKdsDeviceToken } from '../utils/kdsDeviceToken.js';
import { useConnectionStore } from '../store/connectionStore.js';

/** How long to wait before trying the bootstrap again after a network failure. */
const RETRY_MS = 5_000;

/**
 * Consecutive bootstrap reads with no response before the overlay goes up. One
 * dropped request (a reset connection, a server restart) says little about the
 * network, and the board's socket and taps may be fine — showing "offline" on
 * one miss is how a working board looked broken.
 */
const OFFLINE_AFTER_FAILS = 2;

/** Lost-press counts as query params, only the non-zero ones. */
function lostParams({ replaced = 0, moved = 0, cancel = 0 } = {}) {
  const p = {};
  if (replaced) p.lostReplaced = replaced;
  if (moved) p.lostMoved = moved;
  if (cancel) p.lostCancel = cancel;
  return Object.keys(p).length ? p : undefined;
}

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
  const [browserOffline, setBrowserOffline] = useState(typeof navigator !== 'undefined' && navigator.onLine === false);
  const [failStreak, setFailStreak] = useState(0);
  const storeOnline = useConnectionStore((st) => st.online);
  /**
   * Offline when the browser says so, when the app's connection store (its own
   * /health ping) says so, or after OFFLINE_AFTER_FAILS bootstrap reads in a row
   * got no response — never on a single miss.
   */
  const offline = browserOffline || storeOnline === false || failStreak >= OFFLINE_AFTER_FAILS;
  const pollNowRef = useRef(null); // set by the bootstrap effect: read again soon

  // Runs from mount, before any bootstrap lands: the TV shell must keep getting
  // pings while the page waits for wifi, or it would reload-loop a healthy board.
  // Pings are unconditional — offline or not, the board itself is alive.
  useEffect(() => {
    // Either edge moves the next bootstrap read up, so recovery (or noticing the
    // outage) does not wait for the 60 s cycle.
    const on = () => { setBrowserOffline(false); setFailStreak(0); pollNowRef.current?.(); };
    const off = () => { setBrowserOffline(true); pollNowRef.current?.(); };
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
    let inFlight = false;

    /**
     * The board's own restaurant read — deliberately NOT `/restaurants/me`, which
     * returns everything and is not in the device allowlist for exactly that
     * reason. See `server/src/controllers/kdsBootstrap.controller.js` for the
     * field list and the justification for each field.
     */
    const read = () => {
      // If this request fails the taken count is lost for the minute: health is a
      // signal, not an audit.
      inFlight = true;
      axios.get('/kds/bootstrap', { params: lostParams(takeLostPresses()) })
        .then(({ data }) => {
          inFlight = false;
          if (stopped) return;
          setFailStreak(0);
          setRestaurant(data);
          timer = setTimeout(read, POLL_MS);
        })
        .catch((err) => {
          inFlight = false;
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
          // No response: the network — a TV routinely boots before the wifi comes up.
          if (!err?.response) setFailStreak((n) => n + 1);
          timer = setTimeout(read, RETRY_MS);
        });
    };

    // An early read on the window's online/offline edge. A read already in flight
    // schedules its own successor, so this never doubles up.
    pollNowRef.current = () => {
      if (stopped || inFlight) return;
      clearTimeout(timer);
      timer = setTimeout(read, 0);
    };

    read();
    return () => { stopped = true; clearTimeout(timer); pollNowRef.current = null; };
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
          fraction of the panel, not a number of pixels. (Was 5vw/5vh; trimmed to
          3vw/3vh on 2026-10-09 so the paged unified board's slots hold three item
          rows on a 960×540 TV — 3% is still inside the action-safe area most
          panels crop. The original reasoning:) 5vw/5vh is 96×54px on a
          1080p TV, which is Android's own leanback overscan margin (48dp × 27dp at
          xhdpi) expressed in the units the web has. On a desktop browser it lands
          near AppLayout's `p-8`, so a developer opening the board sees roughly
          what a TV does.
        */}
        <div className="px-[3vw] py-[3vh]">
          <Outlet />
        </div>
        {/*
          A status band, not a blocker: pointer-events-none so every tap still
          reaches the board. "Offline" here can be wrong (the socket and the tap
          POSTs may be fine), and a failed tap already says so on its own ticket.
        */}
        {offline && (
          <div role="status" className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-1 bg-red-700/95 px-4 py-3 text-center text-white shadow-lg">
            <p className="text-3xl font-semibold">Offline — reconnecting</p>
            <p className="text-lg text-red-100">The board will catch up when the connection is back. A tap that fails shows on its ticket.</p>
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
