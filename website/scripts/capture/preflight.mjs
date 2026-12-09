/**
 * Fails loudly, and specifically, when the capture environment isn't ready.
 *
 * Every capture step assumes a running stack and a seeded tenant. A
 * half-configured environment does not error — it produces screenshots of
 * empty states that look plausible and are wrong. So this asserts the
 * substance (menu items exist, orders exist, the plan is active) rather
 * than merely that ports answer.
 *
 * Auth is a cookie, not a bearer token: the owner login sets an httpOnly
 * `rb_auth` cookie and returns no token in the body.
 */
import { CAPTURE_ENV } from './env.mjs';

const {
  CAPTURE_API: API,
  CAPTURE_DASHBOARD: DASHBOARD,
  CAPTURE_RESTAURANT_ID: RID,
  CAPTURE_OWNER_EMAIL: EMAIL,
  CAPTURE_OWNER_PASSWORD: PASSWORD,
} = CAPTURE_ENV;

function fail(msg, fix) {
  console.error(`preflight: ${msg}`);
  if (fix) console.error(`          fix: ${fix}`);
  process.exit(1);
}

if (!RID) fail('CAPTURE_RESTAURANT_ID missing', 'see scripts/capture/README.md');

const dash = await fetch(DASHBOARD).catch(() => null);
if (!dash?.ok) {
  fail(`dashboard not answering at ${DASHBOARD}`, 'npm run dev -- --port 5176 --strictPort in rb-capture/client');
}

const login = await fetch(`${API}/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD, role: 'owner' }),
}).catch(() => null);

if (!login) fail(`API not answering at ${API}`, 'npm run dev in rb-capture/server');
if (!login.ok) fail(`owner login failed (${login.status})`, 'run the seed steps in scripts/capture/README.md');

const cookie = (login.headers.getSetCookie?.() || []).map((c) => c.split(';')[0]).join('; ');
if (!cookie) fail('login returned no session cookie', 'check AUTH_COOKIE handling on the server');

const auth = { headers: { Cookie: cookie } };

const menuRes = await fetch(`${API}/restaurants/${RID}/menu/items`, auth);
if (!menuRes.ok) {
  fail(`menu request failed (${menuRes.status})`, menuRes.status === 403 ? 'plan is inactive — re-run seedDemoData.js' : 'check the restaurant id');
}
const menuBody = await menuRes.json();
const items = Array.isArray(menuBody) ? menuBody : menuBody.items || [];
if (items.length < 20) fail(`only ${items.length} menu items`, 'CAFE_NAME="The Corner Cafe" node src/scripts/seedCafeMenu.js');

const ordersRes = await fetch(`${API}/restaurants/${RID}/orders?limit=5`, auth);
if (!ordersRes.ok) fail(`orders request failed (${ordersRes.status})`);
const ordersBody = await ordersRes.json();
const orders = Array.isArray(ordersBody) ? ordersBody : ordersBody.orders || [];
if (orders.length === 0) fail('no orders', `RESTAURANT_ID=${RID} node src/scripts/seedDemoData.js`);

console.log(`preflight OK — ${items.length} menu items, ${orders.length}+ orders, restaurant ${RID}`);
