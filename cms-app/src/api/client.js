import axios from 'axios';

/**
 * The CMS app's only HTTP client. The session is the httpOnly `rb_auth`
 * cookie the API sets on sign-in, so every request carries credentials.
 *
 * baseURL is /api/v1, not /api/v1/cms: the editors prefix /cms themselves,
 * and images upload through /api/v1/public/upload-photo.
 */
const client = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api/v1',
  headers: { 'Content-Type': 'application/json' },
  withCredentials: true,
});

/** A 401 from these is an answer (wrong password, no session yet), not an expired session. */
const ANSWER_401 = ['/cms/auth/login', '/cms/auth/me', '/cms/auth/password'];

export function redirectOn401(err, loc = window.location) {
  if (err?.response?.status !== 401) return;
  const url = err.config?.url || '';
  if (ANSWER_401.some((p) => url.endsWith(p))) return;
  if (loc.pathname === '/login') return;
  loc.assign('/login');
}

client.interceptors.response.use(
  (res) => res,
  (err) => {
    redirectOn401(err);
    return Promise.reject(err);
  },
);

export default client;
