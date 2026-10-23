import axiosInstance from './axiosInstance.js';
import { compressImage } from '../utils/compressImage.js';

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
// Every staff-app request opts out of the dashboard's 401 handling (see axiosInstance.js):
// an expired app session raises 'staffapp:session-expired' instead.
const NO_REDIRECT = { skipAuthRedirect: true };
const get = (path, params) => axiosInstance.get(`${base()}${path}`, { params, ...NO_REDIRECT }).then((r) => r.data);
const post = (path, body) => axiosInstance.post(`${base()}${path}`, body, NO_REDIRECT).then((r) => r.data);

const opsBase = () => `/restaurants/${loadSession()?.restaurantId}/ops`;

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
      .post(`${base()}/mark`, form, { headers: { 'Content-Type': 'multipart/form-data' }, ...NO_REDIRECT })
      .then((r) => r.data);
  },
  today: () => get('/me/today'),
  attendance: (month) => get('/me/attendance', { month }),
  money: () => get('/me/money'),
  payslips: () => get('/me/payslips'),
  opsScore: (days = 30) => get('/me/ops-score', { days }),
  opsToday: () => get('/ops/today'),
  // The dashboard's own Ops endpoints (api/ops.js), called with the no-redirect flag.
  ops: {
    tick: (runId, taskId, body = {}) =>
      axiosInstance.post(`${opsBase()}/runs/${runId}/entries/${taskId}`, body, NO_REDIRECT).then((r) => r.data),
    submit: (taskId, body) =>
      axiosInstance.post(`${opsBase()}/tasks/${taskId}/submit`, body, NO_REDIRECT).then((r) => r.data),
    uploadPhoto: async (original) => {
      const fd = new FormData();
      fd.append('file', await compressImage(original));
      return axiosInstance
        .post(`${opsBase()}/photo`, fd, { headers: { 'Content-Type': 'multipart/form-data' }, ...NO_REDIRECT })
        .then((r) => r.data);
    },
  },
  leave: { list: () => get('/me/leave'), apply: (b) => post('/me/leave', b), cancel: (id) => post(`/me/leave/${id}/cancel`) },
  advance: { list: () => get('/me/advance'), ask: (b) => post('/me/advance', b), cancel: (id) => post(`/me/advance/${id}/cancel`) },
};

export const serverError = (err, fallback) => err?.response?.data?.error || fallback;
