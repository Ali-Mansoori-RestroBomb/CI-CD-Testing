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

const post_ = (url, body) => axiosInstance.post(url, body, NO_REDIRECT).then((r) => r.data);
const patch = (url, body) => axiosInstance.patch(url, body, NO_REDIRECT).then((r) => r.data);
const rid = () => loadSession()?.restaurantId;
const hrBase = () => `/restaurants/${rid()}/hr`;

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
  // Manager/supervisor screens. Deciding is manager-only on the server (R10); the screens hide the buttons for supervisors.
  team: {
    today: () => get('/team/today'),
    mark: ({ staffId, kind, reason, blob, loc }) => {
      const form = new FormData();
      form.append('kind', kind);
      form.append('reason', reason);
      form.append('selfie', blob, 'selfie.jpg');
      form.append('lat', loc?.lat ?? '');
      form.append('lng', loc?.lng ?? '');
      form.append('accuracy', loc?.accuracy ?? '');
      form.append('isMock', loc?.isMock ? 'true' : 'false');
      return axiosInstance
        .post(`${base()}/team/${staffId}/mark`, form, { headers: { 'Content-Type': 'multipart/form-data' }, ...NO_REDIRECT })
        .then((r) => r.data);
    },
    leave: {
      list: (status = 'pending') => get('/team/leave', { status }),
      approve: (id, leavePaid) => post(`/team/leave/${id}/approve`, { leavePaid }),
      reject: (id, note) => post(`/team/leave/${id}/reject`, { note }),
    },
    advance: {
      list: (status = 'pending') => get('/team/advance', { status }),
      approve: (id) => post(`/team/advance/${id}/approve`, {}),
      reject: (id, note) => post(`/team/advance/${id}/reject`, { note }),
    },
    // The dashboard's own attendance register (owner/manager on the server).
    register: {
      getDay: (date) => axiosInstance.get(`${hrBase()}/attendance/${date}`, NO_REDIRECT).then((r) => r.data),
      patchDay: (date, entries) => patch(`${hrBase()}/attendance/${date}`, { entries }),
    },
    // Ops board / review / assign: the dashboard's own endpoints (api/ops.js), with the no-redirect flag.
    ops: {
      tasks: (date) => axiosInstance.get(`${opsBase()}/tasks`, { params: date ? { date } : {}, ...NO_REDIRECT }).then((r) => r.data),
      createTask: (body) => post_(`${opsBase()}/tasks`, body),
      updateTask: (taskId, body) => patch(`${opsBase()}/tasks/${taskId}`, body),
      reviewTask: (taskId, body) => post_(`${opsBase()}/tasks/${taskId}/review`, body),
      // The day's checklist board (dashboard endpoint; supervisors allowed). Each entry carries its section's `dueBy`.
      board: (date) => axiosInstance.get(`${opsBase()}/today`, { params: date ? { date } : {}, ...NO_REDIRECT }).then((r) => r.data),
      staffNames: () => axiosInstance.get(`/restaurants/${rid()}/staff/names`, NO_REDIRECT).then((r) => r.data),
    },
  },
  leave: { list: () => get('/me/leave'), apply: (b) => post('/me/leave', b), cancel: (id) => post(`/me/leave/${id}/cancel`) },
  advance: { list: () => get('/me/advance'), ask: (b) => post('/me/advance', b), cancel: (id) => post(`/me/advance/${id}/cancel`) },
};

export const serverError = (err, fallback) => err?.response?.data?.error || fallback;

/** The decisions inbox (CaseList's `api` prop): the dashboard's cases endpoints, with the no-redirect flag. */
const casesBase = () => `/restaurants/${rid()}/ops/cases`;
export const staffAppCases = {
  list: (_scope, params = {}) => axiosInstance.get(casesBase(), { params, ...NO_REDIRECT }).then((r) => r.data),
  decide: (_scope, caseId, body) => axiosInstance.post(`${casesBase()}/${caseId}/decide`, body, NO_REDIRECT).then((r) => r.data),
  reverse: (_scope, caseId, body) => axiosInstance.post(`${casesBase()}/${caseId}/reverse`, body, NO_REDIRECT).then((r) => r.data),
};
