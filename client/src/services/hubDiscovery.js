import { fetchHub } from '../api/hub.js';
import { HUB_URL_KEY } from './hubSwitch.js';
import { isHubOrigin } from './hubOrigin.js';
import { useAuthStore } from '../store/authStore.js';
import { useConnectionStore } from '../store/connectionStore.js';

/**
 * Cache the shop's hub address on every dashboard, not just Settings → Offline.
 *
 * HubSection.jsx was the ONLY writer of HUB_URL_KEY, and it renders exclusively inside
 * Settings → Offline. So during a real outage the captain tablets and the KDS — which
 * never open that screen — had no cached URL and never switched, while the one device
 * that DID switch was the owner's own laptop, the device most likely to be off-premises
 * on someone else's LAN. Spec §5 assumes every dashboard caches it; this is what
 * actually makes that true.
 */
const POLL_MS = 10 * 60 * 1000;

/** Same cache/clear logic HubSection.jsx uses, wrapped so a localStorage throw
 *  (private browsing, full quota) can never break anything else on the page. */
function apply(data) {
  try {
    if (data?.hubUrl) localStorage.setItem(HUB_URL_KEY, data.hubUrl);
    else localStorage.removeItem(HUB_URL_KEY);
  } catch { /* private mode — the switch simply will not fire */ }
}

let forbidden = false;

async function discoverOnce() {
  if (forbidden) return;
  // No session: the login page (and any other unauthenticated screen) has no
  // restaurant to ask about — GET /restaurants/me/hub would just 401 — and nothing
  // useful to cache yet anyway.
  if (!useAuthStore.getState().user) return;
  // Already on the hub: it served this page BECAUSE the device already jumped here.
  // Asking it about itself is pointless, and it has no cloud connectivity to ask over
  // during the outage that put it here in the first place.
  if (isHubOrigin()) return;
  // Nothing to learn while genuinely offline — the request would just fail, and the
  // cached value (if any) is already what a switch would use.
  if (!useConnectionStore.getState().online) return;
  try {
    apply(await fetchHub());
  } catch (err) {
    // 403 = this store's plan has no offline mode. It won't change mid-session, so
    // stop asking every 10 minutes. Everything else stays silent, as before.
    if (err?.response?.status === 403) forbidden = true;
    // Silent by design: a store with the flag off, a store with no agent paired yet,
    // or a plain network blip must never spam the console on every dashboard load —
    // this runs on every one of them, including the ~25 stores with no hub at all.
  }
}

/**
 * Run on load and every 10 minutes while online, so a tablet that only ever opens the
 * POS — never Settings — still has a cached hub URL by the time the network dies.
 * Discovery has to happen while the network is up; once it is down, an HTTPS page
 * cannot ask anything of a LAN address (see the design's mixed-content note, §2).
 */
export function startHubDiscovery() {
  discoverOnce();
  if (typeof window === 'undefined') return () => {};
  const id = setInterval(discoverOnce, POLL_MS);
  return () => clearInterval(id);
}

// Side-effect import, exactly like offlineSync.js beside it in main.jsx.
if (typeof window !== 'undefined') {
  startHubDiscovery();
}
