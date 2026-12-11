import axios from './axiosInstance.js';

/**
 * Every daily-register call, in one place.
 *
 * The base path matches the v2 stock API's `/inventory/v2` segment (see
 * `stockV2.js`) plus `/register/:date` — the register ships behind its own
 * second flag on top of that (server/src/middleware/requireDailyRegisterV2.js),
 * but the URL shape is identical.
 */
const base = (rid, date) => `/restaurants/${rid}/inventory/v2/register/${date}`;

export const getRegister = (rid, date) => axios.get(base(rid, date));
export const patchRegister = (rid, date, body) => axios.patch(base(rid, date), body);
export const submitRegister = (rid, date, body) => axios.post(`${base(rid, date)}/submit`, body || {});
export const reopenRegister = (rid, date) => axios.post(`${base(rid, date)}/reopen`);
