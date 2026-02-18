const baseURL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1';

export function getAuthHeaders() {
  const token = localStorage.getItem('fleet_token');
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export function login(phone, password, restaurantId) {
  return fetch(`${baseURL}/rider/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: String(phone).trim(), password, ...(restaurantId && { restaurantId }) }),
  }).then((r) => r.json());
}

export function getMyDeliveries() {
  return fetch(`${baseURL}/rider/orders`, {
    headers: getAuthHeaders(),
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    return r.json();
  });
}

export function getOrderDetail(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}`, {
    headers: getAuthHeaders(),
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    return r.json();
  });
}

export function markDelivered(orderId) {
  return fetch(`${baseURL}/rider/orders/${orderId}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
    body: JSON.stringify({ status: 'delivered' }),
  }).then((r) => {
    if (r.status === 401) throw new Error('Unauthorized');
    if (r.status === 404) throw new Error('Order not found');
    return r.json();
  });
}

export function logout() {
  localStorage.removeItem('fleet_token');
  localStorage.removeItem('fleet_rider');
}
