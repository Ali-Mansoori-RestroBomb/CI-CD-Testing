/**
 * Load test authenticated route or order-creation (post-scan) route.
 * Usage: node load-test/run.js auth | order
 * Env: API_BASE_URL, LOAD_TEST_EMAIL, LOAD_TEST_PASSWORD; optional: RESTAURANT_ID, TABLE_TOKEN, MENU_ITEM_ID
 */
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import path from 'path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const BASE = process.env.API_BASE_URL || 'http://localhost:8000';
const EMAIL = process.env.LOAD_TEST_EMAIL;
const PASSWORD = process.env.LOAD_TEST_PASSWORD;
const CONNECTIONS = parseInt(process.env.CONNECTIONS || '50', 10);
const DURATION = parseInt(process.env.DURATION || '30', 10);

const ORIGIN = 'http://localhost:5173';

if (!EMAIL || !PASSWORD) {
  console.error('Set LOAD_TEST_EMAIL and LOAD_TEST_PASSWORD');
  process.exit(1);
}

async function login() {
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, role: 'owner' }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Login failed: ${res.status} ${text}`);
  }
  const data = await res.json();
  return { token: data.token, restaurantId: data.user?.restaurantId?.toString() };
}

async function getTables(token, restaurantId) {
  const res = await fetch(`${BASE}/api/v1/restaurants/${restaurantId}/tables`, {
    headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
  });
  if (!res.ok) throw new Error(`Tables failed: ${res.status}`);
  const tables = await res.json();
  return Array.isArray(tables) ? tables : [];
}

async function getMenuItems(token, restaurantId) {
  const res = await fetch(`${BASE}/api/v1/restaurants/${restaurantId}/menu/items`, {
    headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
  });
  if (!res.ok) throw new Error(`Menu failed: ${res.status}`);
  const data = await res.json();
  const items = data?.items ?? data;
  return Array.isArray(items) ? items : [];
}

function runAutocannon(url, opts = {}) {
  const args = [
    'autocannon',
    '-c', String(CONNECTIONS),
    '-d', String(DURATION),
    '-H', `Origin: ${ORIGIN}`,
    ...(opts.headers || []),
    ...(opts.method === 'POST' ? ['-m', 'POST', '-H', 'Content-Type: application/json', '-b', opts.body] : []),
    url,
  ].filter(Boolean);

  const child = spawn('npx', args, {
    cwd: path.join(__dirname, '..'),
    stdio: 'inherit',
    shell: true,
  });
  child.on('close', (code) => process.exit(code ?? 0));
}

async function main() {
  const cmd = process.argv[2] || 'auth';
  const { token, restaurantId } = await login();

  if (cmd === 'auth') {
    if (!restaurantId) {
      console.error('Login did not return restaurantId');
      process.exit(1);
    }
    const url = `${BASE}/api/v1/restaurants/${restaurantId}/orders`;
    runAutocannon(url, {
      headers: ['-H', `Authorization: Bearer ${token}`],
    });
    return;
  }

  if (cmd === 'order') {
    let restaurantId_ = process.env.RESTAURANT_ID || restaurantId;
    let tableToken = process.env.TABLE_TOKEN;
    let menuItemId = process.env.MENU_ITEM_ID;

    if (!restaurantId_) {
      console.error('No RESTAURANT_ID and login did not return restaurantId');
      process.exit(1);
    }

    if (!tableToken || !menuItemId) {
      const [tables, menuData] = await Promise.all([
        getTables(token, restaurantId_),
        getMenuItems(token, restaurantId_),
      ]);
      const table = tables.find((t) => t.qrToken) || tables[0];
      const item = menuData[0];
      if (!table?.qrToken) {
        console.error('No table with qrToken found. Create a table in the dashboard or set TABLE_TOKEN.');
        process.exit(1);
      }
      if (!item?._id) {
        console.error('No menu items found. Add a menu item or set MENU_ITEM_ID.');
        process.exit(1);
      }
      tableToken = tableToken || table.qrToken;
      menuItemId = menuItemId || item._id.toString();
    }

    const body = JSON.stringify({
      restaurantId: restaurantId_,
      tableToken,
      orderType: 'dine_in',
      items: [{ menuItemId, quantity: 1 }],
    });

    runAutocannon(`${BASE}/api/v1/orders`, {
      method: 'POST',
      body,
    });
    return;
  }

  console.error('Usage: node load-test/run.js auth | order');
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
