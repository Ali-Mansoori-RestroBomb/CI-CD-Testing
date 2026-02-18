import { apiBaseURL, dashboardBaseURL, superadminUsername, superadminPassword } from './env.js';

/** Headers so the server CORS accepts the request (it only allows dashboard/PWA origins). */
const corsHeaders = {
  Origin: dashboardBaseURL,
  'Content-Type': 'application/json',
};

/**
 * Get superadmin JWT by calling the login API.
 * @param {import('@playwright/test').APIRequestContext} request - Playwright API request context
 * @returns {Promise<{ token: string, user: object }>}
 */
export async function getSuperadminToken(request) {
  const res = await request.post(`${apiBaseURL}/api/v1/auth/superadmin/login`, {
    headers: corsHeaders,
    data: { username: superadminUsername, password: superadminPassword },
  });
  console.log(superadminUsername, superadminPassword)
  console.log(res)
  if (!res.ok()) {
    const body = await res.text();
    const serverHeader = res.headers()['server'] || '';
    if (res.status() === 403 && /AirTunes|Apple/i.test(serverHeader)) {
      throw new Error(
        `E2E got 403 from ${apiBaseURL} — that port is used by macOS AirPlay Receiver, not your API. ` +
          `Run the server on port 8000 (or set E2E_API_BASE_URL in e2e/.env to your API URL)`
      );
    }
    throw new Error(`Superadmin login failed: ${res.status()} ${body}`);
  }
  return res.json();
}

/**
 * Get owner JWT (restaurant owner login).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} email
 * @param {string} password
 * @returns {Promise<{ token: string, user: object }>}
 */
export async function getOwnerToken(request, email, password) {
  const res = await request.post(`${apiBaseURL}/api/v1/auth/login`, {
    headers: corsHeaders,
    data: { email, password, role: 'owner' },
  });
  if (!res.ok()) {
    const body = await res.text();
    throw new Error(`Owner login failed: ${res.status()} ${body}`);
  }
  return res.json();
}

/**
 * Get staff JWT (manager, supervisor, or kitchen).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} email
 * @param {string} password
 * @param {'manager'|'supervisor'|'kitchen'} role
 * @returns {Promise<{ token: string, user: object }>}
 */
export async function getStaffToken(request, email, password, role) {
  const res = await request.post(`${apiBaseURL}/api/v1/auth/login`, {
    headers: corsHeaders,
    data: { email, password, role },
  });
  if (!res.ok()) {
    const body = await res.text();
    throw new Error(`Staff login failed: ${res.status()} ${body}`);
  }
  return res.json();
}
