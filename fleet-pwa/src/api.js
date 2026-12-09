const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

export function login(phone, password, restaurantId) {
  return fetch(`${baseURL}/rider/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ phone: String(phone).trim(), password, ...(restaurantId && { restaurantId }) }),
  }).then((r) => r.json());
}
console.log(1);
console.log(1);

export function checkAuth() {
  return fetch(`${baseURL}/rider/me`, {
    credentials: 'include',
  }).then((r) => {
    if (!r.ok) throw new Error('Not authenticated');
    return r.json();
  });
}

export function getMyDeliveries() {
  return fetch(`${baseURL}/rider/orders`, {
    credentials: 'include',
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    return r.json();
  });
}

export function getOrderDetail(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}`, {
    credentials: 'include',
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    return r.json();
  });
}

export function getPushConfig() {
  return fetch(`${baseURL}/rider/push-config`, { credentials: 'include' }).then((r) => r.json());
}

export function savePushSubscription(subscription) {
  return fetch(`${baseURL}/rider/push-subscription`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ subscription }),
  }).then(async (r) => {
    const body = await r.json();
    if (!r.ok) throw new Error(body?.error || 'Could not enable alerts');
    return body;
  });
}

/** Rider confirms the food is in hand. This is what starts the delivery. */
export function markPickedUp(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}/pickup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: '{}',
  }).then(async (r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    const body = await r.json();
    if (!r.ok) throw new Error(body?.error || 'Could not confirm pickup');
    return body;
  });
}

export function markDelivered(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ status: 'delivered' }),
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    return r.json();
  });
}

export function logout() {
  return fetch(`${baseURL}/rider/logout`, {
    method: 'POST',
    credentials: 'include',
  }).then(() => {
    localStorage.removeItem('fleet_rider');
  }).catch(() => {
    localStorage.removeItem('fleet_rider');
  });
}
