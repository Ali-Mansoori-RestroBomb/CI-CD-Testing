import { apiBaseURL, dashboardBaseURL } from './env.js';

const corsHeaders = { Origin: dashboardBaseURL, 'Content-Type': 'application/json' };

/**
 * Create a restaurant as superadmin (with known owner password for E2E).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token - Superadmin JWT
 * @param {object} body - { owner: { name, email, phone, password }, restaurant: { name, city?, address? } }
 * @returns {Promise<{ restaurantId: string, ownerEmail: string }>}
 */
export async function createRestaurant(request, token, body) {
  const res = await request.post(`${apiBaseURL}/api/v1/superadmin/restaurants`, {
    headers: { ...corsHeaders, Authorization: `Bearer ${token}` },
    data: body,
  });
  if (!res.ok()) {
    const text = await res.text();
    throw new Error(`Create restaurant failed: ${res.status()} ${text}`);
  }
  const data = await res.json();
  const restaurantId = data.restaurant?._id ?? data.restaurant?.id;
  const ownerEmail = data.restaurant?.owner?.email;
  if (!restaurantId || !ownerEmail) {
    throw new Error('Create restaurant response missing restaurantId or owner email');
  }
  return {
    restaurantId: String(restaurantId),
    ownerEmail,
  };
}

/**
 * Activate plan for a restaurant (superadmin).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token - Superadmin JWT
 * @param {string} restaurantId
 * @returns {Promise<void>}
 */
export async function activateRestaurantPlan(request, token, restaurantId) {
  const res = await request.patch(
    `${apiBaseURL}/api/v1/superadmin/restaurants/${restaurantId}`,
    { headers: { ...corsHeaders, Authorization: `Bearer ${token}` }, data: { planActive: true } }
  );
  if (!res.ok()) {
    const text = await res.text();
    throw new Error(`Activate plan failed: ${res.status()} ${text}`);
  }
}

/**
 * Create a staff member (owner or manager token).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token - Owner or manager JWT
 * @param {string} restaurantId
 * @param {{ email: string, password: string, role: string, name?: string }} body
 * @returns {Promise<object>}
 */
export async function createStaff(request, token, restaurantId, body) {
  const res = await request.post(
    `${apiBaseURL}/api/v1/restaurants/${restaurantId}/staff`,
    { headers: { ...corsHeaders, Authorization: `Bearer ${token}` }, data: body }
  );
  if (!res.ok()) {
    const text = await res.text();
    throw new Error(`Create staff failed: ${res.status()} ${text}`);
  }
  return res.json();
}

/**
 * Get tables for a restaurant (owner or staff token).
 * @param {import('@playwright/test').APIRequestContext} request
 * @param {string} token - Owner or staff JWT
 * @param {string} restaurantId
 * @returns {Promise<Array<{ _id: string, tableNumber: number, qrToken: string }>>}
 */
export async function getTables(request, token, restaurantId) {
  const res = await request.get(
    `${apiBaseURL}/api/v1/restaurants/${restaurantId}/tables`,
    { headers: { ...corsHeaders, Authorization: `Bearer ${token}` } }
  );
  if (!res.ok()) {
    const text = await res.text();
    throw new Error(`Get tables failed: ${res.status()} ${text}`);
  }
  const tables = await res.json();
  return tables;
}
