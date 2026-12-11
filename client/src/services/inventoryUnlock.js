/**
 * Client half of the inventory password gate (#5).
 *
 * The server returns 423 when a stock mutation needs unlocking. Rather than wiring
 * a prompt into every inventory screen — ingredients, stock-take, waste, purchases,
 * production — this holds the grant centrally and an axios interceptor retries the
 * original request once unlocked. Screens need no changes and none can be missed.
 *
 * The grant lives in memory only, NOT localStorage: it should not survive a tab
 * close or be readable by anything else on the origin. Re-entering a password
 * after a refresh is the correct cost for a control whose whole purpose is
 * stopping unauthorised edits.
 */

let grant = null;          // { token, expiresAt }
let prompt = null;         // () => Promise<string|null>, installed by the UI
let inFlight = null;       // de-dupe concurrent prompts

/** Install the password prompt. Called once by the app shell. */
export function setUnlockPrompt(fn) {
  prompt = fn;
}

export function getGrantToken() {
  if (!grant) return null;
  if (new Date(grant.expiresAt).getTime() <= Date.now()) {
    grant = null;
    return null;
  }
  return grant.token;
}

export function setGrant(next) {
  grant = next && next.token ? next : null;
}

export function clearGrant() {
  grant = null;
}

/**
 * Ask the user for the password and exchange it for a grant.
 * Concurrent callers share one prompt — a stock-take firing several requests at
 * once must not stack five password dialogs.
 *
 * @param {import('axios').AxiosInstance} axios
 * @returns {Promise<string|null>} the grant token, or null if the user cancelled
 */
export function requestUnlock(axios) {
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      if (!prompt) return null;
      const password = await prompt();
      if (!password) return null;

      const { data } = await axios.post('/restaurants/me/inventory/unlock', { password });
      if (data?.locked === false) return null;   // lock was switched off meanwhile
      if (!data?.token) return null;
      setGrant({ token: data.token, expiresAt: data.expiresAt });
      return data.token;
    } catch (_) {
      return null;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/**
 * Wire the interceptors onto an axios instance.
 *  - request:  attach a live grant if we hold one
 *  - response: on 423, prompt once and retry the original request exactly once
 */
export function installInventoryUnlock(axios) {
  axios.interceptors.request.use((config) => {
    const token = getGrantToken();
    if (token) config.headers = { ...config.headers, 'x-inventory-unlock': token };
    return config;
  });

  axios.interceptors.response.use(
    (r) => r,
    async (error) => {
      const { response, config } = error || {};
      const code = response?.data?.code;
      const isLock = response?.status === 423
        && (code === 'INVENTORY_LOCKED' || code === 'INVENTORY_LOCK_EXPIRED');

      // `_invRetry` guards against a loop if the grant is rejected again.
      if (!isLock || !config || config._invRetry) return Promise.reject(error);

      if (code === 'INVENTORY_LOCK_EXPIRED') clearGrant();
      const token = await requestUnlock(axios);
      if (!token) return Promise.reject(error);

      config._invRetry = true;
      config.headers = { ...config.headers, 'x-inventory-unlock': token };
      return axios(config);
    }
  );
}
