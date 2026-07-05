import { dispatchPrint } from './printDispatcher.js';
import { readCache } from './offlineCache.js';

// When a KOT/bill would normally auto-print server-side (agent mode), an outage means the
// client must print it. Best-effort: Web Bluetooth needs a prior gesture-connection, so if
// the printer isn't reachable this no-ops quietly — the order is still saved + syncs later.
let cachedRestaurant = null;
async function getRestaurant() {
  if (cachedRestaurant) return cachedRestaurant;
  const data = await readCache('/restaurants/me');
  cachedRestaurant = data?.restaurant || data || null;
  return cachedRestaurant;
}

export async function printQueuedOrderKot(order) {
  try {
    const restaurant = await getRestaurant();
    const pt = restaurant?.settings?.printerType;
    if (!restaurant || !pt || pt === 'none' || pt === 'browser_print') return; // BT/agent only
    if (restaurant?.settings?.kot?.enabled === false) return;
    await dispatchPrint({ restaurant, order, type: 'kot', source: 'kot-offline' });
  } catch { /* printer unreachable offline — non-fatal */ }
}

if (typeof window !== 'undefined') {
  window.addEventListener('rb-offline-order-queued', (e) => { printQueuedOrderKot(e.detail?.order); });
}
