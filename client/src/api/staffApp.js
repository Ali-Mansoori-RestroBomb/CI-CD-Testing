import axiosInstance from './axiosInstance.js';

/**
 * Staff-app API. Its own session, NOT the dashboard's: the cookie is the
 * session, and the only thing kept client-side is which outlet to ask about
 * (GET /me needs the restaurant id in its path, and the login response is the
 * only place it is handed out).
 */
const KEY = 'rb_staff_app';

export function loadSession() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}
export function saveSession(v) {
  try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ }
}
export function clearSession() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}

const base = () => {
  const rid = loadSession()?.restaurantId;
  if (!rid) throw new Error('not_signed_in');
  return `/restaurants/${rid}/staff-app`;
};
const get = (path, params) => axiosInstance.get(`${base()}${path}`, { params }).then((r) => r.data);
const post = (path, body) => axiosInstance.post(`${base()}${path}`, body).then((r) => r.data);

export async function login({ identifier, password }) {
  const { data } = await axiosInstance.post('/auth/login', { email: identifier, password, client: 'staff_app' });
  const restaurantId = data?.user?.restaurantId;
  if (restaurantId) saveSession({ restaurantId: String(restaurantId) });
  return data;
}

export const staffApp = {
  me: () => get('/me'),
  registerDevice: (token) => post('/me/devices', { token }),
  consent: () => get('/consent'),
  acceptConsent: (version) => post('/consent', { version }),
  mark: ({ kind, blob, loc, consentVersion }) => {
    const form = new FormData();
    form.append('kind', kind);
    form.append('selfie', blob, 'selfie.jpg');
    form.append('consentVersion', consentVersion ?? '');
    form.append('lat', loc?.lat ?? '');
    form.append('lng', loc?.lng ?? '');
    form.append('accuracy', loc?.accuracy ?? '');
    form.append('isMock', loc?.isMock ? 'true' : 'false');
    // Explicit, not left to axios: the shared instance defaults to JSON and would flatten the FormData.
    return axiosInstance
      .post(`${base()}/mark`, form, { headers: { 'Content-Type': 'multipart/form-data' } })
      .then((r) => r.data);
  },
  today: () => get('/me/today'),
  attendance: (month) => get('/me/attendance', { month }),
  money: () => get('/me/money'),
  payslips: () => get('/me/payslips'),
  opsScore: (days = 30) => get('/me/ops-score', { days }),
  opsToday: () => get('/ops/today'),
  leave: { list: () => get('/me/leave'), apply: (b) => post('/me/leave', b), cancel: (id) => post(`/me/leave/${id}/cancel`) },
  advance: { list: () => get('/me/advance'), ask: (b) => post('/me/advance', b), cancel: (id) => post(`/me/advance/${id}/cancel`) },
};

export const serverError = (err, fallback) => err?.response?.data?.error || fallback;
